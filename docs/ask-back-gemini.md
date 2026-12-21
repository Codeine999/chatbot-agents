# ออกแบบระบบถามกลับ (Ask-Back & Clarify) — Gemini v4.2 (Final · SaaS Per-Company Gated)

> 13 ธ.ค. 2026 · ออกแบบบน branch `understanding` (`68d1120`) · ตรวจความเข้ากันได้กับ branch `saas` และทุกช่องทางแล้ว
> สถานะ: **พร้อมลงมือทำ (Implementation-Ready)**
> **1 additive column (`aiSettings.askBackMode` DEFAULT `'off'`) · 0 Redis key ใหม่ · 0 Extra DB Query บน hot path · 0 การแก้ `TurnMetaStore` / Channel Adapters · 0 LLM call เพิ่ม · 100% Business-Agnostic (SaaS)**

---

## 0. สรุปหลักการออกแบบ (ปิดครบทุกช่องโหว่จากการรีวิว 5 รอบ)

1. **Replay-Safe 100% ไม่เพิ่ม State ใน Redis:** นับจำนวนรอบถามกลับติดกันจากท้าย `recentMessages` (`clarifying === true`) ซึ่ง `LoadContextService.appendTurn` dedupe ตาม `eventId` ด้วย Lua script อะตอมมิกอยู่แล้ว (`load-context.service.ts:131-148`), TTL 30 นาที, รีเซ็ตเองเมื่อตอบได้ (`INCLUDE`) หรือ fallback (`CLEAR`) — **ไม่ต้องแก้ `TurnMetaStore` และไม่เพิ่ม Redis key ใหม่**
2. **ทุกช่องทางทำงานเหมือนกัน 100% (LINE / Facebook / App / Preview):** ทุกช่องทางส่งผ่าน `ChatbotService.handleTextMessage()` และบันทึก `response` (รวม `clarifying: true`, `assistantAct: 'ASKED'`, `askedText`) ผ่าน `LoadContextService.appendTurn()` + `TurnMetaStore.markAssistant()` ตัวเดียวกันทั้งหมด (ดูผลตรวจ §5)
3. **SaaS Per-Company Gating & Reuse ได้ทุกธุรกิจ (100% Business-Agnostic):**
   - โค้ด core **ไม่มีคำเฉพาะของธุรกิจใดเลย** (ไม่มีคำว่า รถ/รอบ/ต้นทาง/ปลายทาง/ไซส์/คลินิก)
   - เปิด-ปิดแยกทีละบริษัทผ่าน 3 เงื่อนไขร่วมกันใน `ask-back-mode.ts` (ดู §4):
     1. **ไม่มี env สำหรับ ask-back** โหมดตั้งใน DB อย่างเดียว (อัปเดต 15 ธ.ค. 2026: ตัด `ASK_BACK_MODE` และ `ASK_BACK_MAX_ATTEMPTS` ออกแล้ว)
     2. **`aiSettings.askBackMode`** (`'off' | 'shadow' | 'on'`, default `'off'`) ให้แต่ละบริษัทเลือกโหมดของตัวเอง
     3. **กฎต้องมีแถว `need_info` อย่างน้อย 1 แถวที่ active:** ถ้าร้านไม่มีแถว `intentKey = 'need_info'` เลย โหมดจริง (`effectiveAskBackMode`) จะถูกบังคับเป็น `'off'` อัตโนมัติ (และ Admin API ปฏิเสธการตั้ง `shadow`/`on` หากยังไม่มีแถว `need_info`)
   - ร้านใหม่เปิดใช้ได้โดยไม่ต้องแก้โค้ด: ตั้ง `AiSetting.ownerPrompt` + สร้างแถว `AnswerPattern` (`intentKey = 'need_info'`) อย่างน้อย 1 แถว + เปิด `aiSettings.askBackMode`
4. **Fail-Safe Default & Guide-Only Protection:**
   - ตัวตรวจ `guide-only` วาง **ก่อน** บล็อก `answer.service.ts:523` (ก่อนเช็ค `directlyAnswered !== true`)
   - คืน `{ text: setting.fallbackMessage, isFallback: true, askBack }` เพื่อให้ปลอดภัยเสมอ (ถ้าผู้เรียกไหนลืมเช็ค `askBack` จะตกไป fallback + handoff ตามปกติ ไม่ส่งข้อความ fallback เป็นคำตอบปกติ)
5. **ไม่ทำให้ `ANSWER` ดีๆ Parse ล้ม & `effectiveAskBackMode === 'off'` เหมือนเดิมทุกไบต์:** Zod ตรวจ `ask` เฉพาะ branch `NEED_INFO` (ไม่ใส่ `.max()` ใน Zod); เมื่อโหมดจริงเป็น `'off'` schema, prompt, `toRagContext`, และ `resolveRetrievalQuery` เหมือนโค้ดเดิมทุกไบต์
6. **Shadow Mode เป็นกลางที่สุดเท่าที่ทำได้ (พร้อมข้อควรรู้):**
   - ตัด `guideRefs` ออกจาก `citedIds` **เฉพาะโหมด `on`** — ในโหมด `shadow` ใช้ `citedIds` เต็มเหมือนเดิม แล้วกรณี `guide-only ANSWER` ให้แค่บันทึก note `shadowAsk` แล้ว **ไหลต่อไปบล็อกตรวจเดิม (ข้อ 5)** ไม่ข้ามการตรวจ `directlyAnswered`
   - ทั้ง `shadow`, `CLARIFY_LIMIT`, และ `ASK_BACK_INVALID` บันทึก `decisionTrace.answer({ mode: 'FALLBACK', fallbackReason })` แล้ว **ไหลเข้า `this.aiResponse(result, ...)` เดิม** เพื่อให้ `decisionTrace.handoff('AI_FALLBACK')` และ `handoffRequested` ถูกบันทึกครบทุกเคส
   - **ข้อควรรู้เรื่อง Shadow Mode:** เนื่องจากโหมด `shadow` ส่ง prompt แบบ 5 decision ไปให้โมเดล ถ้าโมเดลเลือก `NEED_INFO` ในเคสที่ prompt เดิม (3 decision) จะตอบได้ ลูกค้าจะได้ข้อความ fallback + handoff แทน ดังนั้น **ต้องรัน offline live-model eval (`src/scripts/eval-ask-back.ts`) ก่อน** เพื่อตรวจ over-asking rate และเทียบยอด fallback ก่อน/ระหว่างช่วง `shadow` เสมอ

---

## 1. ขั้น 0: Checklist ตรวจและแก้บน Production ก่อนเขียนโค้ด

