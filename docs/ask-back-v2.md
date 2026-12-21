# การถามกลับ v2: แถว need_info + ให้ขั้นแต่งคำตอบถามกลับได้

> 12 ธ.ค. 2026 · ออกแบบบน `understanding` (`68d1120`) · สถานะ: **แบบร่าง ยังไม่ได้ลงมือ**
> ต่อยอดจาก `docs/ask-back-plan.md` (แผนแม่ 18 พ.ย.) และ `feat/turn-understanding-d` (`22343ae`, ยังไม่ merge)
> ที่มา: fallback จริง 31 ข้อจาก production วันที่ 11 ธ.ค. (บันทึกใน memory `bus-kb-fallback-audit`)

---

## 0. สรุป

- **จุดตัดสินจุดเดียว:** ขั้นแต่งคำตอบ (grounded call) ที่จ่ายอยู่แล้ว 1 call ตัดสินว่า `ANSWER` / `NEED_INFO` / `CONFLICT` / `INSUFFICIENT_CONTEXT` / `NOT_BUSINESS` **ไม่เพิ่มการเรียกโมเดล**
- **แถว KB `need_info`:** แนวการถามกลับที่แอดมินของแต่ละร้านเขียนเอง โมเดลเห็นแถวนี้พร้อมหลักฐานอื่นและประวัติแชท จึงไม่ถามสิ่งที่ลูกค้าบอกไปแล้ว
- **`AskBackService` ไม่เรียกโมเดล:** ตรวจคำถาม → นับครั้ง (ไม่เกิน 2) → บันทึกคำถามที่ค้าง → สร้างคำตอบ → รายงาน trace
- **คำถามที่ค้าง:** ยก `ClarifyStateService` (`chat:clarify:{conversationId}`) มาจาก phase D ไม่สร้างใหม่
- **ถามเฉพาะเมื่อคำตอบของลูกค้าทำให้ตอบได้:** ถ้า KB ไม่มีข้อมูลเรื่องนั้นเลย หรือ KB ขัดกันเอง ห้ามถามลูกค้า
- **ต่างจากแผนแม่:** แผนแม่ทำตัวตรวจแบบ deterministic (C1–C8) ก่อน แล้วค่อยให้โมเดลถาม (C9) เป็นขั้นสุดท้าย ฉบับนี้กลับลำดับ เพราะ fallback จริงส่วนใหญ่เป็นกรณี C4/C9 และตัวตรวจแบบ deterministic ยังต้องมี lexicon กับ threshold ของแต่ละธุรกิจ ซึ่งยังไม่มี

## 1. ตอนนี้เกิดอะไรขึ้น

```
"รถออกกี่โมง" → ค้นเจอแถว "สอบถามรอบรถ" (คำตอบคือคำถามกลับ) + แถวรอบรถหลายเส้น
 → grounded: กฎบอกว่า "หลักฐานต้องตอบสิ่งที่ถามโดยตรง" และ "ข้อมูลขาดหรือขัดแย้ง → INSUFFICIENT_CONTEXT"
 → fallback + requestAdmin
```

ทางถามกลับที่มีอยู่ตอนนี้มีแค่ "อันนี้" ที่หาไม่เจอว่าหมายถึงอะไร (`MISSING_USER_INFORMATION` → `clarifyResponse`) กับฝั่งสินค้า (`MISSING_INPUT`)

## 2. เมื่อไหร่ถาม เมื่อไหร่ไม่ถาม

