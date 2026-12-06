# Review: `pipeline-audit-and-roadmap-3.0.md` เทียบกับโค้ดจริง

> - **เอกสารที่ตรวจ:** `pipeline-audit-and-roadmap-3.0.md` (Gemini Antigravity, 3 ธ.ค. 2026) ไม่ได้อยู่ใน repo แต่อยู่ที่ `~/.gemini/antigravity/brain/f30b1d23-5d64-4b9b-b141-487780a9d75a/`
> - **โค้ดที่เทียบ:** branch `understanding`, `HEAD = 97df618` และ branch `feat/turn-understanding-c` (`383e35b`), `feat/turn-understanding-f` (`a7f71b3`)
> - **วันที่ตรวจ:** 4 ธ.ค. 2026
> - **วิธีตรวจ:** อ่านโค้ด และใช้ `git show` / `git diff` ทุกจุดที่เอกสารอ้างถึง **ไม่ได้รันเทสต์และไม่ได้ query DB** ข้อที่ต้องใช้ข้อมูลจริงมี SQL ให้ไว้ใน §5
> - เลขบรรทัดในเอกสารนี้อ้างอิง `97df618` ถ้าโค้ดเปลี่ยนแล้วให้ค้นด้วยชื่อ symbol

---

## สรุป

- ข้ออ้างเรื่องโค้ดส่วนใหญ่ **ถูกต้อง** ทั้ง commit, branch, ไฟล์ และรายการ "ยังไม่ได้ทำ" ใน §1.3 ใช้อ้างอิงได้
- มี **3 ข้อเสนอที่ถ้าทำตามตรงๆ จะพัง** (§3.1) และ **3 ข้อที่ต้องวัดผลก่อนทำ** (§3.2)
- มี **10 จุดที่ผิด ไม่แม่น หรือเกินจริง** (§2) ที่สำคัญที่สุดคือเอกสารตกคำ handoff `'ติดต่อคน'` ซึ่งกว้างกว่า `'คุยกับคน'` ที่เอกสารเตือนไว้
- ตัวเลขผลลัพธ์ในเอกสาร (เช่น ลด token 50–80%, 0% cache hit) **ไม่มีการวัดรองรับ** แต่ระบบมีข้อมูลให้วัดอยู่แล้ว (§5)

---

## 1. ข้ออ้างที่ตรวจแล้วถูกต้อง