> **หมายเหตุ:** ข้อมูล 118 แถวที่วิเคราะห์ก่อนหน้านี้มาจาก DB ในเครื่อง (`app_db`) ต้องเช็คค่าจริงบน **Production** ทุกข้อก่อนลงมือ:

1. **เช็ค `PRODUCT_RAG_ENABLED` บน Production:**
   - ในโค้ดปัจจุบัน `TRANSPORT_PRESET` ลงทะเบียนแล้วใน `src/modules/products/attributes/presets/index.ts` และฝั่ง Product มีคำถามกลับของตัวเอง (`transport.lexicon.ts`)
   - ถ้า prod เปิด `PRODUCT_RAG_ENABLED=true` คำถามที่มี `"รถ"`, `"รอบ"`, `"ตั๋ว"` จะวิ่งไป Product RAG ก่อน legacy RAG → ต้องตัดสินใจให้ชัดว่ารอบรถ BKS ใช้ **Legacy KB** หรือ **Product RAG**
2. **ตั้ง `intentKey = 'need_info'` ผ่านหน้าแอดมิน (เพื่อให้ระบบ re-embed และเรียก `cache.changed()`):**
   - เช็ค `intentKey` จริงของ `AP` `086a4f20` (`สอบถามรอบรถ ยังไม่ระบุต้นทาง-ปลายทาง`) บน prod (อาจเป็น `contact.admin`) แล้วเปลี่ยนเป็น **`intentKey = 'need_info'`**
   - **ข้อควรระวังเรื่อง `keywords` (ดู §6):** เริ่มต้นให้พึ่ง **`questionExamples` เป็นหลัก** ยังไม่ต้องใส่คำกว้างอย่าง `"รอบรถ"`, `"ออกกี่โมง"` ลง `keywords` เพื่อไม่ให้แถวคู่มือไปกินโควตา 1 ใน 4 ของคำถามที่ระบุเส้นทางครบแล้ว (วัดผลใน offline eval ก่อนค่อยปรับ!)
   - ปิด `MK` `6a464388` (`สอบถามรอบรถ`, `active = false`) เพื่อไม่ให้ซ้ำซ้อนกับ `AP` `086a4f20` (หรือถ้าเก็บไว้ต้องตั้ง `intentKey = 'need_info'` เช่นกัน)
3. **แก้ข้อมูล KB ผ่านหน้าแอดมิน:**
   - แก้ชื่อสายใน bullet ของ `MicroKnowledge` ขากลับ **33 แถว** ที่เขียนสลับทิศให้ตรงทิศทาง
   - ยุบรวม/แก้ความขัดแย้ง `AP: คืนเงิน` (45 วันทำการ) vs `AP: เงื่อนไขคืนเงิน` (30 วันทำการ) ให้เหลือตัวเลขเดียว
   - ลบ skill `"เลือกสินค้า"` (สี/ไซซ์ ของร้าน e-commerce) ออกจาก `AiSetting.skills`
   - ปรับ `AiSetting.systemPrompt` (สิทธิ์ `dev`): เปลี่ยนประโยค `"ถ้าไม่มีให้ใช้ fall back"` เป็น `"ถ้าไม่มีข้อมูลในหลักฐานและไม่สามารถถามข้อมูลเพิ่มเติมเพื่อให้ตอบได้ ให้ใช้ fallback"` เพื่อไม่ให้ข่ม `NEED_INFO` ใน `modeRules`
   - *(การตัดสินใจทางธุรกิจ)* ตรวจคู่ `AP: ช่องทางจองตั๋ว BKS E-Ticket` (`b7cbb023`) กับ `AP: ต้องการจองตั๋ว` (`07571ac7`) ที่มี keyword `"จองตั๋ว"` ซ้อนกันและเป็น `contact.admin` ก่อนแก้ไข

---

## 2. Flow การทำงานครบ 2–3 รอบ (0 Redis Key ใหม่ · 0 Extra DB Query · 0 LLM เพิ่ม)