| สถานการณ์ | ตัวอย่าง | decision | ระบบทำ |
|---|---|---|---|
| หลักฐานตอบได้ | "รถกรุงเทพไปอุบลกี่โมงบ้าง" | `ANSWER` | ตอบ |
| ตอบได้ครบทุกความหมายในข้อความสั้น ๆ (≤ 3 แบบ) | "พรุ่งนี้มีรถไปอุบลไหม" (มีวัน ไม่มีเวลา) → บอกทุกรอบของวันนั้น | `ANSWER` | ตอบ ไม่ถาม |
| ขาดรายละเอียดที่ลูกค้าบอกได้ **และ** ถ้าได้รายละเอียดแล้ว หลักฐานมีคำตอบ | "รถออกกี่โมง", "รถไปสนามบินอุดรกี่โมง" (ขาดต้นทาง) | `NEED_INFO` | ถาม 1 เรื่อง + ตัวเลือกจากหลักฐาน |
| หลักฐานหลายแถวตรงคำถาม แต่คนละความหมายเพราะคำถามกว้าง | สองทิศทาง สองเส้นทาง สองรุ่น | `NEED_INFO` | ให้เลือก |
| แถว `need_info` ตรงคำถาม และลูกค้ายังไม่ได้ให้รายละเอียดนั้น | "มีรถรอบไหนบ้างคะ" | `NEED_INFO` | ถามตามแนวในแถว |
| ตอบได้บางส่วน | | `ANSWER` + `unanswered` | เหมือนเดิม: partial + handoff |
| KB ไม่มีเรื่องนี้เลย ถามไปก็ตอบไม่ได้ | "กรุงเทพ-อุบลกี่บาท" (ไม่มีค่าโดยสารเลย) | `INSUFFICIENT_CONTEXT` | fallback เดิม **ไม่ถาม** |
| หลักฐานขัดกันเอง คำตอบของลูกค้าแก้ไม่ได้ | คืนเงิน 30 vs 45 วันทำการ | `CONFLICT` (ใหม่) | fallback + handoff แยกเหตุผล เพื่อให้แอดมินแก้ KB **ไม่ถาม** |
| ถามเรื่องเดียวกันครบ 2 ครั้งแล้ว | | — | handoff |

แนวเดิมที่เสนอ 4 กรณี ("ข้อมูลไม่พอ / ข้อมูลขัดกัน / ขาดปลายทาง / มีวันไม่มีเวลา") ตกอยู่ในตารางนี้ดังนี้:
- **ข้อมูลไม่พอ:** ถามเฉพาะเมื่อขาดรายละเอียดจากลูกค้า ถ้า KB ไม่มีข้อมูลเลยห้ามถาม
- **ข้อมูลขัดกัน:** ถามเฉพาะเมื่อขัดกันเพราะคำถามกว้าง ถ้า KB ขัดกันเองให้ handoff
- **ขาดปลายทาง:** ถาม
- **มีวันไม่มีเวลา:** ถ้าบอกทุกรอบได้สั้น ๆ ให้ตอบเลย

## 3. Flow

```
ข้อความเข้า
 → gates เดิม (menu / greet / cancel / register / phatic)
 → [1] มีคำถามค้าง? (ClarifyStateService.load)
        ตรงตัวเลือก (เลข "1", "2" หรือมีชื่อตัวเลือก) → query = option.query
        สั้น ≤ 24 ตัวอักษร และไม่มีคำแสดงคำถาม        → query = originalQuery + ข้อความ
        อื่น ๆ                                          → ล้างคำถามค้าง ใช้ข้อความตามเดิม
 → retrieval เดิม (แถว need_info เป็นแถวปกติ ไม่ซ่อนแบบ contact.admin)
 → [2] ทางลัด: แถว need_info ตรง questionExamples แบบ exact (route DIRECT)
        + ไม่มีคำถามค้าง + ไม่มีประวัติใน context → AskBackService ใช้ข้อความในแถว (0 LLM)
 → [3] grounded call เดิม 1 ครั้ง
        input: หลักฐาน (แถว need_info ติด kind="ask_guide") + ประวัติ 3 รอบ + <pendingAsk>
        output: ANSWER | NEED_INFO | CONFLICT | INSUFFICIENT_CONTEXT | NOT_BUSINESS
 → [4] NEED_INFO → AskBackService (ไม่เรียก LLM)
        ตรวจ → นับครั้ง → บันทึกคำถามค้าง → ตอบ (INCLUDE, ASKED, clarifying) → trace
        ตรวจไม่ผ่าน → ใช้ข้อความแถว need_info ถ้ามี ไม่งั้น fallback เดิม
        ครบ 2 ครั้ง  → handoff (CLARIFY_LIMIT)
```