| § ในเอกสาร | ข้ออ้าง | หลักฐานในโค้ด |
|---|---|---|
| 1.1 | commit `6cbe98c`, `27a6196`, `f197f06`, `2eaa2e2`, `0614aeb`, `36a7bd1`, `3ffa082`, `2f971b6`, `c5bfb1e` อยู่ใน `HEAD` และทำตามที่เขียน | `git merge-base --is-ancestor` ผ่านทุกตัว |
| 1.1 | `adminActiveWindowSec` ใช้ค่าเริ่มต้นจาก `AUTO_MUTE_WHEN_REPLY` (600 วินาที) | [turn-understanding.config.ts](src/modules/chatbot/state/turn-understanding.config.ts), `parseAutoMuteWhenReplySec` ใน [user-session.service.ts](src/modules/session/user-session.service.ts) |
| 1.1 | `grade` มีเฉพาะ `LineMember` ไม่มีใน `ChannelContact` | [schema.prisma:291-316](prisma/schema.prisma#L291-L316), [channel.prisma](prisma/models/channel/channel.prisma) |
| 1.2 | `'คุยกับคน'`, `'ของหาย'`, `'แจ้งของหาย'`, `'ของหายครับ'` ทำให้คำถามธุรกิจถูกส่งให้แอดมินทันที | [rule-intent.service.ts:18-24](src/modules/chatbot/intent/rule-intent.service.ts#L18-L24) rule มีความมั่นใจ 0.95 และ [route-stages.ts:101](src/modules/chatbot/intent/utils/route-stages.ts#L101) ตัดสินใจทันทีโดยไม่ค้น KB อีกทั้ง `27a6196` ลบคอมเมนต์ที่เตือนว่า "ห้ามใส่ คุยกับคน เปล่าๆ" ทิ้งไปด้วย |
| 1.3 / 4.1 | `selectContexts` ปล่อยเอกสารขยะเข้ามา | [knowledge-retrieval.service.ts:443-460](src/modules/knowledge/knowledge-retrieval.service.ts#L443-L460) เอกสารที่ vec > 0 และมี matchType `KEYWORD` หลุดผ่านทั้งสองเงื่อนไขแม้ coverage ต่ำ ส่วน `MAX_RAG_CONTEXTS = 4` ([knowledge-routing.constants.ts:4](src/shared/knowledge/knowledge-routing.constants.ts#L4)) |
| 1.3 | Grounded ใช้ `reasoningEffort: 'medium'` | [answer.service.ts:396](src/modules/chatbot/answer/answer.service.ts#L396) และเพดาน output คือ 1500 token ([ai-provider.constants.ts:6](src/ai-provider/utils/ai-provider.constants.ts#L6)) |
| 1.3 | `filterByPlace` ใช้ `text.includes(place)` | [knowledge-places.ts:45](src/shared/knowledge/knowledge-places.ts#L45) |
| 1.3 | ไม่มี `cache_control` และสร้าง `new OpenAI()` ทุก call | [openrouter-ai.provider.ts:90](src/ai-provider/providers/openrouter-ai.provider.ts#L90) |
| 1.3 | Composer ส่ง JSON แบบมีย่อหน้า, section ว่างก็ยังส่ง, ragContext อยู่ใน system instruction (F6) | [ai-setting-prompt.composer.ts:15-27](src/modules/ai/prompt/ai-setting-prompt.composer.ts#L15-L27), [:90](src/modules/ai/prompt/ai-setting-prompt.composer.ts#L90) |
| 1.3 | ไม่ได้ cache `aiSetting` | `getActiveAiSetting` ใน [answer.service.ts](src/modules/chatbot/answer/answer.service.ts) และ `loadBusinessContext` ใน [ai-intent-classifier.service.ts](src/modules/chatbot/intent/ai-intent-classifier.service.ts) ใช้ `findFirst` ทุก call ถ้าเทิร์นนั้นผ่าน classifier ด้วยจะอ่าน DB 2 ครั้ง |
| 1.3 | `logger.warn` ทุกข้อความ | [chatbot.service.ts:91](src/modules/chatbot/chatbot.service.ts#L91) พิมพ์ `user session [object Object]'` ที่ระดับ warn |
| 1.3 / 2.1 | `waitingSinceMinutes` ทำให้ retry ถูกคิดเงินซ้ำ | `roomStateOf(..., Date.now())` ใน [chatbot.service.ts:154-159](src/modules/chatbot/chatbot.service.ts#L154-L159) ค่านี้ถูกใส่เป็น JSON ใน prompt ที่ [low-confidence-classifier.prompt.ts:61](src/modules/chatbot/intent/low-confidence-classifier.prompt.ts#L61) และ [answer.service.ts:166](src/modules/chatbot/answer/answer.service.ts#L166) ส่วน billing key คือ hash ของ systemInstruction และ messages ([ai-billing.service.ts:365-395](src/modules/usage/billing/ai-billing.service.ts#L365-L395)) ถ้า retry ข้ามนาที hash จะเปลี่ยนและคิดเงินซ้ำ |
| 1.3 | race ระหว่างบอทกับแอดมินตอนเปลี่ยนเป็น `waiting_admin` | บอทเช็ก mute ตอนต้นเทิร์นเท่านั้น ([chatbot.service.ts:85](src/modules/chatbot/chatbot.service.ts#L85)) และ `requestAdmin` ไม่เช็ก mute ([line-handoff.handler.ts:35](src/modules/channels/line/handoff/line-handoff.handler.ts#L35)) ถ้าแอดมินตอบระหว่างที่ LLM กำลังทำงาน บอทจะเปลี่ยนห้องกลับเป็น `waiting_admin` |
| 1.3 | Product โหมด GENERAL ไม่ได้รับ roomState และ `policyMissing` ไม่ส่งต่อแอดมิน | [product-answer.service.ts:80-91](src/modules/products/rag/product-answer.service.ts#L80-L91), [:142-144](src/modules/products/rag/product-answer.service.ts#L142-L144), [:257](src/modules/products/rag/product-answer.service.ts#L257) แค่ต่อท้ายข้อความ `POLICY_UNVERIFIED_NOTE` โดยไม่มี `handoff` |
| 1.3 | `SMALL_TALK_REPLY` ถูกบันทึกเป็น `RULE` | [decision-log.builder.ts:155](src/modules/decision-log/utils/decision-log.builder.ts#L155) แม้คำตอบจะมาจาก LLM (`PHATIC_GENERAL`, [chatbot.service.ts:513](src/modules/chatbot/chatbot.service.ts#L513)) |
| 1.3 | FB ไม่มี loop recovery | มีแค่ LINE delivery ที่ตั้งเวลาทุก 5 วินาที ([line-delivery.service.ts:36](src/modules/channels/line/delivery/line-delivery.service.ts#L36)) ส่วน [channel-outbound.service.ts](src/modules/channels/core/channel-outbound.service.ts) อาศัยแค่การ retry ของคิว |
| 1.3 | App ข้าม global pause และ Redis ล่มแล้วบอทตอบต่อ (fail open) | [channel-store.adapter.ts:201](src/modules/channels/core/channel-store.adapter.ts#L201), [pipeline-switch.service.ts:42-48](src/modules/conversation/message/pipeline-switch.service.ts#L42-L48) ทั้งสองข้อมีคอมเมนต์ว่าตั้งใจทำ จึงต้องตัดสินใจเชิงนโยบายว่า App เป็นช่องทางลูกค้าจริงหรือไม่ |
| 1.3 / 4.1 | `questions[]` ไม่ถูกใช้งาน (เขียนลง trace เท่านั้น), สูงสุด 3 ข้อ | [intent-router.service.ts:252](src/modules/chatbot/intent/intent-router.service.ts#L252), `MAX_SUB_QUESTIONS = 3` ใน [ai-intent-classifier.service.ts:32](src/modules/chatbot/intent/ai-intent-classifier.service.ts#L32) |
| 1.3 / 4.1 | classifier ไม่ใช้ `responseJsonSchema` และ GENERAL ไม่สนค่า confidence (F5) | [ai-intent-classifier.service.ts:59-75](src/modules/chatbot/intent/ai-intent-classifier.service.ts#L59-L75), [intent-router.service.ts:255](src/modules/chatbot/intent/intent-router.service.ts#L255) |
| 4.1 | รอบค้นซ้ำใช้ `disableProduct: true` และ `evidenceStrength` ให้เอกสารแบบ keyword อย่างเดียวได้ 0 | [intent-router.service.ts:285](src/modules/chatbot/intent/intent-router.service.ts#L285), [route-stages.ts:242-257](src/modules/chatbot/intent/utils/route-stages.ts#L242-L257) |
| 4.1 | BM25 ทิ้งคำที่ยาว 1 ตัวอักษร | [thai-bm25.ts:22](src/shared/text/thai-bm25.ts#L22) (`term.length > 1`) เช่น "ไซส์ S" หรือ "รุ่น A" ทำให้ `S` และ `A` ไม่ถูกนับ |
| 4.1 | `PRIVATE_WORDS` มี `ชื่อ` และ `ที่อยู่` | [follow-up-patterns.ts:28-37](src/modules/knowledge/utils/follow-up-patterns.ts#L28-L37) มีผลเฉพาะเมื่อข้อความปัจจุบันมีคำอ้างอิงอย่าง "อันนี้" แล้วต้องเติม context จากข้อความก่อนหน้า |
| 4.1 | `DETECT_GREET` ไม่รองรับคำทักภาษาอังกฤษ | [detect-greet.ts](src/modules/chatbot/intent/utils/detect-greet.ts) |
| 1.3 | `answerImage` ไม่มีใครเรียก | [answer.service.ts:189](src/modules/chatbot/answer/answer.service.ts#L189) รูปภาพถูกส่งต่อแอดมิน (`IMAGE_HANDOFF`) แทน |
| 1.3 | cap 500 แถว และใช้ Map ในหน่วยความจำ | [answer-pattern.service.ts:16](src/modules/knowledge/answer-pattern.service.ts#L16), [answer-pattern-cache.service.ts:33](src/modules/knowledge/answer-pattern-cache.service.ts#L33), [line-events.processor.ts:59](src/modules/channels/line/worker/line-events.processor.ts#L59) |
| 5 | context เก็บ 3 เทิร์น / 30 นาที | [load-context.service.ts:14-16](src/modules/chatbot/context/load-context.service.ts#L14-L16) |
| 6.1 | prompt ไม่ห้าม Markdown และไม่มีตัวจัดข้อความก่อนส่ง | ค้นทั้ง `src/` ไม่พบ เจอกฎจัดรูปแบบเพียงชุดเดียวคือของรอบรถ ([ai-chat.constants.ts:19-27](src/modules/ai/prompt/ai-chat.constants.ts#L19-L27)) |
| 2.1 | `snapshotTurnState`, `CONTEXT_REWRITE_MODE`, `withComplaintHandoff`, `INTERPRETING_CLASSIFIER_JSON_SCHEMA` มีอยู่จริงใน branch C | `git grep 383e35b` |
| 2.1 | `needsInterpretation` ใช้เกณฑ์ `graphemeCount <= 24` | `needs-interpretation.ts:42` และ `shortFollowupMaxGraphemes: 24` ที่ `383e35b` ข้อความสั้นที่มีประวัติแชทและเจอผล RAG ที่ไม่ใช่ exact match จะถูกส่งเข้า classifier เพิ่มอีก 1 call |
| 2.1 | `inventsNumbers` ให้ผลบวกลวงกับเลขไทย | `standalone-query.ts` ที่ `383e35b` เทียบตัวเลขแบบตรงตัว เช่น `06:45` กับ `6:45` หรือ "หก" กับ "6" ถือว่าต่างกัน แต่ฝั่งที่ล้มเหลวคือแค่ทิ้งคำถามที่เขียนใหม่ ซึ่งปลอดภัย จึงเป็นปัญหาความรุนแรงต่ำ |
| 2.1 | complaint ที่ไม่มีหลักฐานถูกติด `businessFallback: true` | `intent-router.service.ts` ที่ `383e35b` ราวบรรทัด 409 และ 533 (เอกสารอ้างบรรทัด 566/659 ซึ่งคลาดไป แต่เนื้อหาถูก) |
| 2.2 | Q2 ใน branch F กรองด้วย `action = 'CONTACT_ADMIN'` | `docs/turn-understanding-monitoring.md:51` ที่ `a7f71b3` |
| 8 | service และ endpoint ที่อ้างถึงมีอยู่จริง | `AdminChatService`, `AdminAiProviderService`, `UsageKind.ADMIN_AI_QUERY`, route ของ unanswered (`PATCH :id/answer-patterns/:knowledgeId` ฯลฯ), `decisionLogs.topVectorSimilarity` / `candidates`, `aiUsageEvents.cachedInputTokens` |

---

## 2. จุดที่ผิด ไม่แม่น หรือเกินจริง

| # | § ในเอกสาร | เอกสารบอกว่า | ความจริงในโค้ด | ผลต่อแผน |
|---|---|---|---|---|
| 1 | 1.2 | คำ handoff ที่เสี่ยงคือ `คุยกับคน`, `ของหาย` | **ตกคำ `'ติดต่อคน'`** ([rule-intent.service.ts:8](src/modules/chatbot/intent/rule-intent.service.ts#L8), เพิ่มใน `f197f06`) ซึ่งกว้างกว่า: "ติดต่อคนขาย" และ "ติดต่อคนส่งของ" ถูกส่งแอดมินทันทีเช่นกัน และ regression เดิม "ขอเบอร์ติดต่อเจ้าหน้าที่" (มีคำว่า `ติดต่อเจ้าหน้าที่`) ที่ส่งแอดมินแทนการให้เบอร์ ก็ยังอยู่ | ต้องลบคำนี้ออกและเพิ่มตัวกันคำถามแนว FAQ ไปพร้อมกัน |
| 2 | 1.2 ข้อ 3 | `'ขอคุยกับcustomer service'` ไม่มีเว้นวรรค ถ้าลูกค้าพิมพ์มีเว้นวรรคจะไม่ match | บรรทัด 25 มี `'คุยกับ customer service'` (มีเว้นวรรค) ซึ่ง `.includes()` ครอบคลุม "ขอคุยกับ customer service" อยู่แล้ว | ไม่ต้องแก้ |
| 3 | 1.1 | `27a6196` "ปิดบั๊ก empty env throw" | `booleanFlag` เดิมคืนค่า fallback เมื่อ env ว่าง จะ throw เฉพาะตอนค่าไม่ใช่ true/false | ข้อมูลประวัติผิดเล็กน้อย |
| 4 | 4.1.3 | "สาย 999" ได้ BM25 = 0 | "999" ยาว 3 ตัวจึงไม่ถูกกรองทิ้ง ตัวเลขล้วนแค่ไม่ถูกนับใน coverage และ relevance ([thai-bm25.ts:143](src/shared/text/thai-bm25.ts#L143), [:204](src/shared/text/thai-bm25.ts#L204)) ส่วนคำว่า "สาย" ยังได้คะแนน | ปัญหาจริงมีแค่ตัวอักษรเดียว (S, A) |
| 5 | 6.1 ข้อ 4 | `splitText()` ตัดกลางคำไทยเป็นต้นเหตุของ layout แปลก | `splitText` ใช้เฉพาะ FB และเฉพาะข้อความยาวเกิน 2000 ตัวอักษร ([facebook.connector.ts:44](src/modules/channels/facebook/facebook.connector.ts#L44)) ส่วน LINE ไม่มีการตัดข้อความเลย | ลดความสำคัญลง ต้นเหตุจริงคือข้อ 1 (ไม่มีกฎ Markdown) และข้อ 3 (ไม่มีตัวจัดข้อความ) |
| 6 | 6.1 ข้อ 1 | prompt "ไม่ได้กำหนดจังหวะย่อหน้า" | `responseStyle: medium` มีกฎ "แบ่งย่อหน้าเมื่อเปลี่ยนประเด็น" อยู่แล้ว ([ai-setting-prompt.composer.ts:43](src/modules/ai/prompt/ai-setting-prompt.composer.ts#L43)) แต่ไม่มีกฎห้าม Markdown จริง | ถูกครึ่งเดียว |
| 7 | 1.3 | ให้ย้าย LINE `holdForAdmin` ไปไว้หลัง `pushText` | ลำดับปัจจุบัน (hold ก่อนส่ง) ตั้งใจทำ ([line-delivery.service.ts:152-154](src/modules/channels/line/delivery/line-delivery.service.ts#L152-L154)) ถ้าย้ายไปหลังจะเปิดช่องให้บอทตอบแทรก | ปัญหาจริงคือถ้าส่งไม่สำเร็จถาวร บอทจะถูก mute ค้างไว้ ควรปลด hold เมื่อสถานะเป็น `FAILED` โดยไม่ต้องสลับลำดับ |
| 8 | 2.2 Q7 | `LEFT JOIN LATERAL` ไม่มี time bound ทำให้ query ช้า | มี index `(conversationId, createdAt)` ([decision-log.prisma:105](prisma/models/decision-log/decision-log.prisma#L105)) และใช้ `limit 1` จึงไม่ช้า | ปัญหาจริงคือความถูกต้อง: ถ้าบอทถามกลับ 2 รอบติดกัน รอบแรกถูกนับว่า "ตอบได้" และคำตอบที่มาหลายวันต่อมาก็ถูกนับด้วย |
| 9 | 7.1 | สถานะ `open \| waiting_admin \| in_progress \| done` "มีอยู่แล้ว" | ไม่มี `in_progress` ([room-status.ts](src/shared/inbox/room-status.ts)) | ถ้าจะใช้ต้องเพิ่มใหม่ |
| 10 | 2 | "อ่าน diff ทุกบรรทัดของ c และ f" | branch f มี Phase D (`22343ae`: `CLARIFY_MODE`, `PendingClarify` ใน `chat:clarify:*`, `UNCLEAR → CLARIFY`, `CLARIFY_MAX_ASKS`) แต่เอกสารไม่ได้ประเมินเลย ทั้งที่ §5 แถว 4 และ roadmap ออกแบบเรื่องเดียวกันใหม่ | ต้องประเมิน Phase D ก่อนออกแบบ follow-up/clarify ใหม่ |

**ตัวเลขที่ไม่มีหลักฐานรองรับ:** "0% cache hit", "ลด input token 50–80%", "คำถามไทย 60–70% สั้นไม่เกิน 24 grapheme", "ลดค่า LLM 2–3 เท่า" เป็นการประมาณทั้งหมด ระบบมีข้อมูลให้วัดได้ทันที (§5)

**ความสำคัญที่จัดผิด:** `new OpenAI()` ทุก call มีอยู่จริง แต่เป็นแค่การสร้าง object ไม่ได้เปิด connection pool ใหม่ ผลกระทบน้อยมาก ไม่ควรจัดเป็น P0

---

## 3. ข้อเสนอที่ไม่ควรทำตามตรงๆ

### 3.1 ทำตามแล้วจะพัง

1. **เปลี่ยน `disableProduct: true → false` ตอนค้นซ้ำ (§4.1.2 และ §5 แถว 4)**
   `commerceTurns` มี 1 แถวต่อ `turnId` ถ้ารอบแรกเปิด commerce turn ไปแล้ว รอบค้นซ้ำด้วยคำถามที่ classifier เขียนใหม่จะ `find` เจอแถวเดิมแล้วคืน `turn.retrieval` ของข้อความเดิม ([product-retrieval.service.ts:153](src/modules/products/rag/product-retrieval.service.ts#L153), [:176-177](src/modules/products/rag/product-retrieval.service.ts#L176-L177)) ทำให้คำถามใหม่ไม่เคยถูกค้นสินค้าจริง
   **ถ้าจะทำ:** ต้องแยก key หรือ stage ของการค้นรอบสอง ไม่ใช่แก้แค่ flag

2. **AutoCut กฎข้อ 1 (§4.1.1)**
   ```ts
   if (topVec >= 0.75 && itemVec > 0 && topVec - itemVec > 0.10 && itemCov < 0.50 && !related) continue;
   ```
   กฎนี้จะตัดเอกสารที่ vec ≥ 0.75 ทิ้ง (เช่น อันดับแรก 0.88 อันดับสอง 0.76) ซึ่งคือกรณี "คำถามเรื่องที่สองในข้อความเดียว" ที่โค้ดตั้งใจเก็บไว้ ([knowledge-retrieval.service.ts:437-440](src/modules/knowledge/knowledge-retrieval.service.ts#L437-L440)) จึงขัดกับเป้าหมายรองรับหลายคำถามของเอกสารเอง
   **ถ้าจะทำ:** ใช้แค่กฎข้อ 2 (`!strongVector && cov < 0.45 && !related → ตัด`) หรือยกเว้นเอกสารที่เป็น `strongVector`

3. **เปลี่ยน `contextPolicy` ของ fallback จาก `CLEAR` เป็น `EXCLUDE` (§4.1.4)**
   CLAUDE.md §3 ระบุว่า fallback ต้องเป็น `SYSTEM/CLEAR` และเป็นกฎที่ห้ามทำพัง ถ้าจะเปลี่ยนต้องตัดสินใจอย่างชัดเจน แก้ CLAUDE.md และแก้เทสต์ไปพร้อมกัน

### 3.2 ต้องวัดผลก่อนทำ

1. **F5 gate (GENERAL ที่ confidence < 0.70 แล้วมีเอกสาร ให้เป็น BUSINESS)**
   เอกสารที่ได้ในเส้นทางนี้เป็นผลค้นที่ความมั่นใจต่ำอยู่แล้ว ถ้าบังคับเป็น BUSINESS ขั้น grounded มักได้ `INSUFFICIENT_CONTEXT` ตามด้วย fallback และส่งแอดมิน ทำให้ข้อความคุยเล่นกลายเป็นงานแอดมินมากขึ้น ควรดูจำนวนเทิร์นที่ GENERAL มี confidence < 0.70 ใน `decisionLogs.trace` ก่อน
2. **Burst debouncer (§5 แถว 3, Phase 2)**
   - Phase E นี้คุณเลื่อนไว้จนกว่าจะวัดจาก prod
   - ต้องเพิ่มสถานะ webhook `MERGED` ซึ่งยังไม่มี (ตอนนี้มี `RETRY/PROCESSING/COMPLETED/FAILED`) และขัดกับโมเดล lease/claim ที่ทำต่อ event
   - ช่อง App ตอบแบบ HTTP ทันทีจึงรวบข้อความไม่ได้
   - ทุกข้อความจะช้าลงประมาณ 2 วินาที
3. **แยกค้นทีละ sub-question พร้อมกัน (`Promise.all`, §4.1.2 และ §5 แถว 1)**
   แต่ละข้อย่อยเสียค่า embedding 1 ครั้ง และงบต่อผู้ใช้นับรายครั้ง (F10) ถ้า 5 ข้อย่อยจะกินงบเร็วมาก ต้องออกแบบ budget ให้นับรายเทิร์นก่อน หรือจำกัดจำนวนข้อย่อย

---

## 4. สิ่งที่เอกสารไม่ได้พูดถึง แต่เจอระหว่างตรวจ

- **CLAUDE.md บางข้อล้าสมัยแล้ว**
  - `MAX_RAG_CONTEXTS` จริงคือ 4 (CLAUDE.md §4 เขียน ≤3)
  - F14: `isUsableKnowledge` ถูกใช้ใน `eligible()` แล้ว ([knowledge-retrieval.service.ts:407](src/modules/knowledge/knowledge-retrieval.service.ts#L407))
  - F7: รูปภาพไม่ถูกส่งไป provider แล้ว (`IMAGE_HANDOFF`) และ `answerImage` ไม่มีใครเรียก
- **Complaint ใน branch C:** นอกจากกรณี complaint เปล่าที่ถูกติด `businessFallback: true` แล้ว ถ้าเป็น GENERAL+COMPLAINT ที่มีผลค้นความมั่นใจต่ำ ระบบจะใช้ผลค้นนั้นตอบ (`ANSWER_KNOWLEDGE` + `forceHandoff`) ซึ่งอาจเป็นเอกสารที่ไม่เกี่ยวข้อง
- **กฎจัดรูปแบบที่ผูกกับธุรกิจ:** `KNOWLEDGE_RULES` มีกฎจัดรูปแบบรอบรถและการเดาชื่อจังหวัดฝังอยู่ใน prompt กลาง ([ai-chat.constants.ts:19-27](src/modules/ai/prompt/ai-chat.constants.ts#L19-L27)) ใช้ไม่ได้กับธุรกิจอื่น ควรรวมไว้ในงาน `<chatFormatting>` ของ §6.2

---

## 5. SQL สำหรับวัดก่อนตัดสินใจ (read-only)

```sql
-- 5.1 เหตุผลของ fallback 14 วัน: TRUNCATED_OUTPUT มีจริงแค่ไหน (ใช้ตัดสินเรื่อง reasoningEffort / maxOutputTokens)
select "fallbackReason", count(*) as turns
from "decisionLogs"
where "createdAt" >= now() - interval '14 days'
  and "isFallback"
group by 1
order by 2 desc;

-- 5.2 Cache hit rate ต่อ model (inputTokens รวม cached แล้ว)
select provider, model, count(*) as calls,
       round(100.0 * sum("cachedInputTokens") / nullif(sum("inputTokens"), 0), 1) as cache_hit_pct
from "aiUsageEvents"
where "createdAt" >= now() - interval '14 days'
  and kind = 'LINE_AI_REPLY'
  and status = 'success'
group by 1, 2
order by calls desc;

-- 5.3 สัดส่วนข้อความสั้น (char_length นับ code point ซึ่งมากกว่าหรือเท่ากับจำนวน grapheme
--     ผลที่ได้จึงเป็นค่าต่ำสุดของสัดส่วนข้อความที่สั้นไม่เกิน 24 grapheme)
select round(100.0 * count(*) filter (where char_length("inputText") <= 24) / nullif(count(*), 0), 1) as short_pct,
       count(*) as text_turns
from "decisionLogs"
where "createdAt" >= now() - interval '14 days'
  and status = 'COMPLETED'
  and "messageType" = 'text'
  and "inputText" is not null;

-- 5.4 Handoff ที่น่าจะผิด จากคำกว้างๆ (คำขอคุยกับคนจริงจะมีคำว่าแอดมิน/เจ้าหน้าที่/พนักงาน/คนจริงปนอยู่)
select "inputText", "createdAt"
from "decisionLogs"
where "createdAt" >= now() - interval '30 days'
  and action = 'CONTACT_ADMIN'
  and "routeSource" = 'RULE'
  and "inputText" ~ '(คุยกับคน|ติดต่อคน|ของหาย)'
  and "inputText" !~ '(แอดมิน|เจ้าหน้าที่|พนักงาน|คนจริง)'
order by "createdAt" desc
limit 100;
```

---

## 6. ลำดับที่แนะนำ (ปรับจาก Phase 1 ของเอกสาร)

| ลำดับ | งาน | ขนาด | เหตุผล |
|---|---|---|---|
| 1 | แก้ `HANDOFF_KEYWORDS`: ลบ `คุยกับคน`, `ติดต่อคน`, `ของหาย*` และเพิ่มตัวกันคำถามแนว FAQ (`เบอร์`, `ช่องทาง`, `วิธี`, `กี่โมง`) | เล็ก | ผลกระทบสูงสุด ลูกค้าถูกส่งแอดมินผิดทุกวัน ใช้ SQL 5.4 ยืนยัน |
| 2 | ปิดช่องรั่วของ `selectContexts` ด้วยกฎข้อ 2 เท่านั้น และรันเทสต์ retrieval ภาษาไทย (กฎ AGENTS.md) | เล็ก | ลดเอกสารขยะโดยไม่เสียคำถามเรื่องที่สอง |
| 3 | แก้การคิดเงินซ้ำ: snapshot `roomState` ต่อ `turnId` หรือเลิกส่งค่าเป็นนาทีเข้า prompt | กลาง | ป้องกันการคิดเงินซ้ำเมื่อ retry |
| 4 | แก้ mapping ใน `decision-log.builder` (`SMALL_TALK_REPLY` + `PHATIC_GENERAL` เป็น `GENERAL`) และลบ `logger.warn` ที่ chatbot.service.ts:91 | เล็กมาก | ทำให้ข้อมูลที่ใช้วัดผลถูกต้องก่อนเริ่มงานอื่น |
| 5 | เพิ่มกฎห้าม Markdown ใน prompt และตัวจัดข้อความแบบ deterministic ก่อนส่ง | กลาง | layout ดีขึ้นโดยไม่เพิ่ม LLM call |
| 6 | ดูผล SQL 5.1 และ 5.2 ก่อนเริ่มงาน prompt caching และ `reasoningEffort` | วัดผล | ตัดสินจากข้อมูลจริงแทนตัวเลขประมาณ |
| 7 | ประเมิน Phase D (`22343ae`) ก่อนออกแบบ follow-up/clarify/3-tier memory ใหม่ | อ่านโค้ด | หลีกเลี่ยงการออกแบบงานที่มีอยู่แล้วซ้ำ |