```text
[Turn 1] ลูกค้าถามคำถามที่ขาดรายละเอียด (เช่น "รถออกกี่โมง", "มีไซส์ไหม", "ว่างวันไหน")
 │
 ├─ [Lazy Per-Turn Resolver — ไม่ยิง DB ต้นข้อความ!]
 │    • สร้าง memoized loader ต่อ turn (loadTurnAskBack) ใน ChatbotService.answerText():
│        - ถ้า aiSettings.askBackMode === 'off' → คืน { mode: 'off' } โดยไม่เช็คแถว need_info
 │        - จะโหลด aiSetting + hasIntentKey('need_info') เฉพาะเมื่อถึง 2 จุดนี้เท่านั้น:
 │            (A) ใน Retrieval เฉพาะเมื่อรอบก่อนหน้าบอทถามกลับ (lastAssistant.clarifying === true)
 │            (B) ใน ANSWER_KNOWLEDGE → generateFromKnowledge() (ซึ่งเดิมโหลด aiSetting อยู่แล้ว!)
 │        - จำผล { setting, mode } เดียวกันไว้ใช้ตลอดทั้งข้อความ (ส่งต่อเข้า generateFromKnowledge):
 │          • เมนู / ทักทาย / ยกเลิก / สมัคร / phatic / DIRECT preset = 0 extra DB query!
 │          • ข้อความ RAG ปกติ และรอบ 2 หลังถามกลับ = ยิง aiSetting.findFirst แค่ 1 ครั้งเท่าเดิม
 │            และกันกรณีแอดมินแก้ค่ากลางข้อความจน retrieval กับ grounded เห็นค่าไม่ตรงกัน!
 │
 ├─ Gates เดิม (mute / menu / greet / cancel / register / phatic)  ← ไม่โหลด aiSetting เลย!
 ├─ Retrieval เดิม (Cache → DB → BM25 + Embedding → selectContexts ≤ 4 แถว)
 │    • แถว intentKey='need_info' อยู่ใน selectedItems ตามปกติ (confidence gate ไม่เปลี่ยน)
 │    • ไม่มีทางลัด DIRECT ใน v1
 │
 ├─ ANSWER_KNOWLEDGE → generateFromKnowledge() (1 LLM call เดิม, ใช้ { setting, mode } ที่จำไว้)
 │    • เมื่อ effectiveAskBackMode !== 'off': ส่ง <ragContext> ที่ติด kind="ask_guide" ให้แถว need_info
 │      + schema 5 decision (ANSWER | NEED_INFO | CONFLICT | INSUFFICIENT_CONTEXT | NOT_BUSINESS)
 │    • ลำดับตรวจผลลัพธ์ใน answer.service.ts (สำคัญมาก — เรียงตามนี้เป๊ะ!):
 │        (1) NOT_BUSINESS (เมื่อ allowGeneralExit)  → answerGeneral() ตามเดิม
 │        (2) CONFLICT                                → Fallback + Handoff ('GROUNDED_CONFLICT')
 │        (3) NEED_INFO                               → คืน { text: fallbackMessage, isFallback: true, askBack }
 │        (4) Guide-Only ANSWER (วางก่อนบล็อกปฏิเสธที่บรรทัด 523!):
 │            parsed?.decision === 'ANSWER' && factualCitedIds.length === 0 && guideCitedIds.length > 0
 │              • โหมด 'on'     → แปลงเป็น { text: fallbackMessage, isFallback: true, askBack } (จะได้ clarifying: true!)
 │              • โหมด 'shadow' → บันทึก note({ shadowAsk: { fromGuideOnly: true, ... } }) แล้ว "ไหลต่อไปบล็อก (5) ตามเดิม"
 │                                (ไม่ตัด guideRefs ออกจาก citedIds และไม่ข้ามการตรวจ directlyAnswered!)
 │        (5) บล็อกตรวจ ANSWER เดิม (บรรทัด 523):
 │              • effectiveCitedIds = (โหมด 'on') ? factualCitedIds : citedIds (โหมด 'shadow'/'off' ใช้ citedIds เต็ม!)
 │              • ตรวจ directlyAnswered === true && effectiveCitedIds.length > 0
 │              • ผ่าน → ตอบปกติ (evidenceIds ใช้ effectiveCitedIds)
 │              • ไม่ผ่าน → Fallback เดิมตามเหตุผลเดิม
 │
 ├─ ChatbotService (case 'ANSWER_KNOWLEDGE') เช็ค if (result.askBack) ก่อนเข้า aiResponse():
 │    1) นับ consecutiveClarifies จากท้าย recentMessages + รัน AskBackValidator:
 │       • ถ้า effectiveAskBackMode === 'shadow':
 │           → บันทึก decisionTrace.answer({ mode: 'FALLBACK', fallbackReason: INSUFFICIENT_CONTEXT })
 │             + decisionTrace.note('answer', { shadowAsk: { question, missing, options, valid, consecutiveClarifies } })
 │           → ไหลต่อไปเข้า this.aiResponse(result, ...) เดิม! (เพราะ result.isFallback === true →
 │             เรียก decisionTrace.handoff('AI_FALLBACK') + fallbackResponse() ครบทุกช่องเหมือน baseline!)
 │       • ถ้า effectiveAskBackMode === 'on':
 │           ├─ consecutiveClarifies >= DEFAULT_ASK_BACK_MAX_ATTEMPTS (2, ค่าคงที่ในโค้ด):
 │           │    → decisionTrace.answer({ mode: 'FALLBACK', fallbackReason: 'CLARIFY_LIMIT' })
 │           │    → ไหลต่อไปเข้า this.aiResponse(result, ...) เดิม (บันทึก handoffRequested ครบ!)
 │           ├─ Validate ไม่ผ่าน และไม่มีแถว need_info ที่ปลอดภัยใน sourceItems:
 │           │    → decisionTrace.answer({ mode: 'FALLBACK', fallbackReason: 'ASK_BACK_INVALID' })
 │           │    → ไหลต่อไปเข้า this.aiResponse(result, ...) เดิม (บันทึก handoffRequested ครบ!)
 │           └─ Validate ผ่าน (หรือกู้ด้วยแถว need_info ผ่าน):
 │                → decisionTrace.answer({ mode: 'CLARIFY', evidenceIds }) → answerType = 'CLARIFY'
 │                → คืน ChatResponse: text, source='KNOWLEDGE', contextPolicy='INCLUDE',
 │                  assistantAct='ASKED', askedText=question, clarifying=true (ไม่เรียก requestAdmin!)
 │
 └─ Post-Delivery Finalization (ใช้ของเดิมทั้งหมด ทุกช่องทางเหมือนกัน!):
      • appendTurn เก็บ { role: 'assistant', text, clarifying: true } dedupe ตาม eventId (TTL 30 นาที)
      • turnMeta.markAssistant(..., 'ASKED', askedText) (HSET idempotent เหมือนเดิม)

--------------------------------------------------------------------------------

[Turn 2 / Turn 3] ลูกค้าตอบข้อมูลที่ขาด (เช่น "จากกรุงเทพ" → "รอบ 06:45", หรือ "รุ่น A" → "ไซส์ M")
 │
 ├─ Retrieval → resolveRetrievalQuery(input, recentMessages)
 │    • เห็น lastAssistant.clarifying === true และ input ไม่มี STANDALONE_QUESTION_MARKER
 │    • ย้อนเก็บทุกข้อความลูกค้าก่อนลำดับ clarifying: true ที่ติดกัน (รองรับ 2 รอบติดโดยคำถามแรกไม่หาย!)
 │    • ถ้าลูกค้าพิมพ์คำถามใหม่ที่มีคำแสดงคำถาม (เช่น "ขึ้นรถสายไหน", "คืนเงินกี่วัน") → ไม่รวม ค้นใหม่ตรงๆ
 │
 └─ Retrieval + Grounded → คืน ANSWER → appendTurn (clarifying=false) → ลำดับถามกลับขาดและรีเซ็ตเอง!
```

---

## 3. รายละเอียดเชิงเทคนิค (ครบทุกจุดที่แก้)

### 3.1 Schema (`grounded-response.schema.ts`) & `effectiveAskBackMode === 'off'`
- **เมื่อ `effectiveAskBackMode === 'off'` (ไม่ว่าจะเพราะ `aiSettings.askBackMode` เป็น `off` หรือร้านยังไม่มีแถว `need_info`):** ใช้ `GROUNDED_JSON_SCHEMA` เดิม (3 decision), `buildKnowledgeSystemInstruction` เดิมทุกไบต์, `toRagContext` เดิมทุกไบต์, `resolveRetrievalQuery` เดิมทุกไบต์
- **เมื่อ `effectiveAskBackMode === 'shadow' | 'on'`:** ใช้ `ASK_BACK_GROUNDED_JSON_SCHEMA` (5 decision + `ask` ใน `required`) และ Zod schema แบบ fail-safe:
  - Branch `ANSWER | INSUFFICIENT_CONTEXT | CONFLICT | NOT_BUSINESS`: `ask: z.unknown().optional()` (ไม่ล้มถ้าโมเดลใส่ค่าติดมาใน `ask`)
  - Branch `NEED_INFO`: `ask: z.object({ question: z.string().trim().min(1), missing: z.array(z.string()).default([]), options: z.array(z.string()).default([]) })` (ไม่มี `.max()` ใน Zod — ตรวจและกู้คืนใน `AskBackValidator`)

