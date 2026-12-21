## Core map (chatbot-agents) — read before changing core

> Summarized from core-logic-erd / product-flow / ai-chatbot-architecture (snapshot 7–13 Nov 2026). Line numbers are omitted on purpose because they drift. If a path or function name doesn't match, grep the class name first, then trust the doc.
> All paths are under `src/modules/` unless stated otherwise.

### 1. Overview

- Stack: NestJS + Fastify, Prisma + Postgres (pgvector), Redis, BullMQ, Zod
- Two channels share one core: **LINE** (webhook → BullMQ) and **App** (REST, reply returned in a single HTTP response). Both enter `MessageProcessorService` through a `ChannelAdapter` (`LineChannelAdapter` / `AppChannelAdapter`)
- LINE-only feature: member registration. Product RAG works on every channel with a durable conversation (LINE thread, App/Facebook `channel*` room; see §6). The back-office preview uses it too (owner kind `PREVIEW`, no room). Only a turn with no owner skips it and uses legacy RAG
- Idempotency key used across the system: `turnId` = `webhookEventId` (LINE) or `app:<messageId>` (App)
- Single-company deployment: `CompanyService.getCompanyId()` / `CommerceScopeService.forLineDeployment` (multiple companies = fail closed, use legacy)

### 2. LINE message pipeline (actual order)

| # | Class (path) | What it does |
|---|---|---|
| 1 | `LineWebhookController` `POST /api/line/webhooks[/:channelKey]` (`channels/line/webhook/`) | Receives events[], does no AI |
| 2 | `LineCredentialService` (`channels/line/connection/`) | Resolves secret/accessToken: `forChannelKey()` or `forDeployment()` (`lineChannels` row in DB → env fallback). Cached 60s |
| 3 | `LineSignatureGuard` | HMAC-SHA256(rawBody) + `destination == botUserId`. Any failure = identical 401 |
| 4 | `LineWebhookAdapter.receive` | zod parse, ingress limit `rl:line:global:ingress`, `queue 'chat-events'.add('process-line-event', jobId=webhookEventId)` (one queue shared with every connector; `ChatEventsProcessor` is the only worker and routes by job name), returns 200 immediately |
| 5 | `ChatEventsProcessor` → `LineEventsProcessor` (handler) | ban / burst 10 per 10s / hourly 60 / spam → `claimWebhookEvent` (lease 120s, heartbeat 30s, attempts<5). Orders events per user with an **in-memory Map (not cross-process)** |
| 6 | `MessageProcessorService.process` (`conversation/message/`) | Shared hub for all channels (see below) |
| 7 | `ChatbotService.handleTextMessage/Image/Sticker` (`chatbot/`) | gates → router → action → ChatResponse |
| 8 | `LineChannelAdapter.saveReply` → `LineDeliveryService.deliver` | outbox + actual send (section 7) |

`MessageProcessorService.process` in order: `findDelivery(eventId)` (exists = replay, only forward it, no AI call) → `saveIncomingEvent` → typing indicator → `LoadContextService.load` → `toChatTurn` → `DecisionTraceService.run(...)` { `ChatbotService` → if `contextPolicy=CLEAR` clear Redis context → `saveReply` → `deliver` } → `finally` `DecisionLogService.save`

`ChatTurn.kind`: `text | image | sticker | response` (`response` = canned reply from the adapter, e.g. image from an external provider; skips ChatbotService, no decision log)

### 3. ChatbotService → IntentRouterService

**Pre-gates (ChatbotService)**: Redis `chat:control:{userId}` = ADMIN/PAUSE → returns `text:''` (muted: no reply, but the message is still stored) → load session `chat:session:{userId}` → empty message = default menu → longer than `AI_MAX_MESSAGE_LENGTH` (1000) = template → session REGISTER while REGISTRATION is disabled = clear + notify

**Router (`chatbot/intent/intent-router.service.ts`, `utils/route-stages.ts`)** only decides, never answers:
1. Rich menu (postback `menu=<key>` or typed label exactly) → `RICH_MENU_REPLY` (CLEAR)
2. `RuleIntentService.detect` (deterministic, no I/O) + `gateBeforeSearch` in order: greeting/opener (`DETECT_GREET`) → cancel → REGISTER session (only a rule ≥ 0.9 can interrupt) → trusted rule ≥ 0.9 (knowledge-style questions such as "how do I register" go to retrieval first)
3. No gate decided → `KnowledgeRetrievalService.retrieve` → `decideFromRetrieval`:
   `retrieval.product` → ANSWER_KNOWLEDGE · `MISSING_USER_INFORMATION` → CLARIFY · `CONFLICTING_CANDIDATES|RETRIEVAL_ERROR` → CONTACT_ADMIN · route ≠ LOW_CONFIDENCE → ANSWER_KNOWLEDGE · `plannerIntent=KNOWLEDGE` → (has evidence ? answer : handoff) · otherwise → `AiIntentClassifierService` (BUSINESS/GENERAL)