ทาง "อันนี้" (`MISSING_USER_INFORMATION` → `clarifyResponse`) ยังใช้โมเดลเรียบเรียงเหมือนเดิม แต่ให้เรียก `AskBackService` บันทึกคำถามค้างด้วย เพื่อให้เหลือที่เก็บสถานะที่เดียว

## 4. Output ของ grounded call

เพิ่มสอง decision และ object `ask` ใน `grounded-response.schema.ts` เนื่องจาก JSON schema เป็น strict ทุก decision จึงต้องส่ง `ask` มาด้วย โดย decision ที่ไม่ใช่ `NEED_INFO` ใส่ค่าว่าง

```ts
z.object({
  askedAbout: z.string().optional(),
  directlyAnswered: z.boolean().optional(),
  decision: z.literal('NEED_INFO'),
  ask: z.object({
    question: z.string().trim().min(1).max(200), // คำถามถึงลูกค้า 1 คำถาม
    missing: z.array(z.string().max(40)).min(1).max(3), // เช่น ["ต้นทาง"]
    options: z.array(z.string().max(60)).max(4), // คัดจากหลักฐานเท่านั้น
  }),
  evidenceIds: z.array(z.string()), // แถวที่ใช้ตั้งคำถามหรือตัวเลือก
}),
z.object({ ...declined, decision: z.literal('CONFLICT') }),
```

`GROUNDED_JSON_SCHEMA`: enum เพิ่ม `NEED_INFO`, `CONFLICT` และเพิ่ม property `ask` ใน `required`

## 5. กฎใน prompt (`knowledge-instruction.ts`)

ต้องแก้สองบรรทัดเดิมที่บังคับ fallback:
- "หากข้อมูลขาดหรือขัดแย้งให้ใช้ INSUFFICIENT_CONTEXT"
- "ถ้าหลักฐานกล่าวถึงเพียงสิ่งอื่น … ให้ใช้ INSUFFICIENT_CONTEXT"

แล้วเพิ่มลำดับการตัดสินใจนี้ ใช้คำกลางที่ใช้ได้ทุกธุรกิจ:

```
ตัดสินตามลำดับ:
1. ANSWER: หลักฐานตอบสิ่งที่ลูกค้าถามได้ หรือตอบได้ครบทุกความหมายที่เป็นไปได้ในข้อความสั้น ๆ (ไม่เกิน 3 แบบ) ให้ตอบเลย ไม่ต้องถาม
2. NEED_INFO: ใช้เมื่อครบทั้งสองข้อ
   ก. คำถามยังขาดรายละเอียดที่ลูกค้าบอกได้ หรือกว้างจนหลักฐานหลายแถวให้คำตอบต่างกัน
   ข. หลักฐานมีคำตอบอยู่จริงเมื่อได้รายละเอียดนั้น
   - ถามหนึ่งคำถาม เลือกเรื่องที่ช่วยหาคำตอบได้มากที่สุด ใส่ใน ask.question
   - ask.options ไม่เกิน 4 ข้อ คัดจากชื่อที่อยู่ในหลักฐานเท่านั้น ถ้าไม่มีให้เป็น []
   - ask.question ห้ามมีข้อเท็จจริง เช่น เวลา ราคา จำนวน เงื่อนไข
   - ห้ามถามสิ่งที่ลูกค้าบอกแล้วในประวัติหรือใน pendingAsk ให้ใช้สิ่งนั้นเลย
   - หลักฐานที่มี kind="ask_guide" คือแนวการถามกลับที่ร้านเขียนไว้ ถ้าตรงกับคำถามและลูกค้ายังไม่ได้ให้รายละเอียดนั้น ให้ถามตามแนวนั้น ห้ามนำไปตอบเป็นข้อเท็จจริง
3. CONFLICT: หลักฐานสองแถวให้ค่าต่างกันในเรื่องเดียวกัน และรายละเอียดจากลูกค้าแก้ความขัดแย้งนั้นไม่ได้
4. INSUFFICIENT_CONTEXT: ไม่มีหลักฐานเรื่องนี้ หรือถึงลูกค้าให้รายละเอียดเพิ่มก็ยังตอบไม่ได้
```