### 3.2 Prompt 5 ลำดับ (`knowledge-instruction.ts`) — Business-Agnostic 100%
ใช้ถ้อยคำกลางที่ใช้ได้กับทุกธุรกิจ (อิงตัวตนร้านจาก `<ownerPrompt>` และแนวทางถามกลับของร้านจากแถว `kind="ask_guide"`):
1. **`ANSWER`:** หลักฐานใน `<ragContext>` (ที่ไม่ใช่ `kind="ask_guide"`) ตอบสิ่งที่ลูกค้าถามได้ตรงประเด็นและชัดเจน ห้ามนำแถว `kind="ask_guide"` มาตอบเป็นข้อเท็จจริง
2. **`NEED_INFO`:** ใช้เมื่อครบทั้ง 2 ข้อ: (ก) คำถามขาดรายละเอียดที่ลูกค้าบอกได้เอง หรือกว้างจนหลักฐานหลายแถวให้คำตอบต่างกัน (ข) เมื่อได้รายละเอียดนั้น หลักฐานในระบบหรือบริการตาม `<ownerPrompt>` มีข้อมูลตอบได้จริง
   - ถามเพียง 1 คำถาม สั้น สุภาพ เป็นธรรมชาติ (1–2 ประโยค)
   - ถ้ามีแถว `kind="ask_guide"` ที่ตรงเรื่อง ให้ใช้แนวทางการถามจากแถวนั้นโดยปรับให้เข้ากับสิ่งที่ลูกค้าบอกมาแล้ว
   - ห้ามถามซ้ำสิ่งที่ลูกค้าบอกแล้วในประวัติแชท
   - `ask.options` (≤ 4 ข้อ) คัดจากชื่อ/ตัวเลือกที่มีจริงใน `<ragContext>` เท่านั้น ถ้าไม่มีให้เป็น `[]`
   - ห้ามแต่งข้อเท็จจริง ราคา เวลา หรือเงื่อนไขที่ไม่มีใน `<ragContext>` และห้ามพูดถึงแอดมิน/เจ้าหน้าที่
3. **`CONFLICT`:** หลักฐานสองแถวขึ้นไปให้ค่าขัดแย้งกันเองในเรื่องเดียวกันซึ่งคำตอบจากลูกค้าแก้ไม่ได้ → ห้ามถามลูกค้า ให้ส่งต่อเจ้าหน้าที่
4. **`INSUFFICIENT_CONTEXT`:** ไม่มีข้อมูลเรื่องนี้ใน `<ragContext>` และต่อให้ลูกค้าให้ข้อมูลเพิ่มก็ยังตอบไม่ได้ → ห้ามใช้ `NEED_INFO`
5. **`NOT_BUSINESS`** (เมื่อ `allowGeneralExit = true`): ทักทาย/คุยเล่น/ความรู้ทั่วไปที่ไม่เกี่ยวกับร้าน

### 3.3 `AskBackValidator` (`src/modules/chatbot/ask-back/ask-back.validator.ts`)
Pure stateless module (0 I/O, 0 Redis):
1. **Loop Guard (`countConsecutiveClarifies(recentMessages)`):** นับข้อความ `assistant` ที่มี `clarifying === true` ติดกันจากท้าย `recentMessages` (ข้าม `user`, หยุดทันทีเมื่อเจอ `assistant` ที่ไม่ใช่ `clarifying`) — ถ้า `>= DEFAULT_ASK_BACK_MAX_ATTEMPTS` (ค่าเริ่ม `2`) → handoff (`CLARIFY_LIMIT`)
2. **ความยาวและคำต้องห้าม (1 นโยบายเดียว):**
   - `question`: ต้องไม่ว่าง, ยาว `≤ 200` ตัวอักษร (ไม่ตัดกลางคำ — เกินให้ปฏิเสธ), และ `!promisesStaff(question)` (`clarify-prompt.ts:34`)
   - `missing`: sanitize `.map(s => s.trim().slice(0, 40)).filter(Boolean).slice(0, 3)`
   - `options`: กรองเฉพาะข้อที่อยู่ใน `title / content / answer / meta` ของ `sourceItems` และยาว `≤ 60` ตัวอักษร, ไม่เกิน 4 ข้อ
3. **Grounded Number Guard (เทียบกับหลักฐาน + ข้อความลูกค้าทั้งในปัจจุบันและประวัติแชท!):**
   - `allowedCorpus` = ทุกข้อความใน `sourceItems` (`title`, `content`, `answer`, `meta`) + **`message` ปัจจุบันของลูกค้า** + **ข้อความ `role === 'user'` ทั้งหมดใน `recentMessages`** (ดังนั้นถ้าลูกค้าเคยพิมพ์ `"06:45"` หรือ `"ไซส์ 42"` ไว้ 2 รอบก่อน บอทอ้างกลับในคำถามได้ไม่โดนปฏิเสธ!)
   - Normalize ทั้งสองฝั่ง: แปลงเลขไทย `๐–๙` → `0–9` และ normalize รูปแบบเวลา `(\d{1,2})[:.](\d{2})\s*น\.?` → เก็บทั้ง `HH:MM` และ `H:MM`
   - ตัวเลขทุกตัวใน `question` ต้องปรากฏใน `allowedCorpus` *(หมายเหตุ: คุ้มครองเฉพาะ `NEED_INFO` ไม่แทนที่ F4 สำหรับ `ANSWER`)*
4. **Recovery เมื่อ Validator ไม่ผ่าน (ยังไม่เกิน `CLARIFY_LIMIT`):**
   - ลองใช้ `answer.trim()` จากแถว `need_info` ที่ติดมาใน `sourceItems` (ตรวจ `≤ 200` และ `!promisesStaff`)
   - ถ้าไม่มี → บันทึก `decisionTrace.answer({ mode: 'FALLBACK', fallbackReason: 'ASK_BACK_INVALID' })` แล้วไหลเข้า `this.aiResponse(result, ...)` เดิม (เพื่อให้ `decisionTrace.handoff('AI_FALLBACK')` ทำงานครบ)