4. Classifier: JSON `{classification, confidence, reason, standaloneQuery, questions}`. BUSINESS + `standaloneQuery` differs from the original text → re-retrieve once (`disableProduct`, `forceGrounded`, no history) and keep the result with higher `evidenceStrength`. BUSINESS without evidence / classifier failure → CONTACT_ADMIN. GENERAL → `answerGeneral` (**ignores confidence**, see F5)

**Actions**: `RICH_MENU_REPLY`, `CANCEL_SESSION`, `START_REGISTER/CONTINUE_REGISTER` (RegistrationFlowService, Redis session), `CONTACT_ADMIN`, `START_AI_CHAT`, `GENERAL_QUESTION`, `CLARIFY`, `ANSWER_KNOWLEDGE`

**`ChatbotService.aiResponse` (contextPolicy rules that must not break)**:
- `isFallback` → `fallbackResponse`: `requestAdmin`, then `SYSTEM/EXCLUDE` (a handoff keeps the context; resume-bot clears it); when the room is already `waiting_admin` (`ALREADY_WAITING`) the text is `''` so the fallback notice is said once per admin request
- Partial answer (`result.handoff`) → reply + `requestAdmin`, `INCLUDE`
- Normal answer → `INCLUDE` (`KNOWLEDGE`/`AI` source)
- CLEAR is used for menu / cancel / register / customer-initiated "contact admin" only. Every other handoff (fallback, `contact.admin` knowledge row, clarify `needsStaff`, photo) is `EXCLUDE`
- `contact.admin` knowledge row (`handoffAnchor`) matching again in a room that is already `waiting_admin` → `repeatHandoff`: the first-handoff text is never repeated; `handoffWaiting` at most once per `HANDOFF_PING_COOLDOWN_SEC` (900s, from `TurnMeta.handoffNoticeAt`, set as soon as the anchor's `requestAdmin` returns `REQUESTED`), silent while an admin is active, `EXCLUDE`. A request the customer types or taps is still confirmed every time
- `CLARIFY` → `clarifyResponse`: one LLM call (`AiChatService.askClarify`, `CLARIFY_RULES`, skills left out) over the room's last 8 DB messages (`ConversationHistoryService`: photos, admin replies; cut at the current message's row found by id from `turnId`, LIVE rows only, sent replies only, stops at a LINE registration reply; Redis context when none). JSON `{reply, asksCustomer, needsStaff}`:
  - `needsStaff` (or a reply promising staff in an open room) → real `requestAdmin`: `REQUESTED` → `EXCLUDE` + `HANDOFF_NOTICE` (mode `CLARIFY_HANDOFF`), `ALREADY_WAITING` → `EXCLUDE`, `NO_ROOM` → fixed `CLARIFY_MESSAGE`
  - a question → `INCLUDE` + `ASKED` + `clarifying: true` (the flag replaces the old text match in `resolveRetrievalQuery`); an acknowledgement → `EXCLUDE`
  - budget/provider/JSON failure → fixed `CLARIFY_MESSAGE`
  - nothing clock-derived may enter the prompt (roomState is sent as `{waitingForStaff}` only) or a retry gets a new billing key
- `InsufficientCreditException` → `withoutCredit` returns `text:''` (no reply, no handoff)

**LLM calls per turn (for cost estimates)**: DIRECT/menu/cancel/sticker template = 0 · clarify = 1 · greeting/opener = 1 · normal RAG = 1 · LOW→classifier→(grounded|general) = 2 · classifier requests re-search = 2 + 1 extra embedding · grounded answers `NOT_BUSINESS` → general = 2 · Product = 2–3 (PLAN, ANSWER, CRITICAL_REPAIR) · image = 1

### 4. Retrieval (legacy RAG)

`KnowledgeRetrievalService.retrieve` is the single entry point (classifier re-search also goes through it). Order: product gate first (section 6) → legacy (memoized per turn to avoid duplicate embedding/billing)