- `<pendingAsk>`: ใส่สิ่งที่ถามไปและ `missing` ที่รอคำตอบ ห้ามใส่ข้อมูลที่ได้จากนาฬิกา เพราะ billing key จะเปลี่ยนเมื่อ retry (กฎเดียวกับ clarify)
- composer: ใส่ `kind="ask_guide"` ให้แถว `need_info` ใน ragContext

ตัวต้นแบบของกฎชุดนี้เคยทดสอบกับ 31 ข้อ หลังแก้ข้อมูลทิศทางแล้ว: ถามกลับ 4–5 ข้อ ไม่มีเวลาผิดทิศ (3 รอบ, `claude-haiku-5.5`)

## 6. `AskBackService` (ใหม่ `chatbot/ask-back/`)

**รับ:** `source` (`MODEL` | `KB_GUIDE` | `REFERENCE`), question, missing, options, หลักฐานที่ส่งให้โมเดล, คำถามค้างเดิม, `turnId`, คีย์ห้อง

**ตรวจ** (ไม่ผ่าน → ใช้ข้อความแถว need_info ถ้ามี ไม่งั้นใช้ fallback เดิม):
1. question ยาวไม่เกิน 200 ตัวอักษร และไม่มีตัวเลข (กันเวลา ราคา เบอร์)
2. options เก็บเฉพาะข้อที่ข้อความ (หลัง normalize) อยู่ใน title, content, answer หรือ meta places ของหลักฐาน ข้ออื่นทิ้ง
3. คำถามค้างเดิมมี `attempts` ≥ `CLARIFY_MAX_ASKS` (2) → handoff
4. ไม่อยู่ระหว่าง REGISTER และห้องไม่ได้ถูก mute

**บันทึก** (`PendingClarify` ของ phase D):
- `id = clarifyIdFor(turnId)`: replay ได้ค่าเดิม ไม่นับซ้ำ
- `originalQuery`: ถ้ามีคำถามค้างเดิมให้ต่อจากของเดิม ผ่าน `redactPii` ก่อนเก็บ
- `options[].query = originalQuery + label`
- `attempts`: ถ้าคำถามค้างเดิมมาจาก turn อื่นให้ +1
- เขียนใน turn โดยใช้ `turnId` เป็นคีย์ ถ้าส่งข้อความไม่สำเร็จ คำถามค้างจะหมดเองตาม TTL (600 วินาที)

**ตอบ:**
- text: question ถ้ามีตัวเลือกให้ต่อด้วย "1) … 2) …"
- `contextPolicy: INCLUDE`, `assistantAct: ASKED` + `askedText`, `clarifying: true`
- ไม่เรียก `requestAdmin`

**trace:** `decisionTrace.answer({ mode: 'CLARIFY' })` + `note('answer', { askSource, missing, attempts, options })`

**ล้างคำถามค้างเมื่อ:** ตอบได้ (`ANSWER`), ลูกค้าถามเรื่องใหม่, หมด TTL, `resume-bot`, handoff

## 7. แถว KB `need_info`

- ค่าคงที่ `NEED_INFO_INTENT_KEY = 'need_info'` วางคู่กับ `HANDOFF_INTENT_KEY`
- แต่ละช่องในแถว:
  - title: บอกสถานการณ์
  - questionExamples: คำถามที่ยังขาดรายละเอียด
  - answer: ข้อความถามกลับ
  - keywords: คำค้น
- ไม่ซ่อนจากโมเดล ต่างจาก `contact.admin`

| ธุรกิจ | questionExamples | answer |
|---|---|---|
| รถโดยสาร (BKS) | รถออกกี่โมง, มีรถรอบไหนบ้าง | สนใจเดินทางจากที่ไหนไปที่ไหนคะ |
| ร้านเสื้อผ้า | มีไซส์ไหม, ยังมีของไหม | สนใจรุ่นไหนคะ |
| คลินิก | จองคิวได้ไหม | สะดวกสาขาไหน วันไหนคะ |