### 3.4 Question Markers & Multi-Turn `resolveRetrievalQuery`
1. **แยกชุดคำแสดงคำถามไว้เฉพาะฝั่ง Retrieval (`src/modules/knowledge/utils/follow-up-patterns.ts`):**
   - นิยาม `STANDALONE_QUESTION_MARKER` แยกเป็นของตัวเอง (อยู่คู่กับ `FOLLOW_UP`, `AMBIGUOUS_CONTEXT`, `PRIVATE_CONTEXT`, `SOCIAL_MESSAGE`) — **ไม่แชร์กับ `claimQuestionMarkers` ของ Product RAG (`transport.lexicon.ts` / `education.lexicon.ts`)** เพราะฝั่ง product ใช้เป็นตัวกันราคา/สต็อกแบบ `matchMode: 'WORD'` (`lexicon-match.ts:84`) หากแชร์กันการปรับคำสำหรับ ask-back จะไปกระทบ guard ของ product โดยไม่รู้ตัว
   - ชุดคำใน `STANDALONE_QUESTION_MARKER`: `/กี่|ไหม|หรือไม่|หรือเปล่า|รึเปล่า|เปล่า|มั้ย|อะไร|ไหน|เท่าไร|เท่าไหร่|ทำไม|ใคร|ยังไง|อย่างไร|ไง|ป่ะ|เมื่อไหร่|เมื่อไร|\?/u`
2. **กฎรวมคำถามใน `retrieval-query-planner.service.ts`:**
   - เมื่อ `lastAssistant?.role === 'assistant' && (lastAssistant.clarifying === true || lastAssistant.text === CLARIFY_MESSAGE)`:
     - กรณีเดิม (`FOLLOW_UP.test(lastUser.text)`): คงพฤติกรรมเดิม 100% (`${input}\n${lastUser.text}`)
     - กรณี Ask-Back (`askBackEnabled = true`): เมื่อ `!STANDALONE_QUESTION_MARKER.test(input) && !FOLLOW_UP.test(input) && !SOCIAL_MESSAGE.test(input) && safeContext(input)`:
       - ย้อนเก็บข้อความ `user` ที่อยู่หน้า `assistant` ที่มี `clarifying === true` ติดกันทุกคู่ (หยุดเมื่อเจอ `assistant` ที่ไม่ใช่ `clarifying` หรือข้อความ `!safeContext`)
       - รวมเป็น `[input, ...collectedUserTurns].join('\n')` → เช่น 2 รอบติด: `"รอบ 06:45\nจากกรุงเทพ\nรถถึงประจวบกี่โมง"` (ไม่ทำคำถามแรกหาย!)
     - ถ้าติด `STANDALONE_QUESTION_MARKER` (เช่น `"ขึ้นรถสายไหน"`, `"คืนเงินกี่วัน"`) → **ไม่รวม** ค้นด้วยข้อความใหม่ตรงๆ

---

## 4. ความพร้อมสำหรับ SaaS (Per-Company Mode & `need_info` Prerequisite)

### 4.1 ตรรกะควบคุมระดับระบบ + ระดับบริษัท (`src/modules/chatbot/ask-back/ask-back-mode.ts`)

ไม่มี env สำหรับ ask-back ควบคุม **2 ชั้น** (ไม่มีสวิตช์ปิดทั้งระบบ ถ้าต้องปิดต้องตั้ง `off` ทีละร้าน):
1. **DB `aiSettings.askBackMode` = โหมดของแต่ละบริษัท:** คอลัมน์ใหม่บน `AiSetting` (`askBackMode String @default("off") @db.VarChar(16)` — 1 additive migration, ไม่ชนคอลัมน์ `companyId` บน branch `saas`, แถวเดิมใน prod และโหมด `IS_SAAS=false` เป็น `'off'` อัตโนมัติ)
   - **สิทธิ์การแก้ไข:** เฉพาะ role **`dev` หรือ `owner`** เท่านั้นที่แก้ `askBackMode` ได้ (regular `admin` จะถูกปฏิเสธด้วย `ForbiddenException`)
   - **กันการปิดเองเงียบๆ:** ใน `AdminAiSettingService.create()` และ `update()` หากไม่ได้ส่ง `askBackMode` มา ระบบจะ **สืบทอด `askBackMode` ของแถว active ล่าสุด** อัตโนมัติ (ไม่รีเซ็ตกลับเป็น `'off'` เมื่อสร้างแถวใหม่หรือแก้แถวเก่า)
2. **Prerequisite กฎต้องมีแถว `need_info`:** ร้านต้องมีแถวที่ `active = true` และ `intentKey = 'need_info'` อย่างน้อย 1 แถว (ตรวจทั้ง **`AnswerPattern` และ `MicroKnowledge`**)
   - **ระดับ Admin API (`admin-ai-setting.service.ts`):** ถ้าแอดมินสั่งเปลี่ยน `askBackMode` เป็น `'shadow'` หรือ `'on'` ขณะที่บริษัทนั้นมีแถว `need_info` เป็น 0 แถว (ในทั้งสองตาราง) → ปฏิเสธด้วย `BadRequestException` พร้อมข้อความแจ้งให้สร้างแถว `need_info` ก่อน
   - **ระดับ Runtime (`AnswerPatternCacheService.hasIntentKey(intentKey)` — กันโหมดสลับเป็น `off` เองจาก TTL 240s / Cold Cache / Cap 500 แถว!):**
     - **ห้ามใช้ `snapshot()` ตรงๆ** (เพราะ `snapshot()` คืน `null` เมื่อครบ TTL 240 วินาทีบน `understanding` หรือเมื่อ cold cache / หลัง `changed()` บน `saas` → จะทำให้โหมดสลับเป็น `off` แบบสุ่มกลางบทสนทนา!)
     - **`hasIntentKey(intentKey)` (async):**
       1. บน `understanding`: ถ้ายังไม่เคยโหลด (`loadedAt === 0`) ให้ `await this.refresh()` ก่อน; ถ้าเคยโหลดแล้วให้อ่าน `this.entries` + `this.micro` **ล่าสุดโดยไม่สน TTL** (ถ้าครบ TTL ให้กระตุ้น `void this.refresh()` เบื้องหลัง ไม่คืน `null`)
       2. บน `saas`: `await this.getOrLoadCompany(companyId)` เสมอเพื่อไม่ให้ได้ `null` หลัง restart หรือหลัง `changed()`
       3. ตรวจทั้ง `patterns` และ `micro` — ถ้าเจอคืน `true` ทันที (0 DB query)
       4. **กันเคสร้านมีข้อมูลเกิน 500 แถว (`MAX_CACHED_PATTERNS = 500`):** ถ้าไม่เจอใน cache และทั้งสองตาราง `< 500` แถว → คืน `false` ทันที (0 DB query); แต่ถ้าตารางใดชนเพดาน `>= 500` แถว (แถว `need_info` ที่ priority ต่ำอาจหลุด cache) → ยิง `findFirst({ where: { active: true, intentKey, ...scope }, select: { id: true } })` เฉพาะตารางที่ชน 500 แถว แล้ว **memoize ผลลัพธ์ผูกกับรอบ refresh นั้น** (ล้างเมื่อ `doRefresh()` / `changed()`)
   - **Lazy Per-Turn Loading (0 Extra DB Query):** โหลด `AiRuntimeSetting` (จาก `answer.service.ts:330` `getActiveAiSetting()` ที่เพิ่ม `askBackMode: true` ใน `select`) + `hasIntentKey` แบบ lazy เฉพาะเส้นทางที่ต้องใช้ (Retrieval รอบหลัง `clarifying: true` หรือ `ANSWER_KNOWLEDGE`) แล้วส่งต่อ `{ setting, mode }` ก้อนเดิมให้ `generateFromKnowledge()` — เมนู/ทักทาย/สติกเกอร์/phatic/DIRECT ไม่ยิง DB เพิ่ม และ RAG ไม่ยิง `aiSetting` ซ้ำ!

