# Better Pipeline 2.0: Global-Tier Core AI RAG, Intent, Multi-Question & State Architecture Blueprint

> **ขอบเขตการตรวจสอบ:** เจาะลึก Core Pipeline ทั้งหมดบน **`understanding` (`6cbe98c` + `PHATIC_FAST_PATH_ENABLED` always-on)**, เทียบกับผล Live Test เดิมใน [better-pipeline.md](file:///home/codeine/document/mine/chatbot-agents/better-pipeline.md) (**0 real LLM calls** ในรอบนี้), ตรวจทุกบรรทัดของ branches **`feat/turn-understanding-c` (`383e35b`)**, **`d` (`22343ae`)**, **`f` (`a7f71b3`)**, Audit ระบบ **Session / Handoff / Room State** ข้ามทุกช่องทาง (LINE, Facebook, App, Preview), และเทียบกับ **2025–2026 Global SaaS Conversational RAG Best Practices** (Intercom Fin, Sierra, Zendesk AI, Rasa CALM, Adaptive-RAG, Corrective RAG, OpenRouter/Claude Prompt Caching)
>
> **เป้าหมาย:** ยกระดับ Core Logic (`Matched → Score → Decision → Intent → Context/Session → Handoff → Grounded/Partial/Fallback`) ให้ **เหนือกว่าคู่แข่งในตลาดไทยและเทียบชั้น SaaS ระดับ Global** — Deploy แบบ Standalone ต่อเจ้าได้วันนี้ และ **Reuse ข้ามทุกธุรกิจ (Multi-Business SaaS)** ได้ทันทีในอนาคต โดยคุม **Cost / Token / Codebase ให้ Lean ที่สุด**

---

## 1. Benchmark: Global SaaS AI RAG Best Practices (2025–2026) vs ระบบปัจจุบัน

### 1.1 Global SaaS ระดับโลก (Intercom Fin, Sierra, Zendesk AI, Rasa CALM) ทำ Core Logic ท่าไหนกัน?

ระบบ Customer Support AI ระดับโลกเลิกใช้ "Naive RAG" (เอาข้อความตรงๆ ไป embed → top-K → ส่ง LLM) และเลิกใช้ "Rule/Intent Whitelist บวมๆ" แล้ว แต่ใช้สถาปัตยกรรม **5 เสาหลัก** ร่วมกัน:

1. **Adaptive-RAG + CALM Dialogue Understanding (Triage & Structured Commands):**
   * **Thin Deterministic Fast-Path:** ใช้กฎ 0-LLM เฉพาะเคสที่ชัวร์ 100% (Mute, Active Form, Exact FAQ, คำเดี่ยวชัดเจน) ไม่ขยาย keyword list จนชนคำถามจริง
   * **Structured Dialogue Understanding (Rasa CALM / Adaptive Router):** เมื่อข้อความกำกวม พึ่งบริบท หรือมีหลายเจตนา ให้ LLM แปลงข้อความ + สถานะห้อง (`RoomState`) เป็น **Structured Command / JSON Schema** (`turnType`, `standaloneQuery`, `subQuestions[]`, `handoff`, `complaint`) แล้วให้ **โค้ดฝั่ง Deterministic State Machine เป็นคนตัดสินและรัน Action** (LLM แปลภาษา, โค้ดคุมลอจิก)
2. **Multi-Stage Retrieval Funnel (Hybrid + Decomposition + Noise Cutoff + Selective Rerank):**
   * **Query Decomposition:** แตกคำถามซ้อน (2–5 คำถาม) เป็น atomic sub-queries แล้วยิง Hybrid Search (BM25 + Dense Vector + RRF `k=60`) **ขนานกัน (`Promise.all`)** พร้อมโควต้าต่อคำถามย่อยเพื่อไม่ให้หัวข้อ #1 กิน slot หมด
   * **Post-Retrieval Noise Filtering & Corrective RAG (CRAG):** กรองเอกสารขยะด้วย **Relative Score Dropoff (AutoCut)** + Metadata Filter + (เมื่อ KB โตเกิน ~200–500 รายการ) **Cross-Encoder Reranker** ก่อนส่งให้ LLM; หากหลักฐานอ่อน/ขัดแย้ง ให้ rewrite หรือ abstain อย่างมีสติ
3. **Partial-Answer Synthesis & Contextual Abstention (ไม่โยนคำตอบที่มีทิ้ง + Fallback แบบรู้บริบท):**
   * ถ้าลูกค้าถาม 5 ข้อ ตอบได้ 4 ข้อ ขาด 1 ข้อ → **ต้องตอบทั้ง 4 ข้อให้ครบ** + ระบุให้ชัดเจนทั้งลูกค้าและแอดมินว่า **ข้อไหนที่ยังไม่มีข้อมูล** และส่งต่อแอดมินเฉพาะข้อที่ขาด
   * **Contextual Fallback:** แทนที่จะตอบข้อความแข็งๆ เดิมๆ ให้ระบุหัวข้อที่ลูกค้าถามและเหตุผลที่ส่งต่อแอดมินโดย **ไม่แต่งนโยบาย/เวลา/ราคา**
4. **Single Authoritative Conversation State Machine (Zero Split-Brain):**
   * เก็บสถานะห้องและสิทธิ์การคุมบอท (`BOT_ACTIVE` → `HANDOFF_QUEUED` → `AGENT_ASSIGNED` / `PAUSED` → `RESOLVED`) พร้อม `stateVersion` / `handoffRequestedAt` ใน **Postgres เป็น Source of Truth** (Redis เป็นแค่ cache) ป้องกัน race condition ระหว่างบอทกำลังคิดกับแอดมินเข้ามาตอบ และป้องกัน Redis รีสตาร์ทแล้วบอทหลุด mute
5. **FinOps-Native Prompt Engineering & Prompt Caching:**
   * แยก **[Static System + Tenant Persona + Rules (Cached Prefix)]** ออกจาก **[Dynamic RAG Context + Room State + User Turn]** พร้อมใส่ `cache_control: { type: "ephemeral" }` (ลดค่า input token ของ Claude บน OpenRouter ได้ **50–90%**: `\$0.01` vs `\$0.10`/1M) และคุม `reasoningEffort` แบบ Adaptive

### 1.2 Scorecard เทียบ `chatbot-agents` ปัจจุบัน (`6cbe98c`) กับมาตรฐาน Global SaaS

| เสาหลัก Core Logic | คะแนนปัจจุบัน | จุดที่ทำได้ดีมากแล้ว (ระดับ Global) | ช่องว่างสำคัญที่ต้องปิด |
|---|---:|---|---|
| **1. Grounding & Zero Hallucination** | **9.0 / 10** | Strict JSON `evidenceIds`, Product DB Token Renderer (ห้าม LLM เขียนราคา/สต็อกเอง), 0% hallucination ใน Live Test | `ProductAnswerService` โหมด `BOTH` ยังไม่มี `unanswered[]` + `policyMissing` ไม่เรียก `requestAdmin` |
| **2. Hybrid Retrieval & Scoring** | **6.5 / 10** | Thai `Intl.Segmenter` BM25 + `pgvector` + RRF `k=60` + Conflict detection + Exact `DIRECT` 0-LLM | รูรั่ว `selectContexts()` ปล่อย noise เข้าเต็ม 4 ช่อง, cap 500 แถวปิด `safeDirect` ทั้งระบบ, `thai-bm25` ตัดคำ 1 ตัวอักษร/ตัวเลขล้วน, `filterByPlace` เสี่ยง false match คำว่า `"เลย"` |
| **3. Intent, General vs Business & Multi-Question** | **6.0 / 10** | แยก `GENERAL` vs `BUSINESS` ดี, แก้ Fake Handoff (`contact.admin`) + `Waiting-Admin` (`phatic` + `RoomState`) แล้ว | `analysis.questions` เป็น dead code (cap แค่ 3), **เคส 5 คำถามพังหลายชั้น**, `GENERAL` ไม่เช็ก confidence, `ProductAnswerService` ทิ้ง `roomState`, `RuleIntent` substring ดักผิด (`แจ้งปัญหา`, `เบอร์ติดต่อพนักงาน`), `"hi"`/`"hey"` เปลือง 2 LLM |
| **4. Session, Handoff & Room State** | **5.5 / 10** | `ChannelAdapter` สะอาด, Lua `HOLD_FOR_ADMIN_SCRIPT`, LINE Outbox + 5s recovery, Billing idempotency | **Split-brain 6 แหล่ง**, In-flight race condition บอทเด้งทับแอดมิน, Zombie `waiting_admin` หลัง 24 ชม., FB ไม่มี outbound recovery & ไม่เช็ก mute ตอน retry, LINE ordering ใช้ in-memory `Map` |
| **5. Prompt Leanness, Cost & Caching** | **5.0 / 10** | ใช้ `claude-haiku-5.5` (`\$0.10/\$0.50`) คุ้มมาก + `DIRECT` / `phatic` 0-LLM | **0% Explicit Prompt Caching** (OpenRouter ไม่ส่ง `cache_control`), `ragContext` อยู่ใน `systemInstruction` (F6), pretty JSON + leading spaces + empty tags, `reasoningEffort: 'medium'` + `maxOutputTokens=1500` เสี่ยง `TRUNCATED_OUTPUT`, `aiSetting` ไม่ cache |
| **6. Multi-Business SaaS Reusability** | **5.0 / 10** | มี `BUSINESS_PRESETS`, `aiSettings`, `knowledgeScope` เป็นโครงตั้งต้น | เจอ **15 จุด Hardcode เฉพาะโดเมน** (ตารางรอบรถ, อ่างอาบน้ำ, `'คนขับ'`, `'เปิดยูสยังไง'`, `'ห้ามซัก'`, `'https://my-website.com'`, คำว่า `'ผ่าน LINE OA'`, ลงท้าย `'ค่ะ'` ตายตัว) |

---

## 2. Target Core Pipeline Architecture (Global-Tier & Lean)

```mermaid
flowchart TD
    IN["Incoming Turn (LINE / FB / App / Preview)"] --> PRE["Layer 0: Thin Deterministic Gate (0 LLM)<br/>• Mute/Pause/Form/RichMenu/Exact DIRECT<br/>• Clean Handoff Guard (no FAQ hijack)<br/>• Lean Phatic + Waiting Nudge + Gibberish/English Greet<br/>• Snapshot Unified TurnState (billing-safe)"]
    PRE -- "0-LLM Fast-Path" --> ACT["Declarative Action & Reply"]
    PRE -- "Needs Retrieval" --> TRIAGE["Layer 1: Smart Triage & Pre-Check<br/>• Check Multi-Question Signal / Short Follow-up / ASKED<br/>• Clean Query Planner (no blind concat)"]
    TRIAGE -- "Single Clear Query" --> RET1["Layer 2A: Clean Hybrid Retrieval<br/>BM25 + pgvector + RRF + Safe Place Filter<br/>+ Fixed selectContexts (Dropoff & Hybrid Gate)"]
    TRIAGE -- "Multi-Q / Follow-up / Low-Conf" --> DU["Layer 2B: Dialogue Understanding LLM (1 Call, JSON Schema)<br/>Inputs: message + hot history + snapshotted RoomState/lastTopic<br/>Outputs: turnType, classification, confidence,<br/>standaloneQuery, subQuestions[1..5], askedTopic"]
    DU -- "GENERAL (conf >= 0.70)" --> GEN["General LLM (1 Call, RoomState-aware)<br/>Static Prefix Cached"]
    DU -- "HANDOFF_REQUEST" --> ACT
    DU -- "BUSINESS / COMPLAINT / MULTI-Q" --> RET2["Parallel Sub-Query Hybrid Retrieval (Promise.all)<br/>Quota: Top-2 clean docs / sub-question<br/>Deduplicated Pool (max 8 docs, 16k chars)<br/>Product RAG allowed on rewrite"]
    RET1 -- "Confident (>= 0.75)" --> SYN["Layer 3: Grounded Synthesis (1 Call, JSON Schema)<br/>Cached Static Prefix + Dynamic Evidence in User/Context Block<br/>Adaptive reasoningEffort (low/medium), maxTok 2000-2500<br/>Outputs: decision, answer, evidenceIds, unanswered[], fallbackTopic"]
    RET1 -- "LOW_CONFIDENCE" --> DU
    RET2 --> SYN
    SYN -- "ANSWER (all covered)" --> ACT
    SYN -- "ANSWER + unanswered[]" --> PARTIAL["Partial Answer + Named Unanswered Bridge<br/>+ Declarative handoffRequested + unanswered[] for Admin"]
    SYN -- "INSUFFICIENT_CONTEXT" --> FB["Zero-Extra-Call Contextual Fallback<br/>(renders askedTopic/fallbackTopic, 0 hallucination)"]
    ACT --> COMMIT["Layer 4: Atomic Commit Gate<br/>Re-verify lease/lock & !isMuted BEFORE<br/>persisting reply, requestAdmin(), context.clear(), TurnMeta"]
    PARTIAL --> COMMIT
    FB --> COMMIT
```

---

## 3. เจาะลึก Edge Case: ถาม 5 คำถามในแชทเดียว (Q1, Q2, Q4, Q5 ตอบได้ — Q3 ตอบไม่ได้)

### 3.1 ทำไมโค้ดปัจจุบันถึง "พัง" หรือ "โยน Q4–Q5 ทิ้ง" ในเคสนี้? (8 จุดพังที่ตรวจสอบจากโค้ดจริง)

สมมติลูกค้าพิมพ์ 5 คำถามในข้อความเดียว โดย **K1, K2, K4, K5 มีใน KB** แต่ **K3 ไม่มีใน KB**:

1. **Pre-Gate Substring Hijack ([rule-intent.service.ts:11-37](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/rule-intent.service.ts#L11-L37)):** ถ้าคำถามข้อใดข้อหนึ่งมีคำใน `HANDOFF_KEYWORDS` (เช่น `"แจ้งปัญหา"`, `"ติดต่อพนักงาน"`) ระบบตัดจบเข้า `CONTACT_ADMIN` ทันที — **ไม่ตอบสักข้อ (0/4)**
2. **Single-Vector Dilution ([semantic-search.service.ts:37](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/semantic-search.service.ts#L37)):** เอา 5 คำถามรวมกันเป็น **1 Embedding เดียว** ทำให้ cosine similarity ของ K1/K2/K4/K5 ถูกเฉลี่ยตกลงต่ำกว่า `0.75` (และบ่อยครั้งตกต่ำกว่า floor `0.60`)
3. **BM25 `lexicalCoverage >= 0.5` ฆ่า K2, K4, K5 ([knowledge-retrieval.service.ts:444-450](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L444-L450)):** ในข้อความ 5 คำถาม แต่ละเอกสารจะตรงคำแค่ ~1/5 ของ query (`lexicalCoverage ≈ 0.20`) → เอกสาร keyword-only ตัวที่ 2+ ที่ `coverage < 0.50` **ถูกตัดทิ้งทั้งหมด!**
4. **Unrelated Vector Gate `< 0.75` ฆ่า K2, K4, K5 ([knowledge-retrieval.service.ts:451-460](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L451-L460)):** เอกสาร vector-only ตัวที่ 2+ ต้องมี `vectorSimilarity >= 0.75` ซึ่งแทบเป็นไปไม่ได้ภายใต้ 5-topic dilution → **ถูกตัดทิ้ง!**
5. **`MAX_RAG_CONTEXTS = 4` + Related-First Crowding ([knowledge-routing.constants.ts:4](file:///home/codeine/document/mine/chatbot-agents/src/shared/knowledge/knowledge-routing.constants.ts#L4), [knowledge-retrieval.service.ts:430-436, 479](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L430-L436)):** เพดานรับเอกสารสูงสุดมีแค่ **4 ชิ้น** แถมเรียงเอกสาร `isRelated(first, item)` ขึ้นก่อนหัวข้ออื่น — แค่ Q1 มีเอกสารเสริม 1 ชิ้น ก็กินไป 2/4 ช่องแล้ว **K4 หรือ K5 โดนเบียดตกขอบทันที!**
6. **Classifier Cap ที่ 3 ข้อ + `analysis.questions` เป็น Dead Code ([ai-intent-classifier.service.ts:32, 100](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/ai-intent-classifier.service.ts#L32), [intent-router.service.ts:251, 274-304](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L251)):**
   * `MAX_SUB_QUESTIONS = 3` → ตัด Q4, Q5 ทิ้งตั้งแต่ตอน decompose
   * `analysis.questions` **ไม่เคยถูกนำไปค้นหาเลย** (แค่ log ลง trace) และ prompt สั่งให้คืน `standaloneQuery` เหมือนเดิมเมื่อมีหลายคำถาม → **ไม่เกิด re-retrieval เลยสักรอบ!**
7. **`TRUNCATED_OUTPUT` จาก `maxOutputTokens=1500` + `reasoningEffort='medium'` ([answer.service.ts:395-396](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L395-L396)):** ตอบ 4 คำถามภาษาไทยเป็น JSON + medium thinking tokens ทะลุ 1,500 tokens ได้ง่ายมาก → JSON ขาดกลางคัน → **`TRUNCATED_OUTPUT` → โยนคำตอบทั้ง 4 ข้อทิ้งกลายเป็น Full Fallback!**
8. **UX ตาบอดทั้งลูกค้าและแอดมิน ([answer.service.ts:493-498](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L493-L498), [knowledge-instruction.ts:44-45](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/grounded/knowledge-instruction.ts#L44-L45)):**
   * `unanswered.slice(0, 3)` ตัดรายการที่ตอบไม่ได้เหลือแค่ 3 ข้อ
   * บอทต่อท้ายแค่ `PARTIAL_ANSWER_NOTE` กลางๆ (*"สำหรับคำถามส่วนที่เหลือ เจ้าหน้าที่จะตรวจสอบและแจ้งกลับอีกครั้ง"*) **โดยไม่บอกลูกค้าว่าข้อไหน (Q3) ที่ตอบไม่ได้** และ **ไม่ส่ง `unanswered[]` ไปใน `AdminNotification.metadata`** แอดมินต้องมานั่งอ่านไล่เช็กเองทั้ง 5 ข้อ!
   * ยิ่งถ้าใน 5 ข้อมี 1 ข้อเป็นคำถามสินค้า → `ProductRetrievalService` (`mode: 'BOTH'`) เข้าควบคุม แต่ `productAnswerSchema` **ไม่มีฟิลด์ `unanswered[]`** เลย บังคับให้ตก Full Fallback หรือเงียบหายไม่เรียกแอดมิน (`policyMissing` bug ที่ [product-answer.service.ts:80-91](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/rag/product-answer.service.ts#L80-L91))!

### 3.2 วิธีแก้ระดับ Global SaaS (ตอบครบ Q1, Q2, Q4, Q5 + ส่งแอดมินเฉพาะ Q3 — คุม Cost สูงสุด 2 LLM Calls)

1. **Multi-Question Detection ก่อน/ระหว่าง Triage:**
   * เพิ่มตัวตรวจจับสัญญาณหลายคำถามแบบ 0-LLM (เช่น มีเครื่องหมาย `?` ≥ 2, มีตัวเลขข้อ `1.` `2.` `3.`, มีบรรทัดคำถาม ≥ 2, หรือคำเชื่อมคำถาม `แล้ว...ไหม` / `อีกอย่าง` / `ด้วยไหม` หลายจุด) — ถ้าข้อความมีคำถาม ≥ 3 ข้อ **ให้เข้า Dialogue Understanding (Classifier + Decomposer) ก่อน** เพื่อแตก sub-questions แทนที่จะเสีย embedding รอบแรกแบบ diluted ฟรี!
2. **ขยาย `MAX_SUB_QUESTIONS` จาก `3` → `5` (และ `unanswered` cap เป็น `5`):**
   * กำหนดเพดานปลอดภัยที่ **5 ข้อ/ข้อความ** (ถ้าลูกค้าพิมพ์มา 8 ข้อ โมเดลจับ 5 ข้อหลัก + ข้อที่เกินใส่ `unanswered` หรือสรุปขอให้แยกถาม เพื่อคุม cost embedding ไม่ให้โดนยิง DoS)
3. **Parallel Sub-Query Hybrid Retrieval + Quota-Based Pool (`0 Extra LLM Calls`):**
   ```ts
   // ใน IntentRouterService: เมื่อ analysis.questions.length >= 2 (สูงสุด 5)
   // 1. ยิง retrieve แบบขนาน (latency ≈ 1 รอบ, ไม่ใช่ 5 รอบ!)
   //    ห้ามใช้ standaloneQuery ทับผลรวมเมื่อ questions.length >= 2
   const subResults = await Promise.all(
     questions.slice(0, 5).map((q) =>
       this.knowledgeRetrievalService.retrieve(q, {
         ...usage,
         recentMessages: [],
         forceGrounded: true,
         disableProduct: false, // อนุญาต Product RAG เมื่อ tenant เปิด
       }),
     ),
   );
   // 2. Round-Robin Quota Pool:
   //    - ดึง Top-1 ที่ผ่านเกณฑ์ของทุก sub-question ก่อน (การันตี Q1, Q2, Q4, Q5 ไม่โดนเบียด!)
   //    - แล้วค่อยเติม Top-2 / related companions จนครบ MAX_MULTI_Q_CONTEXTS = 8 (16,000 chars)
   //    - Sub-question ที่หาหลักฐานไม่เจอเลย (เช่น Q3) บันทึกลง unretrievedQuestions[]
   ```
   * **ความฉลาดของ Round-Robin Quota:** แม้ Q1 จะมีเอกสาร related 3 ชิ้น ก็จะไม่มีวันเบียด Q2, Q4, Q5 ตกขอบ และ **Q3 ที่ไม่มีข้อมูลจะไม่ส่ง noise doc มั่วๆ เข้าไปกวนโมเดล!**
4. **Partial-Answer Synthesis & Named Unanswered Handoff:**
   * ปรับ `knowledge-instruction.ts` ให้ชัดว่า: **ห้ามคืน `INSUFFICIENT_CONTEXT` หากมีอย่างน้อย 1 คำถามย่อยที่มีหลักฐานชัดเจน** — ให้ตอบทุกข้อที่มีหลักฐานแบบจัดหัวข้ออ่านง่าย (bullet/ข้อ) + ใส่เฉพาะข้อที่ขาด (เช่น Q3) ลง `unanswered[]`
   * ปรับการประกอบคำตอบใน [answer.service.ts:490-498](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L490-L498):
     ```text
     [คำตอบของ Q1, Q2, Q4, Q5 แบบมีหลักฐานครบถ้วน]

     สำหรับเรื่อง [Q3] ตอนนี้ยังไม่มีข้อมูลในระบบ เจ้าหน้าที่จะตรวจสอบและแจ้งกลับอีกครั้งนะคะ
     ```
   * ส่ง `unanswered: [Q3]` เข้า `AdminNotification.metadata` ตอน `requestAdmin()` → แอดมินเปิดแชทมาเห็นทันทีว่า *"บอทตอบไป 4 ข้อแล้ว เหลือแค่ช่วยตอบเรื่อง Q3"*!
5. **ปรับ Budget ป้องกัน `TRUNCATED_OUTPUT`:**
   * Single-Q easy RAG (`selectedItems.length <= 2` และ `topVector >= 0.78`): `reasoningEffort: 'low'`, `maxOutputTokens: 1500`
   * Multi-Q (`questions.length >= 2` หรือ `selectedItems.length >= 3`): `reasoningEffort: 'low'`, `maxOutputTokens: 2500`
6. **ปิดช่องโหว่ Product + Policy (`BOTH`) Mode:**
   * เพิ่ม `unanswered` และ `handoff: true` เมื่อ `policyMissing === true` ใน [product-answer.service.ts:80-91](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/rag/product-answer.service.ts#L80-L91)

---

## 4. Fallback ควรเข้า LLM ไหม? — สถาปัตยกรรม "Zero-Extra-Call Contextual Fallback"

### คำตอบตรงไปตรงมาตาม Global Best Practice
* **❌ อย่ายิง LLM รอบใหม่แยกต่างหาก (`answerGeneral`) เพื่อเขียนคำขอโทษ Fallback:**
  1. **เปลืองเงินและช้าขึ้น +1 LLM call (+1.5–3 วินาที)** ในเทิร์นที่ลูกค้าไม่ได้คำตอบอยู่แล้ว
  2. **เสี่ยงหลอน (Hallucination Risk สูงสุด):** โมเดล General ไม่มีหลักฐาน KB จึงมักเผลอ "เดาขั้นตอน / สัญญาว่าจะคืนเงิน / ระบุเวลารอ 5–10 นาที" ซึ่งก่อความเสียหายทางธุรกิจ
  3. **พังตอนระบบขัดข้อง:** ถ้าสาเหตุ fallback คือ `PROVIDER_ERROR`, `AI_BUDGET_EXHAUSTED`, หรือ `InsufficientCreditException` ยิง LLM เพิ่มไม่ได้อยู่แล้ว
* **❌ แต่อย่าใช้ Static Fallback แข็งๆ ตัวเดียวทุกสถานการณ์เหมือนกัน** (ทำให้ลูกค้าหงุดหงิด รู้สึกว่าบอทไม่เข้าใจสิ่งที่เพิ่งพิมพ์ไป)

### ✅ ท่าที่ดีที่สุดในโลกจริง: **3-Tier Zero-Extra-Call Contextual Fallback (0 Extra LLM Calls, 0% Hallucination)**

หลักการคือ **ในเทิร์นที่ตก Fallback ปกติ เราเรียก Classifier หรือ Grounded LLM ไปแล้ว 1 รอบ — และมันได้ `askedAbout` / `standaloneQuery` / `unanswered[]` ออกมาฟรีๆ อยู่แล้ว!** ไม่จำเป็นต้องเสีย LLM อีกรอบเลย:

| Tier | กรณีที่เกิด Fallback | ใช้ LLM เพิ่มไหม? | ตัวอย่างคำตอบที่ลูกค้าได้ (ปรับตาม `politeParticle` อัตโนมัติ) | Action หลังบ้าน |
|---|---|---:|---|---|
| **Tier 1: Contextual Topic Fallback (ใช้ 90% ของเคส)** | Grounded ตอบ `INSUFFICIENT_CONTEXT` หรือ Classifier ตอบ `BUSINESS` + 0 evidence (มี `askedAbout` / `fallbackTopic` จาก LLM รอบเดิมอยู่แล้ว) | **0 Extra LLM** | *"ขออภัยค่ะ สำหรับเรื่อง **การขอคืนเงินกรณีทำตั๋วหาย** ตอนนี้ยังไม่มีข้อมูลรายละเอียดในระบบ เดี๋ยวส่งต่อให้เจ้าหน้าที่ช่วยตรวจสอบและแจ้งกลับในแชทนี้ให้นะคะ"* | `requestAdmin` + แนบ `askedAbout` & `fallbackReason` ใน `AdminNotification.metadata` |
| **Tier 2: Inline Safe Contextual Abstention (Optional Upgrade)** | อยู่ใน **Grounded JSON call เดิม** (เพิ่มฟิลด์ `handoffNote` ≤ 160 chars เมื่อ `decision = INSUFFICIENT_CONTEXT`) + ตรวจด้วย deterministic regex guard (ห้ามมีตัวเลข/ราคา/ETA/คำทักทายถ้า `waitingForStaff`) ถ้าไม่ผ่าน guard → ถอยกลับ Tier 1 | **0 Extra LLM** | *"ขออภัยค่ะ เรื่องการเปลี่ยนแปลงชื่อผู้โดยสารหลังออกตั๋วต้องให้เจ้าหน้าที่ตรวจสอบสิทธิ์ให้โดยตรง เดี๋ยวส่งต่อแอดมินเข้ามาดูแลให้นะคะ"* | `requestAdmin` + บันทึก `askedAbout` |
| **Tier 3: Safe Typed Static Fallback** | `RETRIEVAL_ERROR`, `CONFLICTING_CANDIDATES`, `PROVIDER_ERROR`, `AI_BUDGET_EXHAUSTED`, `NO_ROOM` (Preview) | **0 LLM** | *แยกตามสาเหตุ:*<br/>• ปกติ: `setting.fallbackMessage` *(เคารพ `politeParticle`)*<br/>• `CONFLICTING_CANDIDATES`: *"ข้อมูลเรื่องนี้มีรายละเอียดหลายเงื่อนไข ขอให้เจ้าหน้าที่ช่วยยืนยันให้เพื่อความถูกต้องนะคะ"*<br/>• `NO_ROOM` (Preview): **ห้ามสัญญาว่าจะเรียกแอดมิน** (แจ้งว่า *"ไม่พบข้อมูลในคลังความรู้ (โหมดทดสอบ)"*) | `requestAdmin` เฉพาะเมื่อมีห้องจริง (ไม่ยิงบน Preview) |

**ข้อควรแก้คู่กันเรื่อง `contextPolicy` ตอน Fallback:**
* ปัจจุบัน `fallbackResponse()` ตั้ง `contextPolicy: 'CLEAR'` ทุกครั้ง — ถ้าเกิด `PROVIDER_ERROR` / `RETRIEVAL_ERROR` ชั่วคราว หรือตก fallback แค่ 1 คำถาม **การล้าง `chat:context` ทิ้งทันทีทำให้บอทความจำเสื่อมในเทิร์นถัดไป!** ควรเปลี่ยนเป็น **`EXCLUDE`** (ไม่ใส่คำตอบ fallback เข้าประวัติ แต่เก็บหัวข้อเดิมไว้) ยกเว้นเมื่อลูกค้าขอเปลี่ยนเรื่อง/แอดมิน `resume-bot`

---

## 5. Deep Audit: Session, Handoff, Mute & Room State (ทุกช่องทาง)

> **คะแนนปัจจุบันเทียบ Global SaaS: `5.5 / 10`** — แข็งแรงดีบน single-node LINE outbox (`LineDeliveryService` + Lua `HOLD_FOR_ADMIN_SCRIPT`), แต่มี **Split-Brain State across 6 stores** และ **6 บั๊กระดับ Critical/High** ที่ต้องแก้ก่อนขยายเป็น SaaS

### 5.1 แผนที่ State ทั้งหมดในระบบปัจจุบัน

| แหล่งเก็บ | Key / Column | TTL | หน้าที่จริง | จุดเสี่ยงที่ตรวจพบ |
|---|---|---|---|---|
| **Redis** | `chat:session:{userId}` | 30m (sliding `GETEX`) | ฟอร์ม `REGISTER` | `START_AI_CHAT` เขียน ghost session `GENERAL_QUESTION` ที่ไม่มีใครอ่านและ `CANCEL` ไม่ลบ; `resumeBot` ไม่ลบ |
| **Redis** | `chat:control:{userId}` | `ADMIN` 10m / `PAUSE` 7d | Mute บอท | **ไม่มีความทนทานใน DB** — Redis รีสตาร์ทหรือ `UserLimitResetService.clearAll` ล้าง `PAUSE` ทั้งระบบทันที! |
| **Redis** | `chat:context:{convId}` | 30m (on append) | ประวัติ 3 เทิร์น (6 msg) | สั้นเกินไป (`X05` พังหลัง 30 นาที), โดน `CLEAR` ทิ้งตอน fallback error |
| **Redis** | `chat:turnmeta:{convId}` | 24h (`86400s`) | `lastAct`, `handoffNoticeAt`, `lastAdminAt`, `askedText` | `askedText` เป็น dead code; `handoffNoticeAt` โดนทับทุกครั้งที่ nudge; Preview `deleteSession` ลืมลบ |
| **Redis** | `chat:pipeline:paused` | ถาวร | Global Kill Switch | `APP` (public guest API!) **bypass switch นี้**; Redis error → fail open เป็น `false` แม้ env ตั้ง `true` |
| **Postgres** | `lineConversation.status` / `channelConversations.status` | **ไม่มีวันหมดอายุ** | `'open'` \| `'waiting_admin'` | **Zombie `waiting_admin`** หลัง 24 ชม. ขัดกับ `chat:turnmeta` ที่หมดอายุ 24 ชม. |
| **Postgres** | `channelConversations.activeTurnId` / `activeUntil` | 120s **(ไม่มี heartbeat)** | Room lock (FB/App) | เทิร์นช้าเกิน 120s โดนแย่ง lock; FB ไม่มี recovery sweep สำหรับ `PENDING`/`SENDING` |
| **In-Memory** | `LineEventsProcessor.userProcessingTails` | Process lifetime | เรียงคิวต่อ user (LINE) | **พังเมื่อรันหลาย instance** (multi-replica ออกคำตอบสลับลำดับ + แย่งเขียน session/TurnMeta) |

### 5.2 บั๊กระดับ Critical / High ที่พิสูจน์จากโค้ดจริง

1. **[CRITICAL] In-Flight Bot Turn แย่งเปิด `waiting_admin` ทับแอดมิน (Race Condition ทุกช่องทาง):**
   * *จุดพัง:* [chatbot.service.ts:85, 577, 605, 618](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/chatbot.service.ts#L85), [message-processor.service.ts:89-91](file:///home/codeine/document/mine/chatbot-agents/src/modules/conversation/message/message-processor.service.ts#L89-L91)
   * *สถานการณ์:* ลูกค้าส่งข้อความตอน `t=0` → LLM คิด 5 วินาที → แอดมินตอบตอน `t=2` (`chat:control=ADMIN`, `status='open'`) → LLM จบตอน `t=5` ด้วย fallback/partial → `ChatbotService` เรียก `requestAdmin()` **โดยไม่เช็ก `isMuted()` ซ้ำ** → พลิกห้องกลับเป็น `waiting_admin` + เด้ง Notification ปลอม + ล้าง `chat:context` ทั้งที่แอดมินกำลังคุยอยู่!
   * *วิธีแก้:* เปลี่ยนให้ `ChatbotService` คืน **`handoffRequested: boolean` แบบ Declarative** ใน `ChatResponse` แล้วค่อยรัน `requestAdmin()` + `context.clear()` **หลัง `saveReply` ยืนยัน lease/lock และ `!isMuted()` แล้วเท่านั้น**
2. **[CRITICAL] Zombie `waiting_admin` + บั๊ก TTL Inversion ใน `phatic-policy.ts`:**
   * *จุดพัง:* `TURN_META_TTL_SEC` (`86400s`) เท่ากับ `HANDOFF_WAITING_MAX_AGE_SEC` (`86400s`) ใน [phatic-policy.ts:67-75](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/utils/phatic-policy.ts#L67-L75) และ [chatbot.service.ts:614-622](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/chatbot.service.ts#L614-L622)
   * *ผลลัพธ์:* ห้องที่ `waiting_admin` เกิน 24 ชม. (แอดมินไม่ได้ตอบ) → Redis ลบ `chat:turnmeta` (`handoffNoticeAt = undefined`) →
     * ถ้าลูกค้าถามคำถามธุรกิจที่ตอบไม่ได้ → DB ยังเป็น `waiting_admin` → `ALREADY_WAITING` → **บอทเงียบสนิท (`text: ''`), ไม่แจ้งเตือนแอดมิน, ห้องตายถาวร!**
     * ถ้าลูกค้าพิมพ์ `"รอนานแล้ว"` (`WAITING_NUDGE`) → ข้าม `if (meta.handoffNoticeAt !== undefined)` แล้วตอบ `HANDOFF_WAITING_NUDGE` **สัญญาหลอกๆ ว่าเจ้าหน้าที่กำลังมา** ทั้งที่ผ่านไปหลายวันแล้ว!
   * *วิธีแก้:* เก็บ `handoffRequestedAt` ใน Postgres (`lineConversation` / `channelConversations`) แยกจาก `lastHandoffPingAt` ใน `TurnMeta`, และถ้า `waiting_admin` ค้างเกิน 24 ชม. ให้ถือว่าหมดอายุ (re-notify แอดมินใหม่หรือเปิดห้องใหม่แทนที่จะเงียบถาวร)
3. **[CRITICAL] Facebook Outbound ไม่มี Recovery Loop + ไม่เช็ก Mute ตอน Retry:**
   * *จุดพัง:* [channel-outbound.service.ts:48-93](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/channel-outbound.service.ts#L48-L93), [channel-store.adapter.ts:102, 218-254](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/channel-store.adapter.ts#L102), [message-processor.service.ts:35-39](file:///home/codeine/document/mine/chatbot-agents/src/modules/conversation/message/message-processor.service.ts#L35-L39)
   * *ผลลัพธ์:* ต่างจาก LINE ที่มี 5s sweep, FB ไม่มี recovery loop ถ้า worker ตายระหว่างส่ง (`SENDING`) ข้อความค้างถาวร; และตอน retry `MessageProcessorService` ข้ามไป `deliver()` โดย **ไม่เช็ก `isMuted()`** → บอทส่งข้อความแทรกแอดมินได้! แถม FB ส่งรูปภาพยังตอบ `"text only"` แทนที่จะเป็น `IMAGE_HANDOFF` เหมือน LINE
4. **[HIGH] ลำดับ `holdForAdmin` บน LINE กับ FB/App สวนทางกัน:**
   * LINE ([line-delivery.service.ts:153-162](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/line/delivery/line-delivery.service.ts#L153-L162)): mute บอท 10 นาที **ก่อน** `pushText` → ถ้าส่งไม่ผ่าน ลูกค้าโดนปิดบอทฟรี 10 นาที
   * FB/App ([channel-inbox.service.ts:353-361](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/inbox/channel-inbox.service.ts#L353-L361)): `holdForAdmin` อยู่ใน `try/catch` ที่กลืน error → Redis กระตุกนิดเดียว บอทไม่โดน mute แล้วตอบแทรกแอดมิน
5. **[HIGH] Global Pause โดน Bypass โดย Public App API & Fail-Open:**
   * [channel-store.adapter.ts:185-190](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/channel-store.adapter.ts#L185-L190) ยอมให้ `channel === 'APP'` (ซึ่งคือ public guest API!) ข้าม global pause ได้ และ [pipeline-switch.service.ts:47](file:///home/codeine/document/mine/chatbot-agents/src/modules/conversation/message/pipeline-switch.service.ts#L47) คืน `false` ตอน Redis ล่มแม้ตั้ง `CHAT_PIPELINE_PAUSED=true`
6. **[MEDIUM] State Hygiene Gaps อื่นๆ ที่ควรเก็บกวาด:**
   * `markHandoffNotice()` บน image handoff ทิ้ง `lastAct: 'ASKED'` ค้างไว้ → เทิร์นถัดไป `"ครับ"` หลุดเข้า RAG
   * `handoffNoticeAt` โดนทับเป็น `Date.now()` ทุกครั้งที่ nudge → `waitingSinceMinutes` รีเซ็ตเป็น `0` ตลอด
   * `handleStickerMessage` ไม่รับ `handoffPending` และไม่เช็ก `lastAdminAt` → สติกเกอร์แทรกห้องรอแอดมิน/แอดมินกำลังคุย
   * `AdminUserViewService` (Preview) หลุดไป query ตาราง `lineConversation` ทุกครั้งที่ fallback + `deleteSession` ลืมลบ `chat:turnmeta:preview:*`
   * `UserLimitResetService.clearAll()` ล้าง `chat:control:*` (ปลดล็อกห้องที่แอดมินกด `PAUSE` 7 วันทิ้งทั้งระบบ!)
   * `holdBotForAdmin` เรียก `sessions.mute(id, 'ADMIN')` ทับ `PAUSE` 7 วัน และไม่เรียก `turnMeta.markAdmin()`
   * `resumeBot` ไม่ล้าง `chat:session:{userId}` และ LINE `resumeBot` ใช้ `findUniqueOrThrow` คืน 500 แทน 404
   * **Multi-instance:** เปลี่ยน LINE `userProcessingTails` `Map` เป็น distributed per-room lock + เพิ่ม heartbeat ให้ `channelConversations.activeUntil` + ติด `@socket.io/redis-adapter` ให้ `NotificationGateway`

### 5.3 Target State Machine (Global SaaS Standard)

```mermaid
stateDiagram-v2
    [*] --> BOT_ACTIVE
    BOT_ACTIVE --> HANDOFF_QUEUED : requestAdmin (text/partial/fallback/image/complaint)
    BOT_ACTIVE --> PAUSED : admin pause-bot (DB persisted)
    HANDOFF_QUEUED --> AGENT_ACTIVE : admin reply accepted (mute + markAdmin + status=open)
    HANDOFF_QUEUED --> BOT_ACTIVE : admin resume-bot OR handoffRequestedAt > 24h auto-reopen
    HANDOFF_QUEUED --> PAUSED : admin pause-bot (clears queue alert)
    AGENT_ACTIVE --> BOT_ACTIVE : mute TTL expires (TurnMeta keeps 30m quiet ack) OR resume-bot
    AGENT_ACTIVE --> PAUSED : admin pause-bot (never shortened by ADMIN hold)
    PAUSED --> BOT_ACTIVE : admin resume-bot OR botMuteUntil expires
```

> **หลัก SaaS:** ย้าย `botMode` (`AUTO | ADMIN_HOLD | PAUSED`), `botMuteUntil`, `handoffRequestedAt`, และ `stateVersion` (epoch counter) ลง Postgres บนตาราง conversation (ใช้ Redis เป็น cache ระยะสั้น) เพื่อกัน Redis restart ล้าง mute และใช้ `stateVersion` ป้องกัน in-flight turn เขียนทับแอดมิน

---

## 6. Deep Audit: Retrieval, Scoring, Intent & General-vs-Business Logic

### 6.1 ปัญหา Scoring / Retrieval / Filtering ที่ทำให้ "มีคำตอบแต่ตก Fallback" หรือ "ตอบมั่ว"

| # | จุดบกพร่องในโค้ดจริง | ผลกระทบ | แนวทางแก้ระดับ Global SaaS |
|---|---|---|---|
| **1** | **รูรั่ว `selectContexts()` ([knowledge-retrieval.service.ts:444-460](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L444-L460))** | เอกสารขยะแบบ hybrid อ่อน (`vec=0.601` + ติดคำสามัญ 1 คำ `cov=0.08`) ข้ามเงื่อนไขทั้ง 2 ตัวทะลุเข้า Prompt เต็ม 4 ช่อง → เปลือง input token 30–40% + ดัน thinking token ชนเพดาน | ใช้ **Unified Relative Dropoff + Quality Gate** สำหรับเอกสารที่ 2+: ถ้า `topVector >= 0.75` และ `topVector - itemVector > 0.10` กับ `cov < 0.50` → ตัดทิ้ง; และถ้า `!strongVector(item)` ต้องมี `cov >= 0.45` หรือ `isRelated` เท่านั้น |
| **2** | **เพดาน 500 แถวปิด `safeDirect` ทั้งระบบ ([answer-pattern.service.ts:135-138](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/answer-pattern.service.ts#L135-L138))** | พอ KB โตเกิน 500 แถว `safeDirect` กลายเป็น `false` ทุกแถว (0 DIRECT hits!) และแถวหลัง 500 หายจาก lexical search | ทำ Exact-match lookup ผ่าน Postgres index (`questionExamples` normalized hash / GIN index) แทนการ scan แค่ 500 แถวใน memory |
| **3** | **`thai-bm25.ts` ตัดคำ 1 ตัวอักษร & ตัวเลขล้วน ([thai-bm25.ts:22, 201-208](file:///home/codeine/document/mine/chatbot-agents/src/shared/text/thai-bm25.ts#L22))** | คำถามอย่าง `"ไซส์ S"`, `"รุ่น A"`, `"สาย 999"` ได้ BM25 = `0` → หาไม่เจอ | อนุญาต 1-char alphanumeric token (`[A-Za-z0-9]`) และตัวเลขที่อยู่คู่บริบท/ใน `keywords` ของ KB |
| **4** | **`filterByPlace` false match คำสั้นภาษาไทย ([knowledge-places.ts:45](file:///home/codeine/document/mine/chatbot-agents/src/shared/knowledge/knowledge-places.ts#L45))** | ใช้ `text.includes(place)` แบบ raw substring → ถ้ามี KB จังหวัด `"เลย"` คำว่า `"แพงจังเลย"` / `"ตอบช้าจังเลย"` จะถูกกรองเหลือแค่จังหวัดเลย! | ใช้ `Intl.Segmenter('th')` token-boundary check หรือต้องมี prefix/บริบทสถานที่สำหรับจังหวัดพ้องรูป (`เลย`, `ตาก`, `น่าน`, `แพร่`) + โหลด place vocabulary จาก cache เสมอ |
| **5** | **`resolveRetrievalQuery` ก่อ False `CLARIFY` ([follow-up-patterns.ts:25-37](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/utils/follow-up-patterns.ts#L25-L37))** | `AMBIGUOUS_CONTEXT` บล็อก `"กับ"`/`"หรือ"` และ `PRIVATE_CONTEXT` บล็อก `"ชื่อ"`/`"ที่อยู่"` → คำถามปกติอย่าง `"ที่อยู่ร้านอยู่ไหน"` ใช้เป็นบริบทต่อไม่ได้ แล้วคืน `CLARIFY` | แคบลงให้บล็อกเฉพาะคำเปรียบเทียบจริง (`ระหว่าง...กับ`, `เปรียบเทียบ`) และ PII จริง (เลขบัตร/เบอร์/บัญชี) ไม่บล็อก `"ชื่อร้าน"`/`"ที่อยู่ร้าน"` |
| **6** | **Re-retrieval กลืน Conflict / Error & ทับด้วย Keyword อ่อน ([intent-router.service.ts:287-289](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L287-L289), [route-stages.ts:242-257](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/utils/route-stages.ts#L242-L257))** | ถ้ารอบ 2 เจอ `CONFLICTING_CANDIDATES` หรือ `RETRIEVAL_ERROR` (`selectedItems = []`), router เมินแล้วไปตอบจากรอบ 1 ที่อ่อนกว่า; และ `evidenceStrength` คืน `0` สำหรับทุก keyword-only ทำให้ BM25 `0.11` ทับ BM25 `12.0` (`0 >= 0`) | Propagate `CONFLICTING_CANDIDATES`/`RETRIEVAL_ERROR` จากรอบ 2 เสมอ; ให้ `evidenceStrength` แยก tier (exact=2 > vector=0..1 > keyword=`rawScore/(1+rawScore)*0.5`); และ restore trace เดิมเมื่อไม่ใช้รอบ 2 |
| **7** | **`ProductAnswerService` ทิ้ง `roomState` ([product-answer.service.ts:142-168](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/rag/product-answer.service.ts#L142-L168)) + `policyQuery` ไม่ส่ง `forceGrounded` ([product-retrieval.service.ts:501](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/rag/product-retrieval.service.ts#L501))** | ห้อง `waiting_admin` ที่เปิด Product RAG กลับไปทักสวัสดีเมื่อ Product Planner ตอบ `GENERAL`; และ `policyQuery` ที่โมเดลแต่งอาจไปยิง `DIRECT` preset ตรงๆ | ส่ง `WAITING_ADMIN_GENERAL_RULES` + `roomState` เข้า `ProductAnswerService` โหมด `GENERAL`; บังคับ `forceGrounded: true, recentMessages: []` บน planner `policyQuery`; และให้ `disableProduct: false` บน classifier re-retrieval |
| **8** | **General vs Business & Pre-Gate Edge Leaks** | • Classifier `GENERAL` ไม่เช็ก `confidence` (F5)<br/>• Classifier ไม่มี `responseJsonSchema` (JSON พัง → fallback)<br/>• `"hi"` / `"hey"` / `"good morning"` หลุดไปเสีย 2 LLM + 1 Emb<br/>• `RuleIntent` substring `'แจ้งปัญหา'` / `'ติดต่อพนักงาน'` ดัก FAQ (`"วิธีแจ้งปัญหา"`, `"เบอร์ติดต่อพนักงาน"`) | • ถ้า `GENERAL` แต่ `confidence < 0.70` และมี `selectedItems` → ถือเป็น `BUSINESS` (fail safe)<br/>• ใส่ `responseJsonSchema` ให้ Classifier<br/>• เพิ่ม English greetings ใน `DETECT_GREET` + Gibberish pre-gate (0 LLM)<br/>• กันคำถามแนว FAQ (`วิธี`, `เบอร์`, `ช่องทาง`, `กี่โมง`) ก่อนยิง `HANDOFF_KEYWORDS` |

---

## 7. Audit ของ Branches `feat/turn-understanding-c`, `d`, `f` — อะไรควรหยิบ อะไรควรทิ้ง?

> **คำตัดสินหลัก:** **ห้าม merge branches `c`, `d`, `f` เข้ามาตรงๆ!** เพราะทั้ง 3 branch แตกจาก Phase B เก่า (`40b7451`) ก่อน `PHATIC_GENERAL` (`9f1ccd0`) และ `RoomStateContext` (`6c540ba`) ทำให้ชนกันหนักถึง **13 ไฟล์**, ทับซ้อน state (`ClassifierTurnState` vs `RoomStateContext`), บวม prompt ~2 เท่า, และมีบั๊กร้ายแรงหลายจุด

### ตารางคัดแยก "หยิบมาสร้างใหม่แบบ Lean" vs "ทิ้ง"

| ชิ้นส่วนจาก Branch C / D / F | สถานะ | เหตุผลเชิงเทคนิค |
|---|---|---|
| **`TurnMetaStore.snapshotTurnState` (`chat:turnstate:{turnId}`)** *(Phase C)* | ✅ **หยิบมาใช้ทันที!** | ปิดบั๊กแฝงที่มีอยู่จริงบน `HEAD` (`6cbe98c`) ตอนนี้! เพราะ `roomStateOf` คำนวณ `waitingSinceMinutes` จาก `Date.now()` สดๆ ทำให้ตอน retry hash ของ prompt เปลี่ยนและ billing replay พลาด (double-bill!) — snapshot 1 ครั้งต่อ `turnId` แก้ขาด |
| **Native `responseJsonSchema` บน Classifier + `turnType` (`HANDOFF_REQUEST`, `COMPLAINT`, `FOLLOW_UP`)** *(Phase C)* | ✅ **หยิบมาใช้ (ปรับใหม่ให้ Lean)** | ปิด JSON parse fail + รองรับลูกค้าโมโหแล้วถามงาน (`P13`: ตอบคำถามให้เสร็จ + แจ้งแอดมิน) — **ต้องแก้ 3 บั๊กจาก C:** (1) ไม่ใส่ตัวอย่างรถทัวร์ BKS 7 ข้อลง global prompt (2) Pure `COMPLAINT` (`GENERAL`) ห้ามตั้ง `businessFallback: true` (3) ลบ `turnType === 'PHATIC'` ที่วนกลับเข้า `SMALL_TALK_REPLY` จนหลอก trace ว่าข้าม retrieval/classifier |
| **`FOLLOW_UP` rewrite-wins + `todaysDecision` fallback** *(Phase C)* | ✅ **หยิบมาใช้** | เมื่อ rewrite follow-up เจอเอกสารใหม่ ให้เชื่อ query ที่ rewrite แม้ raw query สั้นๆ จะบังเอิญได้ score สูงกว่า; ถ้า classifier ล้มค่อยถอยกลับ `todaysDecision` |
| **`CLARIFY_MAX_ASKS = 2` (`CLARIFY_LIMIT` → แอดมิน)** *(Phase D)* | ✅ **หยิบมาใช้** | กฎ ~15 บรรทัด กันบอทวนถาม `"ช่วยอธิบายเพิ่มเติม"` ไม่รู้จบ (ต้องผูก scope กับหัวข้อ/เวลาไม่ให้ปนข้ามเรื่อง) |
| **Monitoring SQL (`Q1–Q7`)** *(Phase F)* | ✅ **หยิบมาใช้ (แก้ SQL 4 จุด)** | ใช้จับ Fake Handoff, Greeting Loop, Token/Latency ได้ดีมาก — แก้ Q1 เพิ่ม `PHATIC_GENERAL`/`HANDOFF_WAITING_NUDGE`, Q2 รวม `COMPLAINT`/`PARTIAL`, Q3 แก้ `decision-log.builder.ts` (`SMALL_TALK_REPLY` → `GENERAL`), Q7 ใส่ time bound + กรองซ้ำ `CLARIFY` |
| **`SHORT_FOLLOWUP_MAX_GRAPHEMES = 24` Trigger** *(Phase C)* | ❌ **ทิ้ง / เปลี่ยนสูตร** | คำถามไทยปกติ 70% สั้น `<= 24` graphemes (`"ร้านเปิดกี่โมงคะ"` = 12, `"จ่ายเงินช่องทางไหน"` = 16) → เปิดใช้จริงจะยิง 2 LLM แทบทุกเทิร์น! ควรเปลี่ยนเป็น **Explicit Follow-up / Anaphora / `ASKED` / Multi-Q Signal Gate** (ทริกเกอร์เฉพาะ ~15–25% ของเทิร์นจริง) |
| **`inventsNumbers` Guard (`standalone-query.ts`)** *(Phase C)* | ❌ **ทิ้ง / ระวัง** | มี false positive กับภาษาไทย (`"หกโมงเย็น"` → `"6 โมงเย็น"`, `"สองใบ"` → `"2 ใบ"`, `"06:45"` → `"6:45"`) ทำให้ rewrite ที่ถูกต้องโดนทิ้ง |
| **`clarify-resolver.ts` & `PendingClarify.options` (~400 LOC)** *(Phase D)* | ❌ **ทิ้ง (Dead Code + 3 Critical Bugs)** | ปัจจุบันไม่มีโค้ดส่วนไหนสร้าง `options` เลย (`options: []` ตลอด) แถมมี 3 บั๊กร้ายแรง: (1) `clear()` ก่อน LLM call ทำลาย retry idempotency (2) จับ negation ผิด (`"ไม่ใช่รอบเช้า ขอคืนตั๋ว"` โดนตีว่าเลือก `"รอบเช้า"` แถมวิ่งก่อน `cancel`!) (3) reprompt ทับ `options: []` ทิ้ง — รอจนกว่าจะมี Quick-Reply UI ค่อยสร้างใหม่ให้สะอาด |

---

## 8. Prompt Leanness, Prompt Caching (ลด Cost 50–80%) & Code De-Bloating

### 8.1 Quick Win ด้าน Cost ที่ใหญ่ที่สุด: **เปิด Prompt Caching บน OpenRouter / Claude**

จากการตรวจสอบ [openrouter-ai.provider.ts:100-111](file:///home/codeine/document/mine/chatbot-agents/src/ai-provider/providers/openrouter-ai.provider.ts#L100-L111) และ [ai-setting-prompt.composer.ts:12-28](file:///home/codeine/document/mine/chatbot-agents/src/modules/ai/prompt/ai-setting-prompt.composer.ts#L12-L28):
* ระบบ **parse `cachedInputTokens` / `cacheWriteTokens` ไว้แล้ว** และใน [ai-model-list-prices.ts:274-278](file:///home/codeine/document/mine/chatbot-agents/src/modules/usage/billing/ai-model-list-prices.ts#L274-L278) ราคา `claude-haiku-5.5` cached input ถูกกว่าถึง **10 เท่า** (`\$0.01` vs `\$0.10` / 1M)!
* **แต่ `OpenRouterProvider` ส่ง `system` เป็น flat string ธรรมดา — ไม่เคยใส่ `cache_control: { type: 'ephemeral' }` เลย** → Cache Hit = **0% ตลอดกาล!**
* **วิธีแก้ (ได้ 2 เด้ง: ประหยัดเงิน 50–80% + ปิดช่องโหว่ Prompt Injection `CLAUDE.md` F6):**
  1. แยก `systemInstruction` ออกเป็น **2 ส่วนชัดเจน**:
     * **Static Cached Prefix (System message + `cache_control: { type: 'ephemeral' }`):** `systemPrompt` + `ownerPrompt` + `tone` + `skills` + `responseStyle` + `modeRules` *(คงที่ 100% ทุกเทิร์นของ tenant นั้น!)*
     * **Dynamic Per-Turn Evidence (วางใน User message block หรือ System block ที่ 2 หลัง breakpoint):** `<ragContext>` (JSON แบบ compact ไม่มี `null, 2`), `<roomState>` (เฉพาะตอน waiting), และข้อความลูกค้า
  2. แคช `prisma.aiSetting.findFirst` ใน memory (TTL 5 นาที + Redis pub/sub invalidation แบบ `AnswerPatternCacheService`) — ลด DB query ซ้ำ 1–2 ครั้งต่อทุกเทิร์น
  3. ใช้ singleton `OpenAI` / `GoogleGenAI` client แทน `new OpenAI()` / `new GoogleGenAI()` ใหม่ทุก LLM call (ลด TLS handshake latency ~100–250ms)

### 8.2 Lean Prompts — ตัด Token ส่วนเกินที่ได้ผลทันที (ลด ~25–35% Input Tokens)

1. **ตัด Leading Whitespace ใน Template Literals:** `knowledge-instruction.ts` (167 chars), `product-prompt.ts` (238 chars), `SLOT_PLANNER_RULES` (42 chars) ส่งช่องว่าง indent เข้า LLM ฟรีทุกเทิร์น
2. **Compact JSON ใน `composeAiAnswerPrompt` ([ai-setting-prompt.composer.ts:90](file:///home/codeine/document/mine/chatbot-agents/src/modules/ai/prompt/ai-setting-prompt.composer.ts#L90)):** เปลี่ยน `JSON.stringify(value, null, 2)` → `JSON.stringify(value)` และตัดคีย์ว่าง/ซ้ำใน `toRagContext` (ไม่ต้องส่ง `source` + `id` ซ้ำเมื่อมี `ref` แล้ว, ไม่ส่ง `category:""`/`entityKey:""`/`topicKey:""` ที่ว่าง, ไม่ copy `title` ซ้ำลง `content` เมื่อ `description` เป็น null)
3. **ไม่ส่ง Empty XML Tags:** ข้าม `<ownerPrompt>`, `<tone>`, `<skill>`, `<ragContext>` เมื่อค่าว่าง (ตอนนี้ส่ง `<ragContext>\n[]\n</ragContext>` แม้แต่ใน `GENERAL` และ `PRODUCT` calls!)
4. **ตัด JSON Schema ซ้ำซ้อนใน `knowledge-instruction.ts:26-33` (~450 chars):** ส่งผ่าน `responseJsonSchema` อยู่แล้ว ไม่ต้องเขียน JSON template ซ้ำ 3 รอบใน prompt
5. **ปรับ `reasoningEffort` แบบ Adaptive:** เปลี่ยน Grounded RAG จาก fix `'medium'` เป็น `'low'` บนเคสง่าย (1–2 docs, single question) — ลด thinking tokens ~500–700 tokens และลด latency ~1.5–2.5 วินาทีต่อเทิร์น! และลด Classifier `maxOutputTokens` จาก `1000` → `350` (ไม่ over-reserve credit)
6. **แก้ `estimateMaxTokenUsage` ([token-usage.utils.ts:66-89](file:///home/codeine/document/mine/chatbot-agents/src/ai-provider/utils/token-usage.utils.ts#L66-L89)):** ตอนนี้ใช้ `Buffer.byteLength` (ภาษาไทย 3 bytes/ตัวอักษร) ทำให้จอง credit ล่วงหน้าเกินจริง 2–3 เท่า

### 8.3 Lean Code — โค้ดตาย/ซ้ำซ้อนที่ลบออกได้เลย (~700+ บรรทัด)

| โค้ดที่ควรลบทิ้ง / ยุบ | ตำแหน่ง | ขนาด / เหตุผล |
|---|---|---|
| **Dead Image AI Analysis stack** | `answer.service.ts:189-249`, `image-answer.rules.ts`, `image-analysis.policy.ts` | **~139 LOC**, 0 callers (รูปทั้งหมดส่งแอดมินตรงใน `handleImageMessage`) |
| **Disabled Provider files** | `openai-ai.provider.ts`, `anthropic-ai.provider.ts` | **333 LOC**, ถูก exclude จาก `tsconfig.json` & `tsconfig.build.json` แล้ว |
| **Unregistered Client Preset** | `prasya.preset.ts`, `prasya.prompt.ts` | **89 LOC**, copy-paste ของ `ECOMMERCE`, 0 references |
| **Dead `askedText` pipeline** | `turn-meta.store.ts`, `chatbot.service.ts`, `line-delivery.service.ts`, `channel-store.adapter.ts`, `admin-userview.service.ts` | เขียน-อ่าน Redis ทุกเทิร์นแต่ไม่มีที่ไหนอ่านไปใช้ (ถ้ายังไม่ทำ Phase C ควรลบ หรือถ้าทำค่อยต่อเข้า classifier) |
| **Ghost `GENERAL_QUESTION` session & Dead Actions** | `chatbot.service.ts:91, 235-251, 353`, `chat.types.ts:23, 27, 32` | ลบ `START_AI_CHAT` session write, `CONTINUE_AI_CHAT`, `FALLBACK`, `DEFAULT` ที่ไม่เคยถูก emit + **ลบ `this.logger.warn(\`user session ${session}'\`)` ที่ spam log ทุกข้อความ!** |
| **Unused Template Methods & Constants** | `answer-template.service.ts` (9 methods + `https://my-website.com`), `ai-provider.config.ts`, `ai-setting-prompt.composer.ts:44` (`length.long`), `thai-bm25.ts:132` (`termCoverages`) | 0 production callers; ลดไฟล์รกและความสับสน |
| **Duplicate `products.probe()`** | `product-retrieval.service.ts:625` & `:217` | เรียก `probe()` ซ้ำ 2 รอบใน 1 เทิร์น — ส่งผล probe ต่อเข้าไปใช้ได้เลย |
| **72-line `WAITING_NUDGES` list** | `phatic.ts:130-202` | ยุบด้วย compositional regex/pattern สั้น ~15 บรรทัด ดูแลง่ายขึ้นมาก |

---

## 9. Multi-Business SaaS Readiness: 15 จุด Hardcode โดเมนที่ต้องถอดออก

เพื่อให้ Core Pipeline เดียวกัน Deploy ให้ **รถทัวร์, คลินิก, โรงแรม, ร้านเสื้อผ้า, โรงเรียน, อสังหาฯ** ได้โดยไม่ต้อง fork โค้ด:

| หมวด | จุดที่ Hardcode อยู่ตอนนี้ | วิธีแก้ให้เป็น SaaS-Reusable |
|---|---|---|
| **Global Prompts** | 1. [ai-chat.constants.ts:18-27](file:///home/codeine/document/mine/chatbot-agents/src/modules/ai/prompt/ai-chat.constants.ts#L18-L27) (`KNOWLEDGE_RULES` มีตัวอย่างอ่างอาบน้ำ + เดาจังหวัด + ฟอร์แมตตารางรอบรถ)<br/>2. `DEFAULT_SYSTEM_PROMPT:2` (`"ผ่าน LINE OA"`) & `low-confidence-classifier.prompt.ts:8` (`"LINE customer"`)<br/>3. `knowledge-instruction.ts:24, 51` (เครื่องชงกาแฟ/กาต้มน้ำ, สินค้า/จัดส่ง) | ล้าง `KNOWLEDGE_RULES` ให้เหลือเฉพาะกฎ grounding กลางที่เป็นสากล; ย้ายกฎฟอร์แมตรอบรถ/ชื่อจังหวัดไปไว้ใน `aiSettings.skills` ของแต่ละเจ้า; เปลี่ยน `"LINE"` เป็น `"customer chat"` |
| **Rule & Follow-up Patterns** | 4. [rule-intent.service.ts:32, 81](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/rule-intent.service.ts#L32) (`NOT_A_HUMAN_REQUEST = 'คนขับ'`, `'เปิดยูสยังไง'`)<br/>5. [follow-up-patterns.ts:10-19](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/utils/follow-up-patterns.ts#L10-L19) (`'โรงแรมนี้'`, `'สินค้านี้'`)<br/>6. [retrieval-evidence.ts:128-130](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/retrieval-evidence.ts#L128-L130) (`ห้ามซัก`/`ซักได้`)<br/>7. [answer-pattern.service.ts:25-33](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/answer-pattern.service.ts#L25-L33) (`BROAD_DIRECT_QUERIES` มีแค่ `สินค้า/ราคา`) | ย้ายคำเฉพาะโดเมนเข้า `BusinessPreset.lexicon` / `aiSettings`; ลบ `'เปิดยูสยังไง'` ออกจาก core; ขยาย `NOT_A_HUMAN_REQUEST` เป็น pattern ทั่วไป (`คนขับ|คนส่ง|คนขาย|คนสอน|คนไข้`) |
| **Product / Slot Prompts** | 8. `product-prompt.ts:33, 39, 42` (`256GB`, `มีเสื้อไรบ้าง`, `เนื้อผ้า`)<br/>9. `product-answer-prompt.ts:19, 22, 26` (`สี`, `ส่งฟรี`, `316–416 บาท`)<br/>10. `product-answer.policy.ts:974` (`"กรุณาระบุรุ่น"`)<br/>11. `product-plan-policy.ts:20-34` (คำสต็อก e-commerce)<br/>12. `thai-datetime.ts:15` (`คน|ท่าน|ที่นั่ง`) | ดึงตัวอย่าง/คำศัพท์จาก `preset.prompt` และ `lexicon.itemNoun` / `lexicon.unitWords` แทน hardcode ใน shared prompt |
| **Language, Persona & Templates** | 13. `product-retrieval.service.ts:220,429,452,629` (hardcode `'th'`)<br/>14. `DEFAULT_FALLBACK_MESSAGE`, `CLARIFY_MESSAGE`, `POLICY_UNVERIFIED_NOTE`, `ReplyTemplateService` (hardcode `'ค่ะ'` + `'https://my-website.com'`) | อ่าน `language` จาก `knowledgeScope`; ส่ง `politeParticle` เข้า template ทั้งหมด (`fallbackMessage`, `clarify`, `contactAdmin`, `partialAnswer`); ลบ URL placeholder |
| **Multi-Tenant Runtime Scope** | 15. `KNOWLEDGE_TENANT_ID`, `AI_SETTING_TENANT_ID`, `scopes.forLineDeployment()` (boot-time env = 1 company/process) | *ยังไม่จำเป็นต้องแก้ตอน deploy standalone วันนี้* — แต่เริ่มออกแบบ method signatures ให้รับ `companyId` จาก request/conversation context เพื่อสลับเป็น Multi-Tenant SaaS ได้โดยไม่รื้อ core |

---

## 10. Prioritized Execution Roadmap (ทำเป็นเฟส เล็ก-คม-ตามโค้ดทัน)

### Phase 1 — P0: ปิดบั๊ก Production & Quick Wins ความเสี่ยงต่ำ (ทำก่อนเลย, Impact สูงสุด)
1. **แก้ Noise & Truncation (`selectContexts` + Token Cap):**
   * แก้รูรั่ว hybrid noise ใน [knowledge-retrieval.service.ts:444-460](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L444-L460)
   * ปรับ `AI_MAX_OUTPUT_TOKENS=2000` และใช้ `reasoningEffort: 'low'` บน single-Q easy RAG (`<= 2` docs, `vec >= 0.78`)
   * เติม `meta.provinces` ใน `MicroKnowledge` + แก้ `filterByPlace` ให้เช็กขอบคำไทย (กัน false match `"เลย"`)
2. **เปิด Prompt Caching + ลด Overhead ฟรีๆ:**
   * แยก Static Prefix vs Dynamic Evidence ใน `composeAiAnswerPrompt` + เพิ่ม `cache_control: { type: 'ephemeral' }` ใน `OpenRouterProvider` (ลดค่า input token Claude ทันที **50–80%** + ปิด F6)
   * เปลี่ยน `OpenAI` / `GoogleGenAI` client เป็น singleton + cache `aiSetting` ใน memory + ลบ `logger.warn` บรรทัด 91 ของ `chatbot.service.ts`
3. **ปิด 5 บั๊ก State/Handoff เร่งด่วน:**
   * Snapshot `RoomState` ต่อ `turnId` (`chat:turnstate:{turnId}`) กัน billing-key drift ตอน retry
   * เช็ก `!isMuted()` & lease/lock **ก่อน** commit `requestAdmin()` / `context.clear()` (ปิด race condition บอทเด้งทับแอดมิน)
   * แก้ `ProductAnswerService` โหมด `GENERAL` ให้รับ `roomState` + `WAITING_ADMIN_GENERAL_RULES`, และให้ `policyMissing` ส่ง `handoff: true`
   * แก้ `decision-log.builder.ts` (`SMALL_TALK_REPLY` → `GENERAL` เมื่อ `PHATIC_GENERAL`) และปิด `APP` bypass global pause (แยก preview ออกต่างหาก)
   * แก้ LINE `holdForAdmin` ให้รันหลัง `pushText` สำเร็จ + เพิ่ม recovery sweep & mute-check-on-retry ให้ Facebook outbound

### Phase 2 — P1: ยกระดับสมอง Core RAG (Multi-Question 5 ข้อ + Contextual Fallback + Accuracy)
1. **Multi-Question Parallel Retrieval (รองรับ 2–5 คำถามครบ):**
   * ขยาย `MAX_SUB_QUESTIONS = 5`, `MAX_MULTI_Q_CONTEXTS = 8`, `maxOutputTokens = 2500` สำหรับ multi-Q
   * Wire up `analysis.questions` → `Promise.all` + Round-Robin Quota Pool (แก้เคส 5 ข้อ Q3 ตอบไม่ได้แต่ Q1/2/4/5 ตอบครบ!)
   * เพิ่ม `responseJsonSchema` ให้ Classifier + เช็ก `confidence >= 0.70` บน `GENERAL` + ปิดบั๊ก re-retrieval กลืน conflict/error + เปิด `disableProduct: false` บน re-retrieval
2. **Zero-Extra-Call Contextual Fallback & Named Partial Answer:**
   * ส่ง `askedAbout` / `unanswered[]` ออกไป render ในคำตอบลูกค้า (ระบุชื่อเรื่องที่ส่งต่อแอดมินชัดเจน) + แนบลง `AdminNotification.metadata`
   * เปลี่ยน fallback `contextPolicy` จาก `CLEAR` → `EXCLUDE` (ไม่ทำลายบริบทแชทเมื่อเกิด error ชั่วคราว)
3. **Pre-Gate & Recall Polish:**
   * กัน FAQ hijack บน `HANDOFF_KEYWORDS` (`วิธี`, `เบอร์`, `ช่องทาง`, `กี่โมง`)
   * เพิ่ม Gibberish & English greeting (`hi`/`hey`) pre-gate (0 LLM)
   * แก้ `thai-bm25` ให้อนุญาต 1-char alphanumeric (`S`/`M`/`L`/`A`) และแก้ `AMBIGUOUS_CONTEXT`/`PRIVATE_CONTEXT` ไม่ให้บล็อก `"กับ"`, `"หรือ"`, `"ชื่อร้าน"`, `"ที่อยู่ร้าน"`

### Phase 3 — P2: Multi-Turn Intelligence, Durable State Machine & SaaS Cleanup
1. **Selective Phase C (แบบ Lean & Clean — ไม่ merge branch C เดิมตรงๆ):**
   * เพิ่ม `turnType` (`COMPLAINT` → ตอบคำถาม + `forceHandoff`, `HANDOFF_REQUEST`, `FOLLOW_UP`) แบบ SaaS-neutral prompt
   * เพิ่ม **Tight `needsInterpretation` Gate** (เฉพาะคำอ้างอิง/หลัง `ASKED`/multi-Q — ไม่ใช้ `<= 24` graphemes แบบเหวี่ยงแห) + `CLARIFY_MAX_ASKS = 2`
   * 3-Tier Memory: ขยาย Hot `chat:context` เป็น 5 turns / 60m + เก็บ `lastTopic` ใน `TurnMeta` (24h) + Lazy DB History Fallback เฉพาะตอน `FOLLOW_UP` เจอ Redis ว่าง
2. **Durable Room State Machine (Global SaaS Standard):**
   * เพิ่ม `botMode`, `botMuteUntil`, `handoffRequestedAt`, `stateVersion` บน `lineConversation` & `channelConversations` (แก้ Zombie `waiting_admin` 24h และกัน Redis restart ล้าง mute)
   * ทำ Facebook Image Handoff parity + Sticker `handoffPending` parity + ลบ `chat:control:*` ออกจาก `UserLimitResetService`
3. **Purge 15 Hardcoded Domain Leaks + ลบ Dead Code ~700 LOC:**
   * ย้ายกฎรถทัวร์ออกจาก `KNOWLEDGE_RULES` ไป `aiSettings.skills`, ลบ dead image AI stack / disabled providers / `prasya` preset / unused template methods

### Phase 4 — P3: Scale-Up (เมื่อ KB > 200–500 แถว หรือ Multi-Replica / Multi-Tenant SaaS)
1. **ปลดล็อกเพดาน 500 แถวของ `AnswerPattern`:** ย้าย exact FAQ lookup ไปใช้ Postgres indexed query
2. **Selective Cross-Encoder Reranker:** เปิดเฉพาะเมื่อ KB > 200–500 แถวและ `scoreGap` แคบ (Top 15 → Top 4)
3. **Horizontal Scaling:** แทนที่ LINE in-memory `userProcessingTails` `Map` ด้วย distributed per-room lock + heartbeat บน `channelConversations.activeUntil` + `@socket.io/redis-adapter`
4. **Automated Eval & Monitoring Gate:** นำ Q1–Q7 (เวอร์ชันแก้บั๊กแล้ว) ขึ้น dashboard + ซ่อม unit tests เก่าให้เขียว 100% + เพิ่ม 5-question & waiting-admin regression suite ใน CI

---

*จัดทำจากการวิเคราะห์โค้ดจริงบน `understanding` (`6cbe98c`), ผล Live Test ใน [better-pipeline.md](file:///home/codeine/document/mine/chatbot-agents/better-pipeline.md), branches `feat/turn-understanding-c/d/f`, และงานวิจัยสถาปัตยกรรม Production RAG 2025–2026 โดยไม่มีการเรียก LLM จริงและไม่มีการแก้ไขซอร์สโค้ดใน repository*