BKS: เปลี่ยน 2 แถวที่มีอยู่เป็น `need_info` ผ่านหน้าแอดมิน (ระบบจะเรียก `cache.changed()` และทำ embedding ใหม่ให้)
- MicroKnowledge "สอบถามรอบรถ" (`6a464388`)
- AnswerPattern "สอบถามรอบรถ ยังไม่ระบุต้นทาง-ปลายทาง" (`086a4f20`)

ทำก่อน deploy ได้ เพราะโค้ดเดิมมองเป็นแถวปกติ

## 8. ชิ้นที่มีอยู่แล้วและนำมาใช้

| ชิ้น | ที่ | ใช้อย่างไร |
|---|---|---|
| `ClarifyStateService`, `clarify.types.ts`, `clarify-resolver.ts` | `feat/turn-understanding-d` (`22343ae`) | ยกไฟล์มา **ไม่ merge branch ตรง ๆ** (ชนกับ `understanding` 12 ไฟล์) |
| `clarifyResponse` / `askClarify` | merge แล้ว (`clarify`) | ใช้กับทาง "อันนี้" ต่อ และให้บันทึกสถานะผ่าน `AskBackService` |
| TurnMeta `ASKED` + `askedText` | phase B (merge แล้ว) | `AskBackService` ตั้ง act ให้ "ค่ะ" ถัดไปไม่ถูกตอบแบบคุยเล่น |
| `unanswered` + `PARTIAL_ANSWER_NOTE` | มีอยู่ | ไม่เปลี่ยน |
| answerType `CLARIFY` ใน decision log | มีอยู่ | ใช้ mode `CLARIFY` + note `askSource` |

## 9. ไฟล์ที่ต้องแก้

| ไฟล์ | งาน |
|---|---|
| `chatbot/answer/grounded/grounded-response.schema.ts` | `NEED_INFO`, `CONFLICT`, `ask` |
| `chatbot/answer/grounded/knowledge-instruction.ts` | กฎ §5 + แก้สองบรรทัดเดิม |
| `ai/prompt/ai-setting-prompt.composer.ts` | `kind="ask_guide"`, ส่วน `<pendingAsk>` |
| `chatbot/answer/answer.service.ts` | ส่ง `askBack` ออกมา (ไม่ใช่ `isFallback`); `CONFLICT` → fallback เหตุผล `GROUNDED_CONFLICT` |
| `shared/contracts/chat.types.ts` | `AiAnswerResult.askBack?`, fallbackReason `GROUNDED_CONFLICT`, `CLARIFY_LIMIT` |
| `shared/knowledge/knowledge-routing.constants.ts` | `NEED_INFO_INTENT_KEY` |
| `chatbot/intent/utils/route-stages.ts` | route DIRECT + แถว need_info อันดับ 1 → `CLARIFY` พร้อม `ask: { source: 'KB_GUIDE', text }` |
| `chatbot/chatbot.service.ts` | case `CLARIFY`: มี `decision.ask` → `AskBackService` ไม่งั้นใช้ `clarifyResponse`; case `ANSWER_KNOWLEDGE`: `result.askBack` → `AskBackService` |
| `knowledge/retrieval-query-planner.service.ts` | ใช้คำถามค้างต่อคำถาม แทนเงื่อนไข `FOLLOW_UP` ที่บรรทัด 49 |
| ใหม่ `chatbot/ask-back/ask-back.service.ts` (+ validator) | §6 |
| ใหม่ `chatbot/clarify/*` | ยกมาจาก phase D |
| config | `ASK_BACK_MODE=off\|shadow\|on`, `CLARIFY_MAX_ASKS=2`, `CLARIFY_TTL_SEC=600` |

ไม่มี migration ไม่มีตารางใหม่ การเปลี่ยน action ต้องครบตาม CLAUDE.md §13 ข้อ 6 คือ router, switch, decision trace และ contextPolicy

## 10. ลำดับการปล่อย