```ts
// src/modules/chatbot/ask-back/ask-back-mode.ts
export function resolveAskBackMode(params: {
  companyMode?: AskBackMode | null;
  hasNeedInfoGuide: boolean;
}): AskBackMode {
  if (!params.hasNeedInfoGuide) return 'off';
  return params.companyMode ?? 'off';
}
```

| `aiSettings.askBackMode` (ร้าน) | มีแถว `need_info` active? | โหมดที่ทำงานจริง (`effectiveAskBackMode`) |
|---|---|---|
| `off` | ใดๆ | **`off`** (ไม่เช็คแถว `need_info`) |
| `shadow` หรือ `on` | **ไม่มี (0 แถว)** | **`off`** (กันร้านที่ยังไม่ตั้งแนวถามกลับ) |
| `shadow` | มี ≥ 1 | **`shadow`** |
| `on` | มี ≥ 1 | **`on`** |

### 4.2 ตารางความพร้อม SaaS ทุกองค์ประกอบ

| องค์ประกอบ | รองรับ SaaS ยังไง (`IS_SAAS=true` และ `false`) | ต้อง Custom โค้ดต่อธุรกิจไหม? |
|---|---|---|
| **การเปิด-ปิดต่อร้าน** | `aiSettings.askBackMode` (default `'off'`) + บังคับมีแถว `need_info` ≥ 1 (`ask-back-mode.ts`) | **ไม่ต้อง** (แต่ละบริษัทเปิด `shadow` → `on` แยกกันได้เอง) |
| **ขอบเขตธุรกิจ** | อ่านจาก `AiSetting.ownerPrompt` ของบริษัทนั้น (`companyId` / `tenantId`) | **ไม่ต้อง** (แก้ผ่านหน้า Admin ของแต่ละบริษัท) |
| **แนวทางถามกลับ** | แถว `AnswerPattern` ของบริษัทนั้นที่ตั้ง `intentKey = 'need_info'` | **ไม่ต้อง** (แต่ละบริษัทเพิ่ม/แก้แถว `need_info` เองใน DB เช่น ขนส่ง: ต้นทาง-ปลายทาง, E-com: รุ่น-ไซส์, คลินิก: สาขา-วันนัด) |
| **Prompt & Validator** | ใช้คำกลางทั้งหมด ไม่มี keyword ของธุรกิจใดใน core; `STANDALONE_QUESTION_MARKER` ใน `follow-up-patterns.ts` เป็นคำถามภาษาไทยทั่วไป | **ไม่ต้อง** |
| **Redis Context & TurnMeta** | ไม่เพิ่ม Redis key ใหม่ — ใช้ `LoadContextService` (บน branch `saas` ห่อด้วย `CompanyRedisService` แยก prefix ตาม `companyId` อัตโนมัติ และคง key เดิมเมื่อ `IS_SAAS=false`) | **ไม่ต้อง** |
| **DecisionLog & Summary** | `decisionLogs` ผูก `companyId` อยู่แล้ว; `counts.clarify` แยกตามบริษัทอัตโนมัติ | **ไม่ต้อง** |

---

## 5. ผลตรวจทุกช่องทาง & Redis (รับรองว่าไม่ขัดกันและไม่กระทบ LINE)

ตรวจสอบโค้ดจริงของทุกช่องทางบน `understanding` แล้ว ยืนยันว่าได้ผลลัพธ์ **เหมือนกัน 100% ทุกช่องทาง** โดยไม่ต้องแก้ adapter ของช่องทางใดเลย:

| ช่องทาง | การส่งผ่าน `response` (`clarifying`, `assistantAct`, `askedText`) | Post-Delivery (`appendTurn` + `markAssistant`) | กระทบของเดิม / Redis ไหม? |
|---|---|---|---|
| **LINE** | `line-channel.adapter.ts:244-250` เก็บ `response` ทั้งก้อนใน `lineDelivery.context` | `line-delivery.service.ts:287-301` เรียก `context.appendTurn(turn)` + `turnMeta.markAssistant(...)` | **ไม่กระทบ 0%** (ไม่มี Redis key ใหม่, replay idempotent ตาม `eventId`) |
| **Facebook Messenger** | `channel-store.adapter.ts:155-158, 173` เก็บ `response` ทั้งก้อนใน `channelMessage.turnContext` | `channel-store.adapter.ts:251-266` เรียก `context.appendTurn(...)` + `turnMeta.markAssistant(...)` | **ไม่กระทบ 0%** |
| **App / Web Widget** | ใช้ `channel-store.adapter.ts` ตัวเดียวกับ Facebook | ใช้ `channel-store.adapter.ts:251-266` ตัวเดียวกัน | **ไม่กระทบ 0%** |
| **Admin Preview** | `admin-userview.service.ts:168-195` ส่ง `response` เข้า `context.appendTurn` + `turnMeta.markAssistant` โดยตรง | ทำงานครบทั้ง `clarifying: true` และ `ASKED` | **ไม่กระทบ 0%** (ทดสอบ Ask-Back หลายรอบในหน้า Preview ได้เลย!) |

---

## 6. Clean Code: ส่วนที่ตัด/ยุบให้สะอาด (โดยคงพฤติกรรมเดิม 100%)