Legacy `matchKnowledgePipeline`:
1. `resolveRetrievalQuery` — **deterministic, not an LLM**. Fills in "model X" from the last 6 history messages; unclear reference = `missingReference` → CLARIFY
2. `AnswerPatternCacheService.snapshot()` — one in-memory set of AnswerPattern + MicroKnowledge (≤500 rows/table, TTL 240s, reloaded via Redis pub/sub `knowledge:changed`). Stale = read DB
3. Exact FAQ (`questionExamples` match, `safeDirect`, `renderMode≠REWRITE`) → route `DIRECT` (0 LLM, 0 embedding)
4. Pattern/micro BM25 (Thai segmentation via `Intl.Segmenter`, `thai-bm25.ts` has `FUNCTION_WORDS`) + **one** `embedQuery` → vector search on 2 tables (`answerPatternVector`, `microKnowledgeVector`; **always reads live DB**)
5. RRF k=60 (3 lists) → `selectContexts` (≤3 items, ≤12,000 chars, related via `entityKey/topicKey`) → `conflicts()` (contradicting numbers/polarity = `CONFLICTING_CANDIDATES`)
6. Confident (`RAG`) when exact, or cosine of selectedItems ≥ **0.75** (`KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY`), otherwise `LOW_CONFIDENCE`

| Value | Purpose |
|---|---|
| BM25 ≥ 0.1, cosine ≥ 0.6 | candidate noise floors (not confidence) |
| cosine ≥ 0.75 | gate that lets RAG skip the classifier (calibrated on gemini-embedding-2; re-measure when the model changes) |
| `KNOWLEDGE_LEXICAL_MIN_COVERAGE` 0.5 | keyword-only item #2+ must pass coverage |
| `fallbackReason` | `MISSING_USER_INFORMATION, CONFLICTING_CANDIDATES, RETRIEVAL_ERROR, NO_USABLE_EVIDENCE, BELOW_MIN_VECTOR_SIMILARITY, NO_SEARCH_RESULTS` |

Knowledge writes must go through the admin services and call `cache.changed()` (it awaits the refresh, then publishes). Writing to the DB directly without it leaves other instances stale for up to 240s.

### 5. Answer (`chatbot/answer/answer.service.ts` — `AiChatService`)

`answerKnowledge` uses the retrieval from the router (no second search): has product → `ProductAnswerService` · DIRECT safe → return `answer` verbatim (no persona/LLM) · usable `selectedItems` → `generateFromKnowledge` · none → `fallbackMessage`

`generateFromKnowledge` returns JSON `{askedAbout, directlyAnswered, decision: ANSWER|INSUFFICIENT_CONTEXT|NOT_BUSINESS, answer, evidenceIds[], unanswered[]}`
- Passes when `decision=ANSWER` + `directlyAnswered=true` + at least 1 evidenceId remains that is inside selectedItems (unknown IDs are dropped, the whole answer is not rejected)
- **Numbers/facts inside `answer` are not verified** (see F4)
- Non-empty `unanswered` → append `PARTIAL_ANSWER_NOTE` + handoff
- `NOT_BUSINESS` is allowed only when `allowGeneralExit` (route `RAG` and source ∈ CACHE/DATABASE/EMBEDDING) → `answerGeneral`
- Failure → fallback + handoff; reasons: `INSUFFICIENT_CONTEXT, NOT_DIRECTLY_ANSWERED, INVALID_EVIDENCE_REFERENCE, INVALID_GROUNDED_OUTPUT, TRUNCATED_OUTPUT (finishReason=length), NOT_BUSINESS_ON_BUSINESS_ROUTE`
- Prompt is built by `composeAiAnswerPrompt` (`ai/prompt/ai-setting-prompt.composer.ts`): evidence/ragContext sits in the **systemInstruction** (see F6), `& < >` escaped

`AiSetting` (`aiSettings`): latest active row in scope `AI_SETTING_TENANT_ID`; only role `dev` may write `systemPrompt`

### 6. Product RAG (every channel)

Path: `KnowledgeRetrievalService` → `products/rag/product-retrieval.service.ts` (`retrieveProduct`)