1. **แก้ข้อมูลก่อน:** ทิศทางใน 33 แถวรอบรถขากลับ ไม่งั้นถามแล้วได้คำตอบผิดทิศ
2. **`shadow`:** โมเดลตอบ `NEED_INFO` ได้ แต่ระบบยัง fallback เหมือนเดิม และบันทึกคำถามที่จะถามลง trace ดู production 1 สัปดาห์
3. **`on`**

เมตริก (ต่อยอดจากแผนแม่ §9):
- อัตราถามกลับ
- ถามแล้วตอบได้ในรอบถัดไป
- ถามแล้วยัง fallback
- ถามครบ 2 ครั้งแล้ว handoff
- ถามสิ่งที่ลูกค้าบอกไปแล้ว (สุ่มอ่าน)

## 11. ทดสอบ (ภาษาไทย ตาม `.claude/rules/rag-ai.md`)

- **unit:** parse schema, validator (มีตัวเลข → ไม่ผ่าน, ตัวเลือกนอกหลักฐานถูกทิ้ง, ครบ 2 ครั้ง → handoff), resolver (เลข, ชื่อตัวเลือก, คำตอบสั้น, คำถามใหม่), replay ไม่นับซ้ำ
- **eval กับโมเดลจริง (31 ข้อเดิม):**
  - ต้องถาม: รถออกกี่โมง, รถออกกี่โมงบ้างคะ, มีรถรอบไหนบ้างคะ, รถไปสนามบินอุดรกี่โมง
  - ต้องไม่ถาม: กรุงเทพ-อุบล กี่บาท (`INSUFFICIENT_CONTEXT`), คืนเงินใช้เวลากี่วัน (`CONFLICT`), รถกรุงเทพไปอุบลกี่โมงบ้าง (`ANSWER`), บขส. มีรถไปสิงคโปร์ไหม (`INSUFFICIENT_CONTEXT`)
- **หลายรอบสนทนา:**
  - รถออกกี่โมง → ไปสุรินทร์ → กรุงเทพ → ได้รอบรถที่ถูกทิศ
  - รถออกกี่โมง → คืนเงินกี่วัน → ล้างคำถามค้าง แล้วตอบเรื่องคืนเงิน
  - ถามแล้วลูกค้าตอบไม่ชัด 2 ครั้ง → handoff
  - "จะไปอุบล" แล้วตามด้วย "รถออกกี่โมง" → ห้ามถามปลายทาง

## 12. ยังไม่ทำในรอบนี้

- ตัวตรวจแบบ deterministic C1–C3, C5, C8 จากแผนแม่ (ทำเมื่อเมตริกชี้ว่ากรณีไหนเกิดบ่อย)
- ปุ่ม Quick Reply ของ LINE (แผนแม่ §6)
- `requiredSlots` ในแถว need_info และการจำค่าช่องข้อมูลข้ามรอบ
- phase C: ใช้ตัวจำแนกตีความคำตอบแทนกฎ "สั้น + ไม่มีคำแสดงคำถาม"
- ตารางรอบรถและค่าโดยสารแบบ query ตรง

## 13. ความเสี่ยง

- **ถามพร่ำเพรื่อ:** กันด้วยกฎ "หลักฐานต้องมีคำตอบเมื่อได้รายละเอียด", ช่วง shadow และเมตริก
- **โมเดลไม่ทำตามแถว ask_guide:** ใช้ eval จับ และมีทางลัด exact match เป็นทางสำรอง
- **ต่อคำถามผิด เมื่อคำถามใหม่ที่สั้นมาก ๆ ไม่มีคำแสดงคำถาม:** โมเดลยังเห็นประวัติแชท และ phase C จะมาแทนกฎนี้
- **บันทึกคำถามค้างแล้ว แต่ข้อความส่งไม่ถึงลูกค้า:** หมดเองใน 10 นาที
- **การแก้ prompt เปลี่ยนพฤติกรรมของทุกคำตอบ:** ต้องรัน eval ของคำถามที่เคยตอบได้ด้วย ไม่ใช่เฉพาะคำถามที่ fallback