เพื่อไม่ให้โค้ดบวมหรือมี logic ซ้ำซ้อนขัดกัน:
1. **ไม่แตะ lexicon ของ Product RAG (`transport.lexicon.ts`, `education.lexicon.ts`):** แยก `STANDALONE_QUESTION_MARKER` ไว้ใน `follow-up-patterns.ts` โดยตรง เพื่อกันไม่ให้การปรับคำถามของ ask-back ไปกระทบตัวกันราคา/สต็อก (`claimQuestionMarkers`) ของฝั่ง Product
2. **ลบ comment เฉพาะธุรกิจขนส่งที่ตายแล้ว** ใน `src/modules/knowledge/utils/follow-up-patterns.ts:16-19` (`// Transport Business // 'รอบรถ' // 'ตาราง' // 'เวลารถ'`) ออกจาก core
3. **ไม่สร้าง Service / Action / Redis Store ซ้อนทับ:**
   - ไม่สร้าง `AskBackStateService` / คีย์ `chat:askback:*` (ใช้ `LoadContextService` เดิม)
   - ไม่สร้าง Action `INFO_MISSING` ซ้อนกับ `CLARIFY`
   - ไม่เพิ่มตัวนับใน `TurnMetaStore`
   - ใช้แค่ไฟล์ pure function 2 ไฟล์ (`ask-back-mode.ts` + `ask-back.validator.ts`) + helper `collectClarifyChain()` ใน `retrieval-query-planner.service.ts`

---

## 7. รายการไฟล์ที่ต้องแก้ (สรุปครบทุกไฟล์)

| สถานะ | ไฟล์ | สิ่งที่ทำ |
|---|---|---|
| แก้ | `src/modules/knowledge/utils/follow-up-patterns.ts` | เพิ่ม `STANDALONE_QUESTION_MARKER` แยกเฉพาะฝั่ง retrieval + ลบ dead comment เฉพาะธุรกิจขนส่ง (บรรทัด 16–19) |
| แก้ | `src/shared/knowledge/knowledge-routing.constants.ts` | เพิ่ม `NEED_INFO_INTENT_KEY = 'need_info'` |
| แก้ | `src/shared/contracts/chat.types.ts` | เพิ่ม `AiAnswerResult.askBack?`, `fallbackReason`: `'GROUNDED_CONFLICT' \| 'CLARIFY_LIMIT' \| 'ASK_BACK_INVALID'` |
| แก้ | `src/modules/ai/prompt/ai-setting-prompt.composer.ts` | ใน `toRagContext()`: ติด `kind: 'ask_guide'` ให้แถว `need_info` เฉพาะเมื่อ `askBackEnabled = true` |
| แก้ | `src/modules/chatbot/answer/grounded/grounded-response.schema.ts` | เพิ่ม `ASK_BACK_GROUNDED_JSON_SCHEMA` + `askBackGroundedResponseSchema` (ตรวจ `ask` เฉพาะ `NEED_INFO`, ไม่มี `.max()`); คงของเดิมทุกไบต์เมื่อ `off` |
| แก้ | `src/modules/chatbot/answer/grounded/knowledge-instruction.ts` | เพิ่มกฎ 5 ลำดับเมื่อ `askBackEnabled = true`; คงของเดิมทุกไบต์เมื่อ `off` |
| ใหม่ | `src/modules/chatbot/ask-back/ask-back-mode.ts` | `AskBackMode`, `askBackModeSchema`, `parseAskBackMode`, `resolveAskBackMode` (`aiSettings.askBackMode` + `hasNeedInfoGuide`) |
| ใหม่ | `src/modules/chatbot/ask-back/ask-back.validator.ts` | `countConsecutiveClarifies`, Loop Guard, `promisesStaff`, Grounded Number Guard (รวม `recentMessages` ของลูกค้า + normalize เวลา/เลขไทย), Options Guard, `need_info` recovery |
| แก้ | `prisma/schema.prisma` (+ 1 additive migration) | เพิ่ม `askBackMode String @default("off") @db.VarChar(16)` บน `model AiSetting` (`aiSettings`) |
| แก้ | `src/modules/ai/prompt/ai-runtime.types.ts` + `src/modules/admin/ai-setting/admin-ai-setting.service.ts` (+ DTO ใน `src/modules/admin/ai-setting/dto/`) | เพิ่ม `askBackMode: AskBackMode` ใน `AiRuntimeSetting` และรองรับใน Admin CRUD พร้อมตรวจว่าต้องมีแถว `need_info` active ≥ 1 แถว (ใน `answerPattern` หรือ `microKnowledge`) ก่อนอนุญาตให้ตั้ง `'shadow'` หรือ `'on'` |
| แก้ | `src/modules/chatbot/answer/answer.service.ts` | เพิ่ม `askBackMode: true` ใน `select` ของ `getActiveAiSetting()` (บรรทัด 330–345), เพิ่ม method `resolveTurnAskBack()` (lazy loader คืน `{ setting, mode }`), รับ preloaded `setting` + `askBackMode` ใน `answerKnowledge()` ไม่ยิง DB ซ้ำ; จัดการ `CONFLICT`, `NEED_INFO` (`isFallback: true` + `askBack`), วางตัวตรวจ `guide-only ANSWER` **ก่อน** บรรทัด 523 และตัด `guideRefs` เฉพาะโหมด `on` (โหมด `shadow` คง `citedIds` เต็ม + note `shadowAsk` แล้วไหลต่อไปบล็อก 523 ตามเดิม) |
| แก้ | `src/modules/knowledge/answer-pattern-cache.service.ts` | เพิ่ม async `hasIntentKey(intentKey)` ตรวจทั้ง `patterns` และ `micro` โดยไม่สน TTL บน `understanding` (await `refresh()` ถ้ายังไม่เคยโหลด) / await `getOrLoadCompany(companyId)` บน `saas` + fallback DB `findFirst` แบบ memoize ต่อรอบ refresh เฉพาะเมื่อตารางชนเพดาน 500 แถว |
| แก้ | `src/modules/chatbot/chatbot.service.ts` + `src/modules/chatbot/intent/intent-router.service.ts` | สร้าง lazy per-turn memoized loader `loadTurnAskBack()` (ไม่เรียกในเมนู/ทักทาย/สติกเกอร์/phatic/DIRECT; เรียกเฉพาะ retrieval หลัง `clarifying: true` หรือ `ANSWER_KNOWLEDGE`) แล้วส่ง `{ setting, mode }` ก้อนเดียวกันให้ทุกขั้นใน turn เดียวกัน |
| แก้ | `src/modules/knowledge/retrieval-query-planner.service.ts` + `knowledge-retrieval.service.ts` | รับ lazy callback/flag `isAskBackEnabled()` (เรียกเฉพาะตอน `lastAssistant.clarifying === true`) + ใช้ `STANDALONE_QUESTION_MARKER` + ย้อนเก็บห่วงโซ่ clarifying หลายรอบ |
| แก้ | `src/modules/decision-log/utils/decision-log.builder.ts` | เพิ่ม `if (answer?.mode === 'CLARIFY') return 'CLARIFY';` ใต้ `case 'ANSWER_KNOWLEDGE'` (บรรทัด 136) |
| แก้ | `src/modules/decision-log/decision-log-query.service.ts` | เพิ่ม `clarify: 'CLARIFY'` ใน `COUNTED_ANSWER_TYPES` (บรรทัด 73) |
| Config | ไม่มี env; โหมดอยู่ที่ `aiSettings.askBackMode` (default `off`), จำนวนรอบสูงสุดเป็นค่าคงที่ `DEFAULT_ASK_BACK_MAX_ATTEMPTS = 2` | — |