1. **Gate**: `PRODUCT_ENABLED` + `PRODUCT_RAG_ENABLED`, has `userId/turnId/conversationId` and an owner (`commerceOwner(context)` in `products/rag/commerce-owner.ts`: `lineMemberId` set = LINE; otherwise the channel is parsed from the userId prefix `app:`/`fb:` via `parseChannelUserId`), not a pure policy-question regex (e.g. "free shipping?" should hit DIRECT), single-company scope. Any failure = `undefined` (use legacy)
2. `CommerceTurnService.find/open` (`products/rag/commerce-turn.service.ts`) — per-event snapshot in `commerceTurns`, unique `(companyId, connectionKey, externalEventId=turnId)` with `connectionKey` from `CommerceFeatureService.connectionKeyFor(owner)` (`standalone-line` / `standalone-app` / `standalone-facebook`); the owner is exactly one of LINE (`lineMemberId`+`conversationId`), a room (`channelConversationId`) or a back-office preview session (`previewSessionKey`=`<adminId>:<sessionId>`, `standalone-preview`, purged after 1 day), enforced by CHECK `commerceTurns_owner_check`; `open` verifies in the DB that the conversation belongs to that member/contact+channel+company (mismatch = Forbidden = product RAG skipped); lease 180s; stages `plan → retrieval → response` are persisted and never redone (replay makes no LLM calls and no double billing); another worker holding the lease = 503 → webhook RETRY
3. `routeWithoutPlanner`: product signal / reference to earlier refs / probe finds name-alias-SKU / `mentionsCatalog` → PLAN; otherwise run legacy first: DIRECT/RAG/settled → use legacy; policy-like but unsure → `plannerIntent=KNOWLEDGE` (0 LLM); everything else → PLAN (planner replaces the classifier)
4. **Plan**: broad inquiry / exact SKU at the start of the message / policy-only = rule-based (0 LLM), otherwise LLM slot `PLAN` (`productPlannerSchema`, temp 0.1). `validate`: productIds ⊆ probe/refs, option/filter keys ∈ the preset's `storeOptions/storeFields`, operator matches type, min ≤ max price. Failure = `plan.failed` → fallback (never guess). An EQ filter on an option key (color/size) is converted into an option. `inStockOnly` must come from the customer's words (`groundStockFilter`)
5. **Search** (`products/search/product-search.service.ts`) in a RepeatableRead tx, 15s: probe → lexical SQL + BM25 (+ vector fallback ≥ 0.65 if `PRODUCT_SEMANTIC_ENABLED`) → `matchesBusinessFields` (options + filters must all hold on the **same variant**) → `evidence()` (price/stock read live from DB) → status `FOUND | MISSING_INPUT | VARIANT_UNAVAILABLE | NO_MATCH | NO_RELIABLE_CANDIDATE | UNAVAILABLE`
6. **Answer** (`product-answer.service.ts`, `product-answer.policy.ts`, `product-answer.grounding.ts`): not FOUND → `safeProductAnswer` (0 LLM). FOUND → LLM slot `ANSWER` returns an `answerTemplate` with tokens like `{{e1.price}}` → `renderProductAnswer` substitutes values from the DB only. The renderer rejects prose that contains numbers / stock words / option values written by the model (`proseStatesOptionValue`), tokens outside the allowlist, or answers that don't cover the asks. Rejected + critical (BOTH / COMPARE / PRICE+STOCK) → slot `CRITICAL_REPAIR` once → rejected again = `safeProductAnswer`
7. Price/stock/status **must never come from LLM prose or vectors**; always via DB tokens