---

## 8. สิ่งที่ต้องเฝ้าดูตอน Eval & Rollout

1. **`keywords` ของแถว `need_info`:** หากใส่คำกว้างอย่าง `"ออกกี่โมง"`, `"รอบรถ"` ลง `keywords` แถวคู่มืออาจเข้าไปกิน 1 ใน 4 ช่องของ `ragContext` แม้ลูกค้าจะถามครบเส้นทางแล้ว → ใน Offline Eval ต้องทดสอบ **คำถามที่ระบุเส้นทางครบ (ที่เคยตอบถูกอยู่แล้ว)** ควบคู่กับคำถามที่ขาดข้อมูล ถ้าพบว่ากินโควตาหรือถามกลับเกินจำเป็น ให้ใช้เฉพาะ `questionExamples` (เว้น `keywords: []`)
2. **`counts.clarify` เปลี่ยนโครงสร้าง API Report:** รายการ `CLARIFY` เดิม (เคสคำชี้เป้าลอยๆ) ที่เคยถูกรวมอยู่ใน `counts.other` จะย้ายมาอยู่ใน `counts.clarify` ทั้งข้อมูลเก่าและใหม่ — ต้องอัปเดตหน้า Admin Dashboard ให้รับรู้และแสดงฟิลด์ `counts.clarify` ด้วย
3. **เคสลูกค้าพิมพ์สั้นแค่ `"ค่ะ"` / `"ครับ"` หลังบอทถามกลับ:** เนื่องจาก `phatic-policy.ts:79` ปล่อยให้ผ่านเมื่อ `lastAct === 'ASKED'` และข้อความติด `SOCIAL_MESSAGE` จึงไม่ถูกรวมคำถามและไหลไป retrieval → classifier → general (2 LLM call) พร้อมทำให้ลำดับ `clarifying` ขาด — เป็นพฤติกรรมเดิมของระบบที่มีอยู่แล้ว ให้เก็บสถิติจาก log ช่วง `shadow`/`on` ก่อน ถ้าเจอบ่อยค่อยทำ fast-path เฉพาะกรณีนี้แยกต่างหากโดยไม่ทำให้ v1 ซับซ้อนเกินจำเป็น
4. **Unit & Multi-Turn Tests (ภาษาไทยตาม `.claude/rules/rag-ai.md`):**
   - `ask-back-mode.ts`, `hasIntentKey` & Lazy Loader: `askBackMode = off` ไม่เช็คแถว `need_info`; เมนู/ทักทาย/phatic ไม่โหลด `aiSetting`; RAG โหลด `aiSetting` แค่ 1 ครั้งต่อ turn (ใช้ก้อนเดิมระหว่าง retrieval กับ grounded); `hasIntentKey` ตรวจทั้ง `AnswerPattern` และ `MicroKnowledge` ไม่คืน `false` ตอนครบ TTL 240s และ fallback DB เมื่อชนเพดาน 500 แถว; `AdminAiSettingService` ปฏิเสธการตั้ง `shadow`/`on` เมื่อร้านมี 0 แถว `need_info`
   - `effectiveAskBackMode === 'off'`: ตรวจ byte-for-byte identity ของ schema, prompt, `toRagContext`, และ `resolveRetrievalQuery`
   - `guide-only ANSWER` ที่โมเดลตั้ง `directlyAnswered: false` → ถูกจับก่อนบรรทัด 523 (โหมด `on` เป็น `askBack` + `clarifying: true`, โหมด `shadow` คง `citedIds` เต็ม + note `shadowAsk` แล้วไหลต่อไปบล็อก 523 ตามเดิม)
   - Fail-safe & Handoff Trace: `result.askBack` มี `isFallback: true` เสมอ; `shadow` / `CLARIFY_LIMIT` / `ASK_BACK_INVALID` ไหลเข้า `aiResponse()` เดิม → บันทึกทั้ง `fallbackReason` ที่ถูกต้อง (`INSUFFICIENT_CONTEXT` / `CLARIFY_LIMIT` / `ASK_BACK_INVALID`) และ `handoffRequested = true` (ไม่เป็น `UNREPORTED` และไม่ทำยอด handoff ช่วง shadow เพี้ยน)
   - Grounded Number Guard: ลูกค้าพิมพ์ `"06:45"` ในรอบที่ 1 → รอบที่ 2 บอทถามอ้าง `"6.45 น."` หรือ `"๐๖:๔๕"` → **ผ่าน**; เลขมั่ว `"500 บาท"` → ปฏิเสธแล้วกู้ด้วยแถว `need_info` หรือ fallback
   - `resolveRetrievalQuery`: `"ขึ้นรถสายไหน"`, `"คืนเงินกี่วัน"`, `"ไปได้หรือเปล่า"` หลังถามกลับ → **ไม่รวม**; `"รอบ 06:45"` หลัง `"จากกรุงเทพ"` หลัง `"รถถึงประจวบกี่โมง"` → รวมครบ 3 ข้อความ; `FOLLOW_UP` เดิมผ่าน spec เดิม 100%
   - **Offline Live-Model Eval (`src/scripts/eval-ask-back.ts`):** รันทดสอบกับโมเดลจริงก่อนเปิด `shadow`/`on` (`npx ts-node -r tsconfig-paths/register src/scripts/eval-ask-back.ts`) ครอบคลุม 12 เคสภาษาไทย 3 ธุรกิจ (Transport, E-Commerce, Clinic) ทั้งคำถามที่ระบุครบ (ต้อง `ANSWER` ไม่ถามเกินจำเป็น), คำถามที่ขาดข้อมูล (ต้อง `NEED_INFO` และผ่าน validator), คำถามที่ไม่มีใน KB (ต้อง `INSUFFICIENT_CONTEXT`), และข้อมูลขัดกัน (ต้อง `CONFLICT`)
   - **Real Integration Test:** ตรวจเส้นทางจริง `ChatbotService` → `IntentRouterService` → `KnowledgeRetrievalService` → `hasOpenClarifyingAssistant` → `isAskBackEnabled` → `resolveRetrievalQuery` รอบ 2 และยืนยันว่าอ่าน `AiSetting` แค่ 1 ครั้งต่อ turn รวมถึงเทสต์ multi-business SaaS (E-Commerce, Clinic) ด้วยโค้ด core ชุดเดียวกัน 100%