**Preset / meta**: `products/attributes/presets/*.preset.ts` + `prompts/*.prompt.ts` → registry `BUSINESS_PRESETS` (currently only `ECOMMERCE`) → `search/catalog-fields.ts` (`catalogFields` / `loadCatalogFields` = **the only gateway**, never read presets directly). Chosen by `company.productBusinessType` (not in registry = 0 fields → meta can't be written + planner fails; the preset must be applied). Real values live in `productVariants.meta` (jsonb); price = `price` column, stock = `inventoryBalances`, never in meta (keys containing price/cost/stock/qty/onhand/PII and reserved keys are rejected by `isSafeAttributeKey`). Adding a business type = preset file + prompt file + one registry line

**Admin catalog writes**: `AdminProductController` → `ProductService` → `ProductCommandService.execute` (single tx, idempotent via `requestId` + fingerprint, advisory lock, lock order: shared preset lock → `lockProduct` FOR UPDATE, optimistic version) → write + `enqueueProductIndex` (outbox `productIndexJobs`) in the same tx. `ProductIndexService` ticks every 5s: claim lease → embed **outside the tx** → re-check document hash before upserting `productVectors` (mismatch = SUPERSEDED). Stock adjustment = command `ADJUST_STOCK` (`InventoryService`, `onHand ≥ reserved`, append-only movements); there is no reservation flow or out-of-stock alert yet

### 7. Delivery / outbox (`channels/line/delivery/line-delivery.service.ts`)

- `saveReply`: tx verifies `processedLineWebhookEvent.leaseOwner` is still ours (otherwise throws `Webhook lease lost`) → empty text = no delivery row → upsert `lineDelivery` with key = `webhookEventId` (admin: `admin:{adminId}:{conversationId}:{clientRequestId}`)
- Admin photos: multipart `POST .../conversations/:id/images` (`image` ≤50MB + optional `clientRequestId`) on LINE (`/api/line/...`, `/api/conversations/...`) and Facebook (`/api/admin/channels/facebook/...`; App = 400). `AdminImageUploadService` (`channels/media/`) re-encodes to JPEG (≤2048px, EXIF/GPS dropped) and stores it **public** in `chat/admin-images` (LINE needs an https URL that never expires; local driver = 503). LINE: same outbox row with `mediaUrl`/`previewUrl`, `text=''`, always PUSH; Facebook: `channelMessages` IMAGE row → `connector.sendImage`. A repeated `clientRequestId` resends the stored photo, never uploads again
- Admin photo limits: upload ≤50MB (multipart limit per call; the global 5MB plugin limit and `bodyLimit` do not apply), ≤40MP, re-encoded before sending. Oversize = 413 with the limit in the message; not an image = 400, damaged = 400. No PDF/file sending yet
- `deliver`: claim `PENDING→SENDING` (lease 120s) → mute check (auto reply during admin mute = `FAILED`) → **REPLY** if token exists and `now < timestamp+50s` → only a clearly invalid token switches to **PUSH** (`retryKey` fixed, ≤8 attempts, backoff 2s·2ⁿ⁻¹ ≤60s, firstPushAt ≥ 23h → UNKNOWN)
- Statuses: `PENDING | SENDING | ACCEPTED | FAILED | UNKNOWN`. Any other REPLY error / worker dying mid-REPLY = `UNKNOWN`, never guess-resend (no alert yet, F9)
- `accept` → `finalize`: upsert `lineChatHistory` by `deliveryId`, conversation preview, Redis `appendTurn` (`chat:context:{conversationId}`, 3 turns, TTL 30m, `INCLUDE` only)
- Recovery: deliveries every 5s (≤20 rows); webhook events every 15s (`RETRY/PROCESSING` with expired lease, attempts<5, 5 = `FAILED`); an error inside an event → `finishWebhookEvent` sets `RETRY` + lease +10s

### 8. Billing (every LLM/embedding call)

Must go through `UsersAiProviderService.generate` / `EmbeddingService` (→ `usage/billing/ai-billing.service.ts` `runBilled`). Never call a provider adapter directly.

`AiBudgetService.tryConsume` (Redis: global 30/s, per user 60/h, **counted per call, not per message**) → idempotencyKey (`usage:{turnId}:{sha256(request)}`, product `usage:product:{turn}:{slot}`, embed `usage:embed:…`) → replay if SETTLED → `AiPricingService.createQuote` (`aiModelPricing` must have a row for that provider/model) → `CreditService.reserveAiCredit` (wallet + budget, ReadCommitted + row lock) → provider call **outside tx** (heartbeat 30s) → `recordAiUsage` (claim HELD→SETTLED + `aiUsageEvents` + DEBIT `creditLedger` + result for replay)

**Always rethrow, never swallow in try/catch**: `InsufficientCreditException` (→ `withoutCredit`) and `PendingAiUsageError` (→ worker RETRY). Other provider errors → fallback. Settle failure → reservation `UNKNOWN`

Kinds: `LINE_AI_REPLY` scope `'*'` (shared by LINE + App, budgets not split yet), `EMBEDDING` scope `query|document`. Money is `Decimal` only

### 9. Handoff / mute

- `UserSessionService.requestAdmin(userId)` (`session/`): `ChannelHandoffRegistry` picks a handler by userId prefix (`app:` → `AppHandoffHandler` → `channelConversations`); none = LINE path: `lineConversation.status → waiting_admin`, `AdminNotification` only when the status actually changes. **Does not mute the bot**
- Admin sends a message (`LineWebhookService.sendAdminMessage`, `AppInboxService.sendAdminMessage`) → delivery PUSH + `sessions.mute` (`chat:control:{userId}`=ADMIN, TTL `AUTO_MUTE_WHEN_REPLY`) + `waiting_admin → open`
- `resume-bot`: DEL mute + status open + `LoadContextService.clear`
- Room status (`shared/inbox/room-status.ts`): `open | waiting_admin | done`, plain varchar in `lineConversation` and `channelConversations`. `done` = admin marked the chat finished; otherwise it behaves exactly like `open` (bot answers, no mute). Set by hand with `PATCH …/:id/status {status: open|done}`; a customer message turns `done` into `open` in the inbound-save tx, an admin request turns it into `waiting_admin` as usual. Admin reply / admin-hold only touch `waiting_admin`; `resume-bot` keeps `done`

### 10. Decision log (`decision-log/`)

- One row per turn in `decisionLogs`, unique `(companyId, eventId)`. `DecisionTraceService` keeps state in AsyncLocalStorage; other services inject it as **`@Optional`** and call `note/route/retrieval/answer/llmCall/handoff` (outside a turn = no-op, **no I/O inside trace**)
- Written in the `finally` of `trace.run` (`COMPLETED`, or `ERROR` + errorCode if the turn throws). A write failure is warned and swallowed. `ERROR` never overwrites `COMPLETED`
- `answerType` `CLARIFY` = route CLARIFY answered by the model (mode `CLARIFY`); `CLARIFY_HANDOFF` → `HANDOFF`; the fixed text stays `RULE`
- Adding a new answer branch → must call `decisionTrace.answer({ mode, fallbackReason? })`, otherwise it logs as `TEMPLATE`; a fallback with no reason = `UNREPORTED`. Registration turns store no inputText/responseText. `costThb` is not stored
- No row for `ChatTurn.kind='response'` or turns without a `turnId`
- Read via `GET /api/admin/decision-logs[/summary|/:id]` (roles dev/owner); purged every 6h per `DECISION_LOG_RETENTION_DAYS` (90)
- Unanswered questions (`decision-log/review/`, `/api/admin/decision-logs/unanswered`; every admin role, GET/POST/PATCH/DELETE): text turns with `isFallback` and stored `inputText` (photos, stickers, registration never count). Admins create an AnswerPattern/MicroKnowledge from one (POST `:id/answer-patterns` / `:id/micro-knowledge`, body = the admin create body) or add it to an existing row (PATCH `:id/answer-patterns/:knowledgeId` / `:id/micro-knowledge/:knowledgeId`, body = the admin PATCH body, `{}` allowed); the customer's text is put first in `questionExamples` unless it is redacted (`[REDACTED_…]`) or clipped (`…`). Dismiss/reopen with PATCH `:id/review`. DELETE `:id` (204, any status) only sets `reviewStatus='DELETED'`: gone from every unanswered query, the decision log row and any knowledge stay. Writes go through the admin knowledge services (embedding + `cache.changed()`). Review lives in `reviewStatus/knowledgeType/knowledgeId`; `isFallback`/`fallbackReason` are never changed

### 11. How the App channel differs from LINE (`channels/app/`)

`AppClientGuard` (flag `APP_MESSAGE_ENABLED`, Origin, IP ban) → `AppSessionGuard` (Bearer `ags_…` → sha256 → `appGuestSessions`) → `AppMessageService.send`: sanitize ≤2000 + `AppAbuseService` (any hit = **429 + Retry-After**, never silently dropped) → `ensureConversation` → dedupe on `(conversationId, clientMessageId)` (different text = 409) → **DB room lock** `channelConversations.activeTurnId` 120s (collision = 409 BUSY) → store inbound + unread+1 → `MessageProcessorService` (claim = messageId) → release lock → return `{message, replies[], meta}`
- userId in core = `app:<contactId>`, `turnId = app:<messageId>`, tables `channel*` (parallel to `line*`), no registration, Product RAG on (turn owned by the room, purged with it by `AppMaintenanceService`), no BullMQ, no outbox/delivery (`deliver` only appends context)
- Admin request → `AppHandoffHandler`; a failed turn = 503 and the inbound message stays `PROCESSING`; resending the same id is safe (billing replay)

### 12. Redis keys / key tables

Redis: `chat:session:{userId}` (TTL 30m sliding) · `chat:control:{userId}` (mute) · `chat:context:{conversationId}` (3 turns) · `rl:line:*` / `rl:ai:*` / `rl:app:*` · `strikes:*`/ban · `bull:chat-events` · `knowledge:changed` (pub/sub)

| Table | Unique keys / caveats |
|---|---|
| `processedLineWebhookEvent` | `webhookEventId`; lease owner/until; status `RETRY/PROCESSING/COMPLETED/FAILED` |
| `lineDelivery` | `key` (send idempotency); `context` json used for append after ACCEPTED |
| `lineChatHistory` | `lineMessageId`, `deliveryId` unique; `rawEvent` holds raw PII |
| `commerceTurns` / `commerceLlmCalls` | plan/retrieval/response snapshot; slots `PLAN/ANSWER/CRITICAL_REPAIR`; owner = `lineMemberId`+`conversationId` XOR `channelConversationId` (FK RESTRICT, App turns purged before their room); `input` holds a redacted copy of the message, so App turns follow `APP_HISTORY_RETENTION_DAYS` |
| `productVariants` | `(companyId, sku)`; `meta` jsonb |
| `productCatalogCommands` | `(companyId, requestId)` idempotency for every catalog write |
| `creditReservation` | `operationKey` unique, status `HELD/SETTLED/RELEASED/UNKNOWN`, `result` json for replay |
| `decisionLogs` | `(companyId, eventId)` |

### 13. Rules when editing code (invariants)

1. Every LLM/embedding call goes through the billing wrapper; rethrow `InsufficientCreditException` / `PendingAiUsageError`
2. Never make network/LLM calls inside a DB transaction (billing, indexing, delivery all run outside tx)
3. Reuse `turnId` as the idempotency key. Don't invent non-deterministic keys or retries will double-bill
4. Price/stock/status come from the DB via renderer tokens, never from LLM prose or vectors
5. Changing thresholds / prompts / embedding model / RRF → needs Thai retrieval tests (AGENTS.md rule) and re-measured cosine values
6. Adding a new action → update router + `ChatbotService` switch + report the answer mode to decision trace + decide the `contextPolicy`
7. Writing knowledge/AnswerPattern → call `cache.changed()`; writing catalog → only through `ProductCommandService.execute`
8. Never persist secrets (passwords) into `lineDelivery.text` / history / preview (see F1)
9. Per-user state that must work across instances must not use an in-memory Map (see F2)
10. Delivery status (`lineDelivery`), billing, and webhook claim are separate states; never infer one from another

### 14. Where to look for what

| Task | Start here |
|---|---|
| Wrong route / wrong action | `chatbot/intent/intent-router.service.ts`, `utils/route-stages.ts`, `rule-intent.service.ts` |
| Search misses / wrong hits / thresholds | `knowledge/knowledge-retrieval.service.ts`, `knowledge/retrieval-evidence.ts` (RRF / conflicts / related), `answer-pattern.service.ts`, `thai-bm25.ts`, `semantic-search.service.ts` |
| Stale KB / cache | `answer-pattern-cache.service.ts` + admin knowledge services (`cache.changed()`) |
| FAQ answer invented / frequent fallback | `chatbot/answer/answer.service.ts` (`generateFromKnowledge`), `chatbot/answer/grounded/knowledge-instruction.ts` (grounded prompt rules), `ai/prompt/ai-setting-prompt.composer.ts` |
| Classifier / GENERAL | `chatbot/intent/ai-intent-classifier.service.ts`, `answerGeneral` |
| Clarify wording / repeated handoff notice | `chatbot/answer/clarify/clarify-prompt.ts`, `chatbot/context/conversation-history.service.ts`, `ChatbotService.clarifyResponse` / `repeatHandoff`, `intent/utils/phatic-policy.ts` (`repeatHandoffNotice`) |
| Wrong product answer / planner | `products/rag/product-retrieval.service.ts`, `products/search/product-search.service.ts`, `product-plan-policy.ts` |
| Price/stock in prose | `products/rag/product-answer.policy.ts`, `product-answer.grounding.ts` |
| Business fields / meta | `products/attributes/presets/*`, `search/catalog-fields.ts`, `attributes/utils/attribute-value.util.ts` |
| Product index / embedding | `products/search/product-index.service.ts`, `product-index-outbox.ts`, `product-vector.repository.ts` |
| Not delivered / duplicated / reply token | `channels/line/delivery/line-delivery.service.ts`, `channels/line/delivery/line-reply.service.ts`, `channels/line/admin/line-admin.service.ts` |
| Stuck / duplicate / retried events | `channels/chat-events.processor.ts` (worker), `channels/line/worker/line-events.processor.ts`, `channels/line/worker/line-webhook-claim.ts` (claim / lease / recovery SQL), `channels/line/line-webhook.service.ts` |
| Credit / model pricing / replay | `usage/billing/ai-billing.service.ts`, `usage/credit-point/credit.service.ts`, `usage/billing/ai-pricing.service.ts` |
| Rate limit / ban / spam | `usage/rate-limit/*`, `line-events.processor.ts` (LINE), `channels/app/app-abuse.service.ts` (App) |
| Handoff / mute | `session/user-session.service.ts`, `channels/core/channel-handoff.handler.ts` |
| What did this turn decide | `decisionLogs` (`trace`, `answerMode`, `fallbackReason` columns) + `commerceTurns` for products |
| Dashboard chat room list / tab counts | `channels/inbox/inbox.service.ts` (`GET /api/admin/inbox/conversations[/counts|/:id]`: LINE + Facebook merged with one keyset cursor, filters run in SQL), `shared/inbox/inbox-page.ts` |
| App channel | `channels/app/app-message.service.ts`, `channels/core/channel-store.adapter.ts`, `channels/core/inbox/channel-inbox.service.ts` |
| Registration | `registration/registration-flow.service.ts` |
| LINE OA chat history import (backup zip → IMPORT rows) | `channels/line/chat-import/` (writer is the only code writing IMPORT rows), plan `docs/line-chat-import-plan.md` |

### 15. Frequently used env vars

`KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY`(0.75) · `KNOWLEDGE_LEXICAL_MIN_COVERAGE`(0.5) · `KNOWLEDGE_TENANT_ID`/`KNOWLEDGE_LANGUAGE`(th) · `AI_SETTING_TENANT_ID` · `AI_MAX_MESSAGE_LENGTH`(1000) · `AI_USER_LIMIT_PER_HOUR`(60) · `LINE_USER_HOURLY_LIMIT`(60) · `LINE_EVENTS_CONCURRENCY`(10) · `LINE_EVENTS_RATE_LIMIT_MAX` · `LINE_GLOBAL_INGRESS_LIMIT_PER_SEC`(100) · `AUTO_MUTE_WHEN_REPLY` · `PRODUCT_ENABLED` / `PRODUCT_RAG_ENABLED` / `PRODUCT_SEMANTIC_ENABLED` · `PRODUCT_VECTOR_MIN_SIMILARITY`(0.65) · `REGISTRATION` flag · `APP_MESSAGE_ENABLED` / `APP_ALLOWED_ORIGINS` · `DECISION_LOG_ENABLED` / `DECISION_LOG_RETENTION_DAYS`(90) · `AI_USER_PROVIDER` / `AI_ADMIN_PROVIDER` / `AI_OPENROUTER_MODELS` · `EMBEDDING_PROVIDER`(GEMINI \| OPENROUTER, boot-time) / `GEMINI_EMBEDDING_MODEL` / `OPENROUTER_EMBEDDING_MODEL`(google/gemini-embedding-2, same vectors as Gemini; see `infra/embedding/embedding-model.ts`) · `CREDENTIAL_ENC_KEY_V<n>` · `LINE_CHANNEL_SECRET` / `LINE_CHANNEL_ACCESS_TOKEN` (fallback when no `lineChannels` row exists) · `LINE_IMPORT_ENABLED` (needs `STORAGE_DRIVER=r2`) / `LINE_IMPORT_PROFILE_RPS`(10) / `LINE_IMPORT_TMP_DIR` / `LINE_IMPORT_STAGING_RETENTION_DAYS`(180) / `LINE_IMPORT_COLUMN_ALIASES`

### 16. Known issues (scan from 16 Oct; not all re-verified after 7 Nov — check the code before relying on them)

- **F1 high** Member password is stored as plaintext permanently in `lineDelivery.text`, `lineChatHistory.text`, `lineConversation.lastMessage` (registration flow)
- **F2 high** Per-user message ordering is guaranteed only within one process (Map in `LineEventsProcessor`); multiple instances can reply out of order
- **F3 medium** Transient AI error → retry job (`retry-line-event`, same queue) has no delay but the lease still has 10s left → claim fails, the real work waits for the 15s recovery sweep (the older doc claims backoff works, which is wrong)
- **F4 medium** Grounded answers don't verify numbers in the answer against the evidence (product side has the token renderer, FAQ side doesn't)
- **F5 medium** Classifier GENERAL ignores confidence · **F6 medium** Evidence sits in the system instruction (prompt injection) · **F7** Slip images are sent to the provider before knowing they're transactions · **F8** `redactPii` doesn't cover names/addresses, and snapshots (`commerceTurns.input`, `processedLineWebhookEvent.event`, `lineChatHistory.rawEvent`) have no retention
- **F9** Other REPLY errors → `UNKNOWN`, no retry, nobody notified · **F10** AI budget counts per call (hits the cap at ~15–20 messages/hour when Product is on) · **F14** `isUsableKnowledge` is commented out of `eligible()`
- Partially fixed: F11 (KB side uses the snapshot now, product side still scans whole tables), F13 (pub/sub notifies other instances, best effort)