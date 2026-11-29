# Better Pipeline Blueprint: Deep Audit & Architecture Guide สำหรับ Core AI RAG Chat Pipeline

> **ขอบเขตการตรวจสอบ:** เจาะลึก Core Chat Pipeline ทั้งหมด (`Gate → Context → Hybrid Retrieval → Scoring/Threshold → Classifier → Grounded/General Generation → Handoff`) โดยเปรียบเทียบระหว่าง **`product` (`cec8d3d`)** กับ **`feat/turn-understanding-ab` (`ffe741b`)**, ทดสอบจริงกับ Live LLM (`anthropic/claude-haiku-5.5` + OpenRouter Embeddings) บนฐานข้อมูล Dev จริง **41 / 50 LLM calls (32 Embeddings, 29 Scenarios)** และเทียบกับ **2025–2026 Production Conversational RAG Best Practices**
>
> **เป้าหมายหลัก:** ทำให้บอท "เข้าใจบริบทและเจตนาจริงของลูกค้า" ในแชทที่ยุ่งเหยิง (รอแอดมินแล้วพิมพ์ `ครับ`/`คร่ั`/`นานจัง`, ถาม 2–3 เรื่องในแชทเดียว, ถามต่อทีละคำถาม, ถามย้อนเรื่องเก่าที่คุยไปแล้ว, พิมพ์ผิด/มั่ว, โมโห+ถามงาน) โดยยังคุม **LLM Calls ให้ Lean ที่สุด (0 / 1 / 2 calls ปกติ, สูงสุด 3 เฉพาะเคสพิเศษมาก)** และวางโครงสร้างแบบ **ยั่งยืน-ใช้ซ้ำได้ (Sustainable & Reusable)** ไม่ใช่แก้เฉพาะหน้าด้วย prompt patch

---

## 1. Executive Summary & Scorecard

### 1.1 ภาพรวมคะแนนเปรียบเทียบ (Current `product` vs `feat/turn-understanding-ab` vs Target Better Pipeline)

| มิติการประเมิน | `product` (`cec8d3d`) | `product + ab` (`ffe741b`) | Target Better Pipeline |
|---|---|---|---|
| **1. Hybrid Retrieval & Grounding (ไม่หลอน)** | ดีมาก (RRF `k=60`, `evidenceIds` strict, 0% hallucination) | ดีมาก (คงเดิม 100%) | ดีเยี่ยม (ตัด noise docs ออก, ลด input tokens 30–40%) |
| **2. Real Handoff (`ขอคุยกับพนักงาน`)** | **พัง (Fake Handoff)** — ตอบ KB แต่ `requestAdmin=false` (`P03`) | **แก้แล้ว** — 0 LLM, 5ms, `requestAdmin=true` (`AB01`) | คง Phase A + แจ้งเตือนเมื่อเจอ Complaint (`P13`) |
| **3. Waiting-Admin + Bare Ack (`ครับ`/`ครัค่ะ`)** | **พัง** — ทัก "สวัสดีครับ มีอะไรให้ช่วย" + สลับเพศ (`P04`, 2 LLM) | **แก้แล้ว (เฉพาะ Whitelist)** — 0 LLM, 4ms (`AB02`) | **แก้ขาด 100%** — ขยาย typos + ฉีด `roomState` เข้า Classifier & General (`AB03`, `X01`) |
| **4. Waiting-Admin + Typo / Nudge (`คร่ั`, `นานจัง`)** | **พัง** — ทักสวัสดี / fallback มั่ว | **ยังพัง!** — `คร่ั` หลุดไปทักสวัสดี (`AB03`, 2 LLM), `นานจัง` หลุดไป fallback (`X01`, 2 LLM, 9.7s) | **0–1 LLM** — เข้าใจทันทีว่าลูกค้ากำลังรอคิวแอดมินอยู่ |
| **5. Multi-Question (2–3 คำถามในแชทเดียว)** | พอใช้บน KB เล็ก แต่ `analysis.questions` เป็น **Dead Code** | เหมือน `product` (`X02` พิสูจน์ `standaloneQuery` ตัด Q2/Q3 ทิ้ง!) | **Parallel Sub-Query Search** จาก `analysis.questions` (0 extra LLM, รองรับ KB 500+ รายการ) |
| **6. Multi-Turn Follow-up (`แล้วภูเก็ตล่ะ`, `รอบสุดท้าย`)** | ทำงานได้ **เฉพาะเมื่อตก `< 0.75`** (`P09`, `X03`, `X04`) เสี่ยง False-Confident RAG | เหมือน `product` (`AB09`) | **Conditional Rewrite (Phase C)** ดักเคสสั้น/พึ่งบริบทแม้ hit ≥ `0.75` |
| **7. Old-Chat Recall (>3 turns / >30 นาที)** | **พัง** — `chat:context` หมดอายุ → ตอบ `ช่วยอธิบายเพิ่มเติม` (`X05`) | เหมือน `product` (`X05`) | **Topic Memory (24h TTL) + Lazy DB History Fallback** (0 extra DB read ในเทิร์นปกติ) |
| **8. Token Efficiency & Stability (`outTok` cap)** | เสี่ยง! `selectContexts` ดึง noise 3 ชิ้นทุกครั้ง + `outTok` แตะ `1382/1500` | เหมือน `product` (`AB09t1` = `1379/1500`, `X04` = `1382/1500`) | กรอง noise ด้วย Coverage + Score Dropoff + ยก cap `2000` + ปรับ reasoning |
| **9. Persona & Gender Consistency** | สลับเพศ (`P04`, `P11` ตอบ `ครับ` ทั้งที่ persona เป็นหญิง) | **แก้แล้ว** (`AB07` คง `ค่ะ/คะ` ด้วย `politeParticle`) | คงไว้ + ตั้ง `responseStyle.politeParticle` ชัดเจนใน `aiSettings` |

### 1.2 งบประมาณ LLM Calls เป้าหมาย (Lean Budget Architecture)

| ประเภทข้อความของลูกค้า | LLM Calls | Embedding Calls | Latency เป้าหมาย | ตัวอย่างจริง |
|---|---:|---:|---:|---|
| **Tier 0: Deterministic Fast-Path** | **0** | **0** | `< 15 ms` | FAQ ตรงตัว (`ชำระเงินยังไง`), ขอแอดมิน (`ขอคุยกับพนักงาน`), Waiting-admin ack (`ครับ`, `คร่ั`, `โอเค`), Gibberish ชัดเจน (`asdfghjkl`) |
| **Tier 1: Standard Business RAG / In-Context Ack** | **1** | **0–1** | `1.2 – 3.5 s` | ถามความรู้ตรงๆ (`เอากระเป๋าขึ้นรถได้กี่กิโล`), รับทราบหลังบอทตอบ (`โอเคครับ` → 1 General LLM), ถาม 2 เรื่องที่ hit ชัด |
| **Tier 2: Complex / Ambiguous / Multi-Turn / Multi-Q** | **2** | **1–2** | `3.5 – 6.5 s` | Follow-up พึ่งบริบท (`แล้วภูเก็ตล่ะ`, `แล้วขากลับล่ะ`, `รอบสุดท้ายกี่โมง`), พิมพ์ผิดหนัก (`จ่าเงนยงไงคับ ละข้นรถท่ไหน`), ถาม 3 เรื่องแยกหัวข้อ, คำถามนอก KB |
| **Tier 3: Rare Emergency Exit** | **สูงสุด 3** | **1–2** | `< 8 s` | เฉพาะเคสที่ RAG hit หลอก (`allowGeneralExit`) แล้ว Grounded ส่งออก `NOT_BUSINESS → answerGeneral` (พบได้น้อยมาก `< 1%`) |

> [!IMPORTANT]
> **ผลการตรวจสอบ Merge ความปลอดภัย (`feat/turn-understanding-ab` → `product`):**
> ทดสอบ Merge `ffe741b` เข้า `cec8d3d` จริงแล้ว — **Merge สะอาด 0 conflicts, TypeScript compile ผ่าน 0 errors** และไม่ได้แก้ไขพฤติกรรม Happy-Path RAG เดิมเลย แต่ช่วยปิด **2 บั๊กระดับ CRITICAL** (`Fake Handoff` และ `Waiting-Admin Greeting Loop`) ได้ทันที **แนะนำให้ Merge `feat/turn-understanding-ab` เป็นฐาน (Baseline) แล้วต่อยอด P0–P2 ตาม Blueprint ด้านล่าง**

---

## 2. Deep Audit: โครงสร้างและจุดอ่อนของ Core Pipeline ปัจจุบัน

### 2.1 End-to-End Pipeline Flow (Current `product + feat/turn-understanding-ab`)

```mermaid
flowchart TD
    IN["User Message (LINE / FB / Web)"] --> PRE["1. Deterministic Gates<br/>RuleIntent: cancel / register / greet<br/>Phase A: HANDOFF_KEYWORDS -> CONTACT_ADMIN (0 LLM)<br/>Phase B: Phatic + TurnMeta + RoomState (0-1 LLM)"]
    PRE -- "Matched Fast-Path" --> OUT0["Reply / Silent / Handoff<br/>(0 LLM, 0 Emb)"]
    PRE -- "Normal Text" --> CTX["2. LoadContextService<br/>Redis chat:context (3 turns, 30m TTL)<br/>+ TurnMetaStore (24h TTL)"]
    CTX --> PLAN["3. RetrievalQueryPlanner<br/>Follow-up heuristic (regex)<br/>if FOLLOW_UP & empty history -> CLARIFY"]
    PLAN -- "Standalone / Merged Query" --> DIR["4. Fast Lexical Check<br/>AnswerPattern EXACT / safeDirect<br/>+ contact.admin anchor -> CONTACT_ADMIN"]
    DIR -- "DIRECT Hit" --> OUT1["Preset Answer<br/>(0 LLM, 0 Emb)"]
    DIR -- "Not Direct" --> HYB["5. Hybrid Retrieval<br/>Thai ICU BM25 (AP + MK)<br/>+ pgvector Cosine (1 Emb, floor 0.60)<br/>+ RRF (k=60) + selectContexts (max 4)"]
    HYB -- "RAG Confident<br/>(topVec >= 0.75 or strong lexical)" --> GRD["7. Grounded LLM (1 Call)<br/>JSON Schema + evidenceIds check<br/>reasoningEffort=medium, maxTok=1500"]
    HYB -- "LOW_CONFIDENCE<br/>(topVec < 0.75 or weak)" --> CLS["6. Classifier LLM (1 Call)<br/>BUSINESS vs GENERAL<br/>outputs: standaloneQuery, questions[]"]
    CLS -- "GENERAL" --> GEN["General LLM (1 Call)<br/>⚠️ NO roomState / waitingForStaff!"]
    CLS -- "BUSINESS" --> RE["Re-retrieve standaloneQuery<br/>⚠️ questions[] NEVER USED!<br/>⚠️ disableProduct: true"]
    RE --> GRD
    GRD -- "ANSWER + valid evidenceIds" --> OUT2["Grounded Answer<br/>(if unanswered[] -> PARTIAL + Handoff)"]
    GRD -- "INSUFFICIENT_CONTEXT / Fail" --> FB["Fallback Message + requestAdmin=true"]
    GRD -- "NOT_BUSINESS & allowGeneralExit" --> GEN
```

### 2.2 จุดแข็งที่ต้องเก็บไว้ (Do NOT Break!)

1. **Hybrid Retrieval + RRF (`k=60`) ที่คำนวณถูกต้องตามตำรา:**
   - [thai-bm25.ts](file:///home/codeine/document/mine/chatbot-agents/src/shared/text/thai-bm25.ts) ใช้ `Intl.Segmenter('th')` ร่วมกับ `FUNCTION_WORDS` stopword list และ IDF-weighted `lexicalCoverage` (ช่วยแยกคำที่มีความหมายจริงกับคำเชื่อมภาษาไทยได้ดี)
   - [retrieval-evidence.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/retrieval-evidence.ts#L16-L68) รวมอันดับ Keyword + Dense Embedding ด้วย **Reciprocal Rank Fusion (`1 / (60 + rank)`)** โดยไม่เอา raw BM25 ไปบวกตรงกับ cosine similarity
2. **Strict Grounding & Evidence Verification (Zero Hallucination):**
   - [grounded-response.schema.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/grounded/grounded-response.schema.ts) บังคับให้โมเดลตอบเป็น JSON ที่มี `askedAbout`, `directlyAnswered`, `decision` (`ANSWER | INSUFFICIENT_CONTEXT | NOT_BUSINESS`), `evidenceIds`, และ `unanswered[]`
   - [answer.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L410-L438) ตรวจ `evidenceIds` เทียบ `SOURCE:ID` จริงจากเอกสารที่ดึงมาเท่านั้น (ถ้า LLM มั่ว ID หรือไม่มีหลักฐาน → Fallback + เรียกแอดมินอัตโนมัติ)
   - รองรับ **Partial Multi-Question Answer** อยู่แล้วใน [answer.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L472-L498): ถ้าตอบได้ 2 ข้อ อีก 1 ข้อไม่มีข้อมูล ระบบจะตอบ 2 ข้อที่รู้ + ต่อท้าย `PARTIAL_ANSWER_NOTE` + `handoff: true` (ทดสอบผ่านจริงใน `P06`!)
3. **Cache-First Exact Direct Path:**
   - [knowledge-retrieval.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts) + [answer.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L92-L115) ตอบ FAQ ตรงตัวใน `1–12 ms`, **0 LLM, 0 Embedding** (`P01`, `AB04t1`, `AB05t2`)

---

### 2.3 จุดบกพร่องระดับ Critical / High ที่พิสูจน์แล้วจากโค้ดและ Live Test

#### ปัญหา #1 [CRITICAL — ใน `product`, แก้แล้วใน `ab`]: Fake Handoff จาก `AnswerPattern` (`contact.admin`)
- **สาเหตุในโค้ด:** ใน `product` ข้อความ `"ขอคุยกับพนักงาน"` หลุดจาก `RuleIntent` ไปชน KB `AP:d1fb0f55` (`ติดต่อเจ้าหน้าที่แชท`, `vectorSim=0.7938`) แล้วบอทเอาคำตอบใน KB มาตอบลูกค้าว่า *"กำลังติดต่อเจ้าหน้าที่ให้เข้ามาดูแล..."* **แต่ `requestAdminCalled = false`!** ห้องแชทยังสถานะ `open` แอดมินไม่รู้เลยว่ามีลูกค้ารออยู่
- **หลักฐาน Live Test:** `P03` (1 Emb, 1 LLM, 2.2s, `requestAdminCalled: false`) เทียบกับ `AB01` บน `feat/turn-understanding-ab` (**0 Emb, 0 LLM, 5ms, `CONTACT_ADMIN`, `requestAdminCalled: true`** ทั้ง `"ขอคุยกับพนักงาน"` และ `"คุยกับ counter service"`).

#### ปัญหา #2 [CRITICAL — ยังมีอยู่ในทั้ง `product` และ `ab`!]: `roomState` (`waitingForStaff` / `TurnMeta`) ตาบอดทันทีเมื่อข้อความหลุด `phatic.ts` Whitelist
- **สาเหตุในโค้ด:**
  - ใน `feat/turn-understanding-ab` ค่า `handoffPending` และ `TurnMeta` ถูกส่งเข้าไปเฉพาะฟังก์ชัน `decidePhatic()` ใน `route-stages.ts` แต่ **ไม่เคยถูกส่งเข้า `AiIntentClassifierService` หรือ `AnswerService.answerGeneral()` เลย!**
  - รายการ `TYPOS` ใน `phatic.ts` ยังขาดคำพิมพ์ผิดบนคีย์บอร์ดมือถือไทยที่พบบ่อย เช่น `คร่ั`, `คร่ัะ`, `ครั่`, `ครั่บ`, `ค้ะ`, `คร้า`, `ครั้บ` และไม่รู้จักประโยคเร่ง/ทวงถามตอนรอแอดมิน (`นานจัง`, `รออยู่นะ`, `รอนานแล้ว`, `มีใครไหม`, `ตอบหน่อย`)
- **หลักฐาน Live Test บน `product + ab` (เปิด `PHATIC_FAST_PATH_ENABLED=true` แล้ว!):**
  - **`AB03` (`"คร่ั"` หลังรอแอดมิน 6 ชม.):** หลุด `phatic.ts` → ยิง Embedding + Classifier (`GENERAL`) + `answerGeneral` (**2 LLM, 4.2s**) → **บอทตอบ `"สวัสดีค่ะ ยินดีให้บริการค่ะ 😊 ดิฉันเป็นแอดมินบริการเดินรถโดยสาร บขส ... ต้องการสอบถามเรื่องการเดินทางไปที่ไหนคะ"`!!** (เกิดอาการเดียวกับที่ user กังวลเป๊ะ!)
  - **`X01` (`"นานจังเลย รออยู่นะ"` หลังรอแอดมิน 2 ชม.):** หลุด `phatic.ts` → Embedding ดึง `จุดขึ้นรถ` (`0.6258`) + `ติดต่อเจ้าหน้าที่แชท` (`0.6604`) → Classifier ตัดสิน `BUSINESS` → Grounded LLM พัง/fallback (**2 LLM, 8,155 inTok, 9.7s!**) → ตอบ generic fallback `"ขออภัยค่ะ เรื่องนี้ขอให้เจ้าหน้าที่ช่วยตรวจสอบให้ก่อนนะคะ"` (`contextPolicy='CLEAR'`) แทนที่จะบอกว่า *"ขออภัยที่ให้รอนานนะคะ เรื่องอยู่ในคิวแอดมินแล้ว เจ้าหน้าที่จะรีบเข้ามาดูแลให้ค่ะ"*!

#### ปัญหา #3 [HIGH — ทั้ง `product` และ `ab`]: `analysis.questions` เป็น Dead Code + `standaloneQuery` ตัดคำถามที่ 2–3 ทิ้ง!
- **สาเหตุในโค้ด:**
  - [low-confidence-classifier.prompt.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/low-confidence-classifier.prompt.ts#L40) สั่งให้ Classifier แตกคำถามซ้อนออกเป็น `questions: string[]` (สูงสุด 3 ข้อ) และบันทึกไว้ใน `decisionTrace` ที่ [intent-router.service.ts:175](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L175)
  - **แต่ [intent-router.service.ts:198-228](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L198-L228) ไม่เคยเอา `analysis.questions` ไปค้นหาต่อเลย!** ระบบเอาแต่ `analysis.standaloneQuery` (สตริงเดียว) ไปค้นซ้ำ
- **หลักฐาน Live Test (`X02`):**
  - ลูกค้าพิมพ์ 3 คำถามในแชทเดียว: `"บนรถมีปลั๊กชาร์จแบตไหม เอากระเป๋าใบใหญ่ขึ้นได้กี่โล แล้วส่งของไปต่างจังหวัดได้ไหมครับ"`
  - Classifier แยกได้แม่นยำ 100%: `questions: ["บนรถมีปลั๊กชาร์จแบตไหม", "เอากระเป๋าใบใหญ่ขึ้นรถได้กี่กิโลกรัม", "ส่งของไปต่างจังหวัดได้ไหม"]`
  - **แต่ `standaloneQuery` ออกมาเป็น `"บนรถบขส.มีปลั๊กชาร์จแบตไหม"` (ตัด Q2 และ Q3 ทิ้ง!)** → ทำให้ระบบเสีย Embedding + Retrieval รอบ 2 ฟรีเพื่อค้นแค่ Q1!
  - ที่ `X02` รอดมาตอบครบ 3 ข้อได้ใน Dev เป็นเพราะฐานข้อมูล Dev มี `AnswerPattern` แค่ **10 รายการ** Pass 1 จึงบังเอิญติดทั้ง 3 เอกสารใน Top 4 — **แต่ใน Production ที่มี KB 100–500 รายการ** การเอา 3 คำถามมารวมเป็น 1 Vector เดียวจะทำให้ Q2/Q3 หลุด Top 4 (`MAX_RAG_CONTEXTS=4`) และเกิด Partial Fallback หรือตกหล่นทันที!

#### ปัญหา #4 [HIGH — ทั้ง `product` และ `ab`]: บั๊กใน `selectContexts()` ดึง Noise Docs เต็ม 4 ช่องทุกครั้ง → เปลือง Token 30–40% + ดัน `outTok` เกือบทะลุเพดาน `1500`!
- **สาเหตุในโค้ด — เจอจุดพัง 3 จุดซ้อนกัน:**
  1. **เงื่อนไขกรอง Lexical Coverage รั่วที่ [knowledge-retrieval.service.ts:444-460](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L444-L460):**
     - บรรทัด 447 เช็ก `rawMetric(item, 'vectorSimilarity') === 0` ถึงจะกรอง `lexicalCoverage < 0.5`
     - บรรทัด 455 เช็ก `!matchTypes.includes('KEYWORD')` ถึงจะกรอง `!strongVector(item)`
     - **ผลลัพธ์:** เอกสารขยะที่มี `vectorSim = 0.61` (ต่ำกว่า threshold `0.75` เยอะ!) + บังเอิญติด keyword คำสามัญแค่ 1 คำ (เช่น `"รถ"` → `coverage = 0.09–0.18`) **ผ่านทะลุเงื่อนไขทั้งสองอันเข้ามาเต็ม 4 ช่องทุกคำถาม!**
  2. **`filterByPlace()` เป็น Dead Filter ในฐานข้อมูลจริง:**
     - [knowledge-places.ts](file:///home/codeine/document/mine/chatbot-agents/src/shared/knowledge/knowledge-places.ts#L48-L54) อ่านจังหวัดจาก `item.metadata.meta` แต่ใน Dev DB **ตาราง `MicroKnowledge` ทั้ง 9 เส้นทางมี `meta = null` ทั้งหมด!** ทำให้ถามเส้นทาง `"เชียงใหม่"` แล้วดึง `"เชียงราย"` (`0.7842, cov=0.09`), `"ขอนแก่น"` (`0.7317, cov=0.09`), `"สงขลา"` (`0.7475`) เข้ามาใน Prompt ด้วย!
  3. **ไม่มี Score Dropoff Cutoff + `reasoningEffort: 'medium'` กับ `AI_MAX_OUTPUT_TOKENS=1500`:**
     - [answer.service.ts:377-378](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L377-L378) ส่ง `reasoningEffort: 'medium'` และ `maxOutputTokens: 1500` (จาก `.env`)
     - เมื่อ Context มีเอกสารขยะ 3 ชิ้น โมเดลต้องคิด reasoning เทียบเอกสารที่ไม่เกี่ยวถึง `800–1,000` thinking tokens ก่อนออก JSON
- **หลักฐาน Live Test (ตัวเลขจริง):**
  - `P02` / `AB07` (`"เอากระเป๋าเดินทางใบใหญ่ขึ้นรถได้กี่กิโลครับ"`): #1 `[TEST] สัมภาระ` (`vec=0.8057, cov=0.70`) ชนะขาด แต่ #2–#4 (`จุดขึ้นรถ 0.676/cov 0.14`, `ตารางเดินรถ 0.616/cov 0.18`, `Euro 5 0.625/cov 0.18`) ถูกยัดเข้า Prompt หมด → `inTok = 6,129–6,279`!
  - `AB09t1` (`ภูเก็ต`): `inTok = 8,160`, **`outTok = 1,379 / 1,500`** (เหลืออีกแค่ 121 tokens จะโดน `TRUNCATED_OUTPUT` → Fallback ทั้งที่ข้อมูลถูก!)
  - `X04` (`แล้วขากลับล่ะคะ`): `inTok = 7,870`, **`outTok = 1,382 / 1,500`** (เหลือแค่ 118 tokens!)
  - `X07` (`ไปเชียงใหม่ตอนเย็นครับ`): `inTok = 6,598`, **`outTok = 1,366 / 1,500`** (เหลือแค่ 134 tokens!)

#### ปัญหา #5 [HIGH — ทั้ง `product` และ `ab`]: Short Memory Window (`3 turns / 30 นาที`) + Query Concatenation ดึงหัวข้อเก่าปน
- **สาเหตุในโค้ด:**
  - [load-context.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/context/load-context.service.ts#L14-L16) เก็บประวัติสนทนาใน Redis แค่ **3 เทิร์น (6 ข้อความ) และหมดอายุใน 30 นาที**
  - ใน [retrieval-query-planner.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/retrieval-query-planner.service.ts) เมื่อเจอคำ follow-up เช่น `"เมื่อกี้"` แต่ Redis หมดอายุแล้ว ระบบคืน `MISSING_USER_INFORMATION` ทันที (`CLARIFY` แบบไม่รู้บริบท)
  - และเมื่อยังมีประวัติอยู่ ระบบเอา `lastUser` มาต่อหน้า query ตรงๆ โดยไม่เช็กว่า user เปลี่ยนเรื่องแล้วหรือกำลังอ้างถึง turn 1
- **หลักฐาน Live Test:**
  - **`X05` (`"สรุปที่คุยเมื่อกี้ รถออกกี่โมงนะ"` หลังผ่านไป >30 นาที):** คืน `CLARIFY` ทันที (`"ช่วยอธิบายเพิ่มเติมหน่อยได้มั้ยคะ"`) ทั้งที่ในห้องนั้นเพิ่งคุยเรื่องรอบรถเชียงใหม่ไป!
  - **`P10` (`"เมื่อกี้ที่ตอบเรื่องเชียงใหม่ รอบแรกออกกี่โมงนะ"` หลังเพิ่งคุยเรื่องกระเป๋าใน turn 2):** `RetrievalQueryPlanner` เอา `"เอากระเป๋าขึ้นรถได้กี่กิโล"` มาต่อหน้าคำถามเชียงใหม่ → ดึง `[TEST] สัมภาระ` (`vec=0.7824`) ขึ้นมาเบียด #2 สูงกว่าเชียงใหม่ (`vec=0.7574`)!

#### ปัญหา #6 [MEDIUM-HIGH — ทั้ง `product` และ `ab`]: ช่องว่างเคสจริงในแชท (False-Confident Follow-up, Angry User, Gibberish, Rapid-Fire, Product Rewrite)
1. **False-Confident Short Follow-up (เหตุผลของ Phase C):** ใน `P09t2` (`แล้วภูเก็ตล่ะคะ`), `X03` (`รอบสุดท้ายกี่โมงคะ`), `X04` (`แล้วขากลับล่ะคะ`) โชคดีที่ query สั้นได้ `vectorSim < 0.75` จึงหล่นไปให้ Classifier rewrite — **แต่ถ้า query สั้นๆ เช่น `"ราคาเท่าไหร่"` หรือ `"แล้วรอบรถล่ะ"` บังเอิญ hit FAQ ทั่วไป ≥ `0.75`** มันจะ **ข้าม Classifier** แล้วตอบผิดเรื่องทันที!
2. **`disableProduct: true` บน Classifier Re-Retrieval:** ที่ [intent-router.service.ts:208](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L208) เมื่อ Classifier rewrite คำถาม follow-up เกี่ยวกับสินค้า (เช่น *"แล้วสีดำมีไหม"* → *"สินค้า X สีดำมีไหม"*) ระบบปิด Product RAG ทำให้หาสินค้าไม่เจอในรอบ 2!
3. **ลูกค้าหงุดหงิด/ร้องเรียน + ถามคำถาม (`P13`):** `"รอนานมากแล้วนะ ตอบช้าจัง สรุปขึ้นรถไปเชียงใหม่ที่ไหน"` บอทขออภัยและตอบจุดขึ้นรถได้ดีมาก แต่ **`requestAdminCalled = false`** ไม่มีสัญญาณ `COMPLAINT` เพื่อส่งแจ้งเตือนให้แอดมินเข้ามาดูเคสลูกค้าอารมณ์เสีย
4. **Gibberish (`P08` `"asdfghjkl"`):** เสีย **1 Embedding + 2 LLM calls (3.7s)** แค่เพื่อตอบว่า *"ข้อความไม่ชัดเจน"* ทั้งที่ดักได้ด้วย deterministic rule ใน **0 LLM**
5. **Rapid-Fire Split Messages:** ลูกค้า LINE ชอบส่ง 3 บับเบิลติดกันภายใน 2 วินาที (`"รอบรถ"` / `"กรุงเทพ"` / `"เชียงใหม่"`) ตอนนี้ webhook ยิงแยก 3 jobs → เปลือง 3 เท่า + ตอบตีกันเอง
6. **Operational Caveats บน `feat/turn-understanding-ab` & Branch Lineage:**
   - `PHATIC_FAST_PATH_ENABLED=` (ค่าว่างใน `.env`) จะ **throw error ตอน boot** ใน `turn-understanding.config.ts:52-62` (ต้องแก้ให้ treat empty string เป็น `undefined`/default)
   - KB ที่ตัวคำตอบเองเป็น "คำถาม" (เช่น `MK:6a464388` `"สอบถามรอบรถ"` → `"สนใจเดินทางไปที่ไหนเวลากี่โมงคะ"`) ถูกบันทึก `assistantAct = 'ANSWERED'` แทนที่จะเป็น `'ASKED'`
   - Global `KNOWLEDGE_RULES` ใน [ai-chat.constants.ts:19-27](file:///home/codeine/document/mine/chatbot-agents/src/modules/ai/prompt/ai-chat.constants.ts#L19-L27) มีกฎเฉพาะโดเมนรถทัวร์ ("รอบรถ", "จังหวัด") ปะปนอยู่ ควรแยกไปไว้ใน `aiSettings.systemPrompt` / `skills` เพื่อให้ Core Pipeline ใช้ซ้ำข้ามทุกธุรกิจ (multi-tenant) ได้จริง
   - Branch `feat/turn-understanding-c` (`383e35b`) ถูกแตกจาก Phase B เวอร์ชันเก่าที่เป็น template (`40b7451`) **ไม่ใช่** Phase B เวอร์ชันใหม่ 1-call LLM (`9f1ccd0`) ใน `feat/turn-understanding-ab` — หากจะนำ Phase C เข้ามาทีหลัง ต้อง **rebase บน `feat/turn-understanding-ab`** ไม่ใช่ merge ทับตรงๆ

---

## 3. ผลการทดสอบจริงกับ Live LLM (41 / 50 LLM Calls, 29 Scenarios)

> **สภาพแวดล้อมทดสอบ:** Dev DB จริง (`10 AnswerPatterns`, `10 MicroKnowledge`, `8 Products`, active `aiSettings` ของ BKS), Model: `anthropic/claude-haiku-5.5`, OpenRouter Embeddings, รวมใช้โควต้าไป **41 / 50 LLM calls** (Pass 1 `product`: 20 LLM / 15 Emb | Pass 2 `product+ab`: 9 LLM / 7 Emb | Pass 3 Edge Probes `product+ab`: 12 LLM / 10 Emb)

### 3.1 Pass 1: ทดสอบบน `product` (`cec8d3d`) — 13 Scenarios (20 LLM, 15 Emb)

| ID | Scenario / Input | Route / Decision | Top Candidate (`vec` / `cov`) | LLM / Emb | Latency | `outTok` | Handoff | ผลลัพธ์จริง & ข้อค้นพบ |
|---|---|---|---|---:|---:|---:|:---:|---|
| **P01** | `ชำระเงินยังไง` | `DIRECT` (`CACHE`) | `AP:0c6aac65` (`EXACT`, cov 1.0) | 0 / 0 | 12 ms | — | No | ✅ **PASS** — ตอบตรงทันที 0 LLM |
| **P02** | `เอากระเป๋าเดินทางใบใหญ่ขึ้นรถได้กี่กิโลครับ` | `RAG` (`EMBEDDING`) | `AP:222918b1` (`0.8057` / `0.70`) + **3 noise** | 1 / 1 | 4.8 s | 480 | No | ⚠️ **PASS (Noise!)** — ตอบถูก (`20 กก.`), แต่ดึง noise 3 ชิ้น (`6,129 inTok`) |
| **P03** | `ขอคุยกับพนักงาน` | `RAG` (`EMBEDDING`) | `AP:d1fb0f55` (`0.7938` / `1.0`) | 1 / 1 | 2.2 s | 174 | **No!** | ❌ **FAIL (CRITICAL)** — ตอบว่ากำลังติดต่อเจ้าหน้าที่ แต่ `requestAdminCalled=false`! |
| **P04** | *(รอแอดมิน 6 ชม.)* `ครับ` | `GENERAL_QUESTION` | `[]` (`BELOW_MIN_VEC`) | 2 / 1 | 4.0 s | 280 | No | ❌ **FAIL (CRITICAL)** — ตอบ *"สวัสดีครับ มีอะไรให้ช่วย..."* ทักผิดบริบท + สลับเพศเป็น `ครับ`! |
| **P05** | `เอากระเป๋าขึ้นรถได้กี่กิโล แล้วชำระเงินผ่านช่องทางไหนได้บ้างครับ` | `RAG` (`EMBEDDING`) | `AP:0c6aac65` (`0.7417`), `AP:222918b1` (`0.7820`) | 1 / 1 | 2.8 s | 329 | No | ✅ **PASS** — ตอบครบ 2 เรื่องใน 1 LLM (`5,817 inTok`) |
| **P06** | `ขึ้นรถที่ไหน จ่ายบัตรเครดิตได้ไหม แล้วมี Wi-Fi ฟรีบนรถไหมคะ` | `LOW_CONF` → `GROUNDED_PARTIAL` | `AP:0c6aac65` (`0.6999`), `AP:391f3b0a` (`0.7317`) | 2 / 1 | 6.8 s | 931 | **Yes** | ✅ **PASS** — ตอบ 2 เรื่องที่มี + ใส่ Wi-Fi ลง `unanswered[]` + เรียกแอดมิน |
| **P07** | `จ่าเงนยงไงคับ ละข้นรถท่ไหน` *(พิมพ์ผิดหนัก)* | `LOW_CONF` → `BUSINESS` | `AP:0c6aac65` (`0.7284`), `AP:391f3b0a` (`0.7266`) | 2 / 1 | 8.4 s | 998 | No | ✅ **PASS** — Classifier แกะคำพิมพ์ผิดครบ + ตอบถูกทั้ง 2 เรื่อง! |
| **P08** | `asdfghjkl` *(พิมพ์มั่ว)* | `GENERAL_QUESTION` | `[]` | 2 / 1 | 3.7 s | 239 | No | ⚠️ **WASTE** — ตอบสุภาพดี แต่เสีย 2 LLM + 1 Emb แค่เพื่อบอกไม่เข้าใจ |
| **P09** | T1: `รอบรถกรุงเทพไปเชียงใหม่มีกี่โมงคะ` → T2: `แล้วภูเก็ตล่ะคะ` | T1: `RAG` (1 LLM)<br/>T2: `LOW_CONF` → Rewrite → `RAG` (2 LLM) | T1: `MK:19f476f8` (`0.8338`)<br/>T2: `MK:eda8e81d` (`0.8137`) | 1/1<br/>2/2 | 5.2 s<br/>8.9 s | 1004<br/>1139 | No | ✅ **PASS** — T2 rewrite เป็น `"รอบรถกรุงเทพไปภูเก็ตมีกี่โมงคะ"` ถูกต้อง (แต่ `inTok=8,030`) |
| **P10** | *(ต่อจากเชียงใหม่→กระเป๋า)* `เมื่อกี้ที่ตอบเรื่องเชียงใหม่ รอบแรกออกกี่โมงนะ` | `RAG` (`EMBEDDING`) | `MK:19f476f8` (`0.7574`), `AP:222918b1` (`0.7824`!) | 1 / 1 | 6.0 s | 671 | No | ⚠️ **PASS (Fragile)** — ตอบถูก (`07:25`), แต่ concat `lastUser` ลากเรื่องกระเป๋าติด #2 |
| **P11** | `ส่งพัสดุผ่าน บขส ได้ไหมครับ` *(เปลี่ยนเรื่องทันที)* | `RAG` (`EMBEDDING`) | `AP:c326d049` (`0.7782` / `1.0`) | 1 / 1 | 4.2 s | 270 | No | ⚠️ **GENDER FLIP** — ข้อมูลถูก แต่ตอบ `"ได้ครับ ... ครับ"` สลับเพศตามลูกค้า! |
| **P12** | `ทำตั๋วหายต้องทำยังไงคะ ขอคืนเงินได้ไหม` *(นอก KB)* | `LOW_CONF` → `INSUFFICIENT_CONTEXT` | `AP:b7cbb023` (`0.6580`) | 2 / 1 | 7.8 s | 383 | **Yes** | ✅ **PASS** — ไม่หลอน Abstain เป๊ะ + ส่งต่อแอดมินจริง |
| **P13** | `รอนานมากแล้วนะ ตอบช้าจัง สรุปขึ้นรถไปเชียงใหม่ที่ไหน` | `LOW_CONF` → Rewrite → `RAG` | `MK:19f476f8` (`0.7492`), `AP:391f3b0a` (`0.7252`) | 2 / 2 | 8.0 s | 1008 | **No** | ⚠️ **PARTIAL** — ขออภัยและตอบจุดขึ้นรถดีมาก แต่ไม่มี `forceHandoff` แจ้งแอดมินว่าลูกค้าหงุดหงิด |

### 3.2 Pass 2 & Pass 3: ทดสอบบน `product + feat/turn-understanding-ab` — 16 Scenarios (21 LLM, 17 Emb)

| ID | Scenario / Input | Route / Decision | Top Candidate (`vec` / `cov`) | LLM / Emb | Latency | `outTok` | Handoff | ผลลัพธ์จริง & ข้อค้นพบ |
|---|---|---|---|---:|---:|---:|:---:|---|
| **AB01** | T1: `ขอคุยกับพนักงาน`<br/>T2: `คุยกับ counter service` | `CONTACT_ADMIN` (`RULE` / `DB`) | — | **0 / 0**<br/>**0 / 0** | **5 ms**<br/>**7 ms** | — | **Yes**<br/>**Yes** | ✅ **FIXED (Phase A)** — ปิดบั๊ก Fake Handoff ขาด 100% |
| **AB02** | *(รอแอดมิน 6 ชม.)* T1: `ครับ`<br/>T2: `ครัค่ะ` | `HANDOFF_WAITING`<br/>`SILENT` (`EXCLUDE`) | — | **0 / 0**<br/>**0 / 0** | **4 ms**<br/>**1 ms** | — | No | ✅ **FIXED (Phase B)** — T1 เตือนว่าแจ้งแอดมินแล้ว / T2 เงียบไม่กวนซ้ำ |
| **AB03** | *(รอแอดมิน 6 ชม.)* `คร่ั` *(typo นอก whitelist)* | `GENERAL_QUESTION` | `[]` | **2 / 1** | 4.2 s | 182 | No | ❌ **FAIL (GAP!)** — หลุด `phatic.ts` → **กลับมาทัก *"สวัสดีค่ะ ยินดีให้บริการค่ะ..."* อีกแล้ว!** |
| **AB04** | T1: `ชำระเงินยังไง` → T2: `โอเคครับ` → T3: `ครับ` | T1: `DIRECT` (0 LLM)<br/>T2: `GENERAL` in-ctx (1 LLM, `EXCLUDE`)<br/>T3: `SILENT` (0 LLM) | T1: `AP:0c6aac65` | 0/0<br/>**1/0**<br/>0/0 | 2 ms<br/>1.2 s<br/>1 ms | —<br/>76<br/>— | No | ✅ **PASS (Phase B ใหม่)** — ตอบรับแบบรู้บริบทและไม่ทำลาย history (T3 เงียบ) |
| **AB05** | *(แอดมินเพิ่งตอบ 1 นาทีก่อน)* T1: `ขอบคุณครับ` / T2: `ขึ้นรถที่ไหน` | T1: `SILENT` / T2: `DIRECT` | T2: `AP:391f3b0a` | 0/0<br/>0/0 | 0 ms<br/>1 ms | — | No | ✅ **PASS** — ไม่แทรกแอดมินตอนขอบคุณ แต่ยังตอบ FAQ จริงได้ |
| **AB06** | `ขอบคุณครับ แล้วจองตั๋วออนไลน์ทางไหนได้บ้าง` | `RAG` (`EMBEDDING`) | `AP:b7cbb023` (`0.7790` / `1.0`) | 1 / 1 | 4.9 s | 743 | No | ✅ **PASS** — ไม่โดน phatic กลืนคำถามจริง ตอบจองตั๋วครบถ้วน |
| **AB07** | `เอากระเป๋าเดินทางใบใหญ่ขึ้นรถได้กี่กิโลครับ` | `RAG` (`EMBEDDING`) | `AP:222918b1` (`0.8057` / `0.70`) + **3 noise** | 1 / 1 | 6.0 s | 686 | No | ✅ **PERSONA FIXED** — คง `ค่ะ` ไม่สลับเพศ (แต่ยังมี noise 3 ชิ้น) |
| **AB08** | `BKS มีบริการส่งพัสดุไหม แล้วเอากระเป๋าขึ้นรถได้กี่กิโลครับ` | `RAG` (`EMBEDDING`) | `AP:c326d049` (`0.7800`), `AP:222918b1` (`0.7386`) | 1 / 1 | 5.1 s | 896 | No | ✅ **PASS** — ตอบครบทั้งพัสดุและสัมภาระใน 1 LLM |
| **AB09** | T1: `รอบรถกรุงเทพไปภูเก็ตออกกี่โมงครับ`<br/>T2: `แล้วสุราษฎร์ธานีล่ะครับ` | T1: `RAG`<br/>T2: Rewrite → `RAG` | T1: `MK:eda8e81d` (`0.8156`)<br/>T2: `MK:67e384d4` (`0.8153`) | 1/1<br/>2/2 | 6.8 s<br/>7.6 s | **1379**<br/>1117 | No | ⚠️ **PASS (Token Risk!)** — ตอบแม่นมาก แต่ T1 `outTok = 1379 / 1500`! |
| **X01** | *(รอแอดมิน 2 ชม.)* `นานจังเลย รออยู่นะ` | `LOW_CONF` → `BUSINESS` → Fallback | `AP:391f3b0a` (`0.6258`), `AP:d1fb0f55` (`0.6604`) | **2 / 1** | **9.7 s** | 758 | Yes | ❌ **FAIL (GAP!)** — ช้า 9.7s, เสีย 2 LLM, ตอบ generic fallback แทนที่จะยืนยันคิวแอดมิน! |
| **X02** | `บนรถมีปลั๊กชาร์จแบตไหม เอากระเป๋าใบใหญ่ขึ้นได้กี่โล แล้วส่งของไปต่างจังหวัดได้ไหมครับ` | `LOW_CONF` → `BUSINESS` | `AP:222918b1`, `AP:20854afe`, `AP:c326d049` | 2 / **2** | 8.9 s | **1247** | No | ⚠️ **PASS (Dead Code Exposed!)** — `questions[]` แยกครบ 3 ข้อ แต่ `standaloneQuery` เหลือแค่ Q1 ทำให้เสีย Emb รอบ 2 ฟรี! |
| **X03** | *(หลังถามเชียงใหม่)* `รอบสุดท้ายกี่โมงคะ` | `LOW_CONF` → Rewrite → `RAG` | `MK:19f476f8` (`0.7833`) | 2 / 2 | 9.0 s | 1158 | No | ✅ **PASS** — Rewrite แม่น ตอบรอบสุดท้าย `20:20` + หมายเหตุ `21:30` |
| **X04** | *(หลังถาม กทม→ภูเก็ต)* `แล้วขากลับล่ะคะ` | `LOW_CONF` → Rewrite → `RAG` | `MK:0abe41d7` (`0.8131`) | 2 / 2 | 10.0 s | **1382** | No | ⚠️ **PASS (Token Risk!)** — สลับทิศเป็น `ภูเก็ต→กทม` แม่นเป๊ะ แต่ `outTok = 1382 / 1500`! |
| **X05** | *(หลัง 30m context หมดอายุ)* `สรุปที่คุยเมื่อกี้ รถออกกี่โมงนะ` | `CLARIFY` (`DATABASE`) | `[]` (`MISSING_USER_INFORMATION`) | 0 / 0 | 9 ms | — | No | ❌ **FAIL (GAP!)** — จำไม่ได้ว่าคุยเรื่องอะไรก่อนหน้าเพราะ Redis TTL 30 นาที |
| **X06** | `มีรถไปหัวหินไหมครับ` *(ไม่มีใน KB)* | `LOW_CONF` → `INSUFFICIENT_CONTEXT` | `AP:76a2c17d` (`0.6806`) | 2 / 1 | 4.6 s | 244 | **Yes** | ✅ **PASS** — ไม่แต่งรอบรถหัวหิน Abstain + ส่งแอดมินจริง |
| **X07** | *(หลัง KB ถาม "ไปที่ไหนเวลากี่โมง")* `ไปเชียงใหม่ตอนเย็นครับ` | `LOW_CONF` → Rewrite → `RAG` | `MK:19f476f8` (`0.7857`) | 2 / 2 | 8.9 s | **1366** | No | ⚠️ **PASS (Token Risk!)** — กรองเฉพาะรอบเย็น `18:10–20:20` แม่น แต่ `outTok = 1366 / 1500`! |

---

## 4. Playbook การรับมือแชทลูกค้าจริง (ครบทุก Use Case แบบ Lean & Sustainable)

ด้านล่างคือสถาปัตยกรรม **Target Better Pipeline** ที่ต่อยอดจาก `product + feat/turn-understanding-ab` โดยออกแบบให้ **แยกชั้นชัดเจน, ขยายได้ข้ามทุกธุรกิจ, และคุมงบ LLM อยู่ที่ 0–2 calls**

```mermaid
flowchart TD
    IN["Incoming Message<br/>(Optional: Redis 1.8s Burst Debounce)"] --> G0["Layer 0: Zero-LLM Deterministic Gate<br/>• Explicit Handoff Keywords (Phase A)<br/>• Expanded Phatic + Thai Typos + Waiting Nudge<br/>• Gibberish / Pure Emoji Guard<br/>• RoomState + TurnMeta (24h)"]
    G0 -- "0 LLM Match" --> FAST["Instant Reply / Silent / Handoff<br/>(0 LLM, 0 Emb)"]
    G0 -- "Needs Processing" --> MEM["Layer 1: Hybrid Memory Loader<br/>• Hot Window: Redis 3-5 turns (30-60m)<br/>• Warm State: TurnMeta 24h (lastAct, lastTopic, lastEntities, waitingForStaff)<br/>• Lazy DB Fallback: only if FOLLOW_UP & Hot empty"]
    MEM --> ROUTE["Layer 2: Adaptive Triage<br/>• Exact DIRECT cache (0 LLM)<br/>• Conditional Interpret Gate (Phase C):<br/>  short/follow-up/after-ASKED/waitingForStaff"]
    ROUTE -- "DIRECT Hit" --> FAST
    ROUTE -- "Clear Standalone Business" --> RET1["Layer 3: Clean Hybrid Retrieval<br/>BM25 + pgvector + RRF + Place Filter<br/>+ Fixed selectContexts (Cov & Dropoff Cutoff)"]
    ROUTE -- "Needs Interpret / Low Conf" --> CLS["Classifier + Decomposer (1 Lightweight LLM)<br/>Inputs: message + hot history + RoomState + TurnMeta<br/>Outputs: turnType (BUSINESS / GENERAL / ACK / WAITING_NUDGE / COMPLAINT / HANDOFF)<br/>+ standaloneQuery + questions[1..3]"]
    CLS -- "ACK / WAITING_NUDGE" --> WAIT["Context-Aware Waiting / Ack Reply<br/>(0 extra LLM or 1 General w/ RoomState)"]
    CLS -- "HANDOFF" --> FAST
    CLS -- "GENERAL" --> GEN["General LLM (1 Call)<br/>✅ Injected with RoomState block!"]
    CLS -- "BUSINESS / COMPLAINT" --> RET2["Parallel Sub-Query Retrieval<br/>If questions.length >= 2 -> parallel search<br/>Deduplicated Pool (max 6 clean docs)<br/>Allow Product RAG on rewrite!"]
    RET1 --> GRD["Layer 4: Grounded Synthesis (1 Call)<br/>maxOutputTokens=2000, adaptive reasoning<br/>Strict evidenceIds + unanswered[] + asksCustomer"]
    RET2 --> GRD
    GRD --> POST["Post-Process & State Update<br/>• Update TurnMeta (lastAct, lastTopic, lastEntities)<br/>• If COMPLAINT or PARTIAL -> forceHandoff=true"]
```

### เจาะลึกวิธีแก้ราย Use Case (8 สถานการณ์จริง)

#### Case 1: ลูกค้ารอแอดมิน แล้วพิมพ์ `ครับ` / `คร่ั` / `ครั่บ` / `นานจังเลย รออยู่นะ` (แก้ `P04`, `AB03`, `X01` ขาด 100%)
- **เป้าหมาย LLM Calls:** **0 LLM** (สำหรับ ack/typo/nudge ที่ชัดเจน) หรือ **1–2 LLM** (สำหรับข้อความยาวที่หลุด fast-path แต่ **ห้ามทัก `"สวัสดีค่ะ มีอะไรให้ช่วย"` เด็ดขาด!**)
- **3 ชั้นป้องกันแบบ Defense-in-Depth (ไม่พึ่ง whitelist อย่างเดียว):**
  1. **ขยาย `phatic.ts` (0 LLM):** เพิ่มกลุ่ม Thai mobile typos (`คร่ั`, `คร่ัะ`, `ครั่`, `ครั่บ`, `ครั้บ`, `ค้ะ`, `คร้า`, `ค่าา`, `คับบ`) + Normalize สระซ้ำ/วรรณยุกต์สลับตำแหน่ง (เช่น สระบน `ั` + วรรณยุกต์ `่` สลับลำดับกัน → map `คร่ั` → `ครับ` ด้วย canonicalizer ไม่ใช่แค่เพิ่ม hardcode ทีละคำ!)
  2. **เพิ่ม `WAITING_NUDGE` pattern เฉพาะตอน `handoffPending === true` (0 LLM):** เช่น `นานจัง`, `รอนาน`, `รออยู่นะ`, `มีใครไหม`, `ตอบหน่อย`, `ยังไม่ตอบเลย`, `แอดมินอยู่ไหม` → ตอบกลับแบบสุภาพยืนยันสถานะคิวทันที (0 LLM, cooldown 3–5 นาทีไม่สแปมซ้ำ) และ trigger bump priority notification ให้แอดมินได้
  3. **ฉีด `[ROOM_STATE]` เข้า BOTH `AiIntentClassifierService` และ `AnswerService.answerGeneral()` (แก้รากเหง้า!):**
     ```text
     [สถานะห้องแชทปัจจุบัน]
     - waitingForStaff: true (ส่งต่อแอดมินไปแล้วเมื่อ 2 ชม. ก่อน)
     - lastAssistantAct: HANDOFF_NOTICE
     - lastTopic: "สอบถามเรื่องคืนเงินตั๋วหาย"
     กฎ: หาก waitingForStaff=true และข้อความลูกค้าเป็นการรับทราบ/พิมพ์สั้นๆ/ทวงถามความคืบหน้า
     ห้ามทักทายเปิดบทสนทนาใหม่ว่า "สวัสดี... มีอะไรให้ช่วย" ให้ยืนยันสั้นๆ ว่าเรื่องอยู่ในคิวแอดมินแล้ว
     ```
     **ผลลัพธ์:** ต่อให้ลูกค้าพิมพ์อะไรแปลกแค่ไหนที่หลุด whitelist (เช่น `"เดี๋ยวรอสักพักนะ"`, `"คร่ั"`, `"นานจัง"`) LLM ก็จะเห็น `waitingForStaff: true` และ **ไม่มีวันเกิดอาการความจำเสื่อมกลับไปทักสวัสดีอีกเลย!**

#### Case 2: ลูกค้าพิมพ์ 2–3 คำถามในแชทเดียว (แก้ `X02` + รองรับ KB 500+ รายการ)
- **เป้าหมาย LLM Calls:** **1 LLM** (ถ้า 2 คำถาม hit ครบใน Pass 1 แบบ `P05`, `AB08`) หรือ **2 LLM** (ถ้า 3 คำถามซ้อนจน Pass 1 ต่ำกว่า `0.75` แบบ `P06`, `X02`) — **0 Extra LLM Calls!**
- **วิธีแก้ที่ยั่งยืน (Wire Up Existing `analysis.questions`):**
  1. ใน [intent-router.service.ts:198-228](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L198-L228) เพิ่มเงื่อนไข:
     - **ถ้า `analysis.questions.length >= 2` (สูงสุด 3):** รัน `Promise.all(questions.map(q => knowledgeRetrievalService.retrieve(q, { recentMessages: [], forceGrounded: true })))` พร้อมกัน (parallel embedding + hybrid search ใช้ latency เท่ากับ 1 รอบ!)
     - รวมผลลัพธ์ด้วย **Round-Robin / Top-2 per sub-question Deduplicated Pool** (เก็บสูงสุด `MAX_MULTI_Q_CONTEXTS = 6` โดยแต่ละ sub-question ได้โควต้าอย่างน้อย 2 เอกสารที่ดีที่สุดของตัวเอง)
     - **ห้ามใช้ `standaloneQuery` ไปทับผลรวมเมื่อ `questions.length >= 2`** (แก้บั๊ก `X02` ที่ `standaloneQuery` ตัด Q2/Q3 ทิ้ง!)
  2. อัปเดต [low-confidence-classifier.prompt.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/low-confidence-classifier.prompt.ts) ให้สั่งชัดเจนว่า: เมื่อลูกค้าถามหลายคำถาม ให้แต่ละข้อใน `questions[]` เป็น **standalone question** ที่ครบบริบทแล้ว (พร้อมชื่อจังหวัด/สินค้าจาก history)
  3. **การันตี Grounding:** Grounded LLM เดิมรองรับ `unanswered[]` + `GROUNDED_PARTIAL` อยู่แล้ว (`P06`) ดังนั้นถ้าถาม 3 ข้อ มีข้อมูล 2 ข้อ ขาด 1 ข้อ ระบบจะตอบ 2 ข้อ + แจ้งส่งต่อแอดมินเฉพาะข้อที่ขาดโดยอัตโนมัติ

#### Case 3: ลูกค้าถามต่อเนื่องทีละคำถาม (`แล้วภูเก็ตล่ะ`, `รอบสุดท้ายกี่โมง`, `แล้วราคาเท่าไหร่`)
- **เป้าหมาย LLM Calls:** **2 LLM** (1 Classifier/Rewriter + 1 Grounded) — และ **1 LLM** สำหรับคำถามที่ชัดเจนในตัวเอง (Adaptive Routing: ใช้ Rewrite เฉพาะ ~20–30% ของเทิร์นที่พึ่งบริบทจริง!)
- **วิธีแก้ที่ยั่งยืน (Rebase Phase C จาก `feat/turn-understanding-c` บน `feat/turn-understanding-ab`):**
  1. ใช้ **Conditional Rewrite Gate (`needsInterpretation`)**: เช็กก่อนตัดสิน `RAG` ว่า:
     - ข้อความสั้น (`<= 35` ตัวอักษร) และมีประวัติสนทนา หรือ
     - มีคำเชื่อม/อ้างอิง (`แล้ว...ล่ะ`, `อันนี้`, `ขากลับ`, `รอบสุดท้าย`, `เท่าไหร่`, `กี่โมง`) หรือ
     - `TurnMeta.lastAssistantAct === 'ASKED'` (บอทเพิ่งถามลูกค้ากลับ เช่น `MK:6a464388` `"สนใจเดินทางไปที่ไหนเวลากี่โมงคะ"`)
     ถ้าเข้าเงื่อนไข → ส่ง Classifier Rewrite ก่อน **แม้ Pass 1 จะบังเอิญได้ `vectorSim >= 0.75`** (ปิดช่องโหว่ False-Confident RAG!)
  2. แก้ [intent-router.service.ts:208](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/intent/intent-router.service.ts#L208): อนุญาตให้ re-retrieval ใช้ Product RAG ได้ (`disableProduct: false` เมื่อ tenant เปิด Product mode) เพื่อไม่ให้ follow-up เรื่องสินค้า (เช่น *"แล้วสีดำมีไหม"*) พัง
  3. **เพิ่ม `asksCustomer: boolean`** ใน `GROUNDED_JSON_SCHEMA` (หรือ metadata flag `asksCustomer` บน KB rows เช่น `MK:6a464388`) เพื่อบันทึก `TurnMeta.lastAssistantAct = 'ASKED'` ได้แม่นยำ

#### Case 4: ลูกค้าถามย้อนเรื่องเก่าที่คุยไปแล้ว (>3 เทิร์น หรือ >30 นาที — แก้ `X05` & `P10`)
- **เป้าหมาย LLM Calls:** **1–2 LLM** (และ **0 Extra DB Query** ในเทิร์นปกติ!)
- **วิธีแก้แบบ 3-Tier Memory (Hot + Warm + Lazy Cold):**
  1. **Hot Memory (`LoadContextService`):** ขยายจาก `3 turns / 30 min` เป็น **`5 turns (10 messages) / 60 min`** (ต้นทุนเพิ่ม ~150–250 tokens แต่จำบทสนทนาต่อเนื่องได้ดีกว่ามาก)
  2. **Warm Topic Memory (`TurnMetaStore`, TTL 24h — แทบไม่กิน Token!):** เก็บเพิ่มอีก 2 ฟิลด์เล็กๆ ใน Redis `turn-meta` (ไม่ต้องเรียก LLM เพิ่ม — ดึงจาก `parsed.askedAbout` และ `citedTitles` ของ Grounded LLM ที่มีอยู่แล้ว!):
     ```ts
     lastTopic?: string;       // เช่น "ตารางเดินรถหลัก กรุงเทพมหานคร - เชียงใหม่"
     lastUserQuestion?: string; // เช่น "รอบรถกรุงเทพไปเชียงใหม่มีกี่โมงคะ" (truncate <= 120 chars)
     ```
     เวลาลูกค้ากลับมาถามหลังผ่านไป 2 ชม. ว่า `"สรุปที่คุยเมื่อกี้ รถออกกี่โมงนะ"` (`X05`) แม้ Hot Redis หมดอายุแล้ว ระบบยังมี `lastTopic` อยู่ในมือทันที!
  3. **Lazy Cold Fallback (0 DB Read ในเทิร์นปกติ):** เฉพาะเมื่อ `RetrievalQueryPlanner` เจอ `FOLLOW_UP` **และ** Hot History ว่างเปล่า → ค่อย query ข้อความล่าสุด 4–6 ข้อความจากตารางแชทใน DB (`channelMessage` / `lineChatHistory`) มาเติมก่อนส่ง Classifier (แก้ `X05` โดยไม่เพิ่มโหลด DB ในเทิร์นปกติ 99%!)
  4. **แก้ Bug Concatenation (`P10`):** เมื่อข้อความมี explicit entity ใหม่/อ้างถึงเรื่องเก่า (เช่น `"เมื่อกี้ที่ตอบเรื่องเชียงใหม่..."`) ห้ามเอา `lastUser` ของเทิร์นก่อนหน้า (`"กระเป๋า"`) มาแปะหน้า query แบบ blind concatenation — ให้ส่งเข้า Classifier Rewrite เพื่อสร้าง `standaloneQuery` สะอาดๆ แทน

#### Case 5: ลูกค้าพิมพ์ผิดหนัก (`จ่าเงนยงไงคับ`, `คร่ั`) และพิมพ์มั่ว (`asdfghjkl`)
- **เป้าหมาย LLM Calls:** Gibberish = **0 LLM**, Typo phatic = **0 LLM**, Typo business = **2 LLM** (หรือ **1 LLM** ถ้า embedding hit ≥ `0.75`)
- **วิธีแก้:**
  1. **Business Typos (`P07`):** ระบบปัจจุบันทำได้ดีมากอยู่แล้ว (Dense Vector + Classifier แกะ `"จ่าเงนยงไงคับ ละข้นรถท่ไหน"` ออกมาตอบถูก 100%) — แค่เปิด `analysis.questions` ใน Case 2 จะยิ่งแม่นขึ้นอีก
  2. **Phatic Typos (`AB03`):** ใช้ Thai consonant-skeleton / diacritic-order normalizer + ขยาย typo map (`คร่ั` → `ครับ`)
  3. **Deterministic Gibberish Pre-Gate (`P08` → 0 LLM):** ก่อนยิง Embedding ให้เช็กสตริงที่ไม่มีภาษาไทย, ไม่ใช่คำภาษาอังกฤษที่รู้ความหมาย/ไม่มีสระที่เหมาะสม (เช่น keyboard smash `asdfghjkl`, `qwerty`, จุด/สัญลักษณ์ล้วน `???`, `...`) → ตอบ clarify สั้นๆ ทันทีใน **0 LLM, 0 Emb** (และไม่บันทึกทับ `chat:context` เพื่อไม่ให้ประวัติเสีย)

#### Case 6: ลูกค้าหงุดหงิด/เร่ง + ถามคำถามจริง (`P13`)
- **เป้าหมาย LLM Calls:** **2 LLM** (Classifier detect `COMPLAINT` + Grounded ตอบคำถาม)
- **วิธีแก้:** นำ `turnType: 'COMPLAINT'` จาก `docs/turn-understanding-plan.md` (Phase C) มาใช้:
  - ถ้าข้อความมีอารมณ์หงุดหงิด/ต่อว่า **พร้อมคำถามจริง** → **ตอบคำถามให้เสร็จก่อน (ไม่ทิ้งลูกค้าไว้กับ fallback)** แล้วตั้ง **`forceHandoff: true`** เพื่อแจ้งเตือนแอดมินหลังบ้านให้เข้ามาติดตามดูแลต่อ

#### Case 7: ลูกค้าพิมพ์รัวหลายข้อความติดกัน (Rapid-Fire Burst Messages)
- **เป้าหมาย LLM Calls:** รวม 3 บับเบิล (`"รอบรถ"` / `"กรุงเทพ"` / `"เชียงใหม่"`) → เหลือ **1 การประมวลผล (1 LLM)** แทน 3 รอบ!
- **วิธีแก้ (ตาม Industry Standard & Plan Phase E):**
  - **Step 1 (Measure First):** ดึง metrics จาก production log ดูก่อนว่า % ของข้อความที่ส่งติดกันภายใน 3 วินาทีมีกี่ % (ถ้า `< 5%` ยังไม่คุ้มเพิ่ม latency `1.8s` ทุกข้อความ)
  - **Step 2 (Adaptive Debounce):** ถ้า burst สูง (>10%) ใช้ Redis sliding-window debounce (`1.5–2.0s`) เฉพาะข้อความสั้นที่ดูยังไม่จบประโยค (เช่น `< 20` ตัวอักษร และไม่มีเครื่องหมาย/คำถามสมบูรณ์) เพื่อไม่ให้ข้อความคำถามสมบูรณ์ช้าลงโดยไม่จำเป็น

#### Case 8: ลด Noise, ลด Latency และปิดความเสี่ยง `TRUNCATED_OUTPUT` (`selectContexts` + Token Cap)
- **แก้ Bug `selectContexts()` ที่ [knowledge-retrieval.service.ts:444-460](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L444-L460):**
  ```ts
  // เดิม (รั่ว!): item ที่ vectorSim=0.61 + ติดคำว่า "รถ" 1 คำ (cov=0.14) ผ่านเข้าหมด!
  // ใหม่ (Clean Filter สำหรับ selected.length > 0):
  const topVector = rawMetric(selected[0], 'vectorSimilarity');
  const itemVector = rawMetric(item, 'vectorSimilarity');
  const cov = lexicalCoverage(item);

  // 1) ถ้ายอด #1 มี strong vector (>= 0.75) ห้ามดึงตัวที่ vector ต่ำกว่ามากเกิน 0.10 เว้นแต่ coverage สูงจริง (>= 0.50)
  if (topVector >= this.ragMinVectorSimilarity && itemVector > 0 && topVector - itemVector > 0.10 && cov < this.lexicalMinCoverage) {
    continue;
  }
  // 2) ตัวเสริมที่ vector ไม่แรง (< 0.75) ต้องมี lexicalCoverage >= 0.45 หรือ isRelated(selected[0], item) เท่านั้น!
  if (item.metadata?.exactMatch !== true && !strongVector(item) && cov < 0.45 && !isRelated(selected[0], item)) {
    continue;
  }
  ```
  - **ผลลัพธ์ที่คาดว่าจะได้ทันทีบน `P02` / `AB07` / `P09` / `AB09`:**
    - `P02`/`AB07` (`กระเป๋า`): ตัด `จุดขึ้นรถ` (`cov 0.14`), `ตารางเดินรถ` (`cov 0.18`), `Euro 5` (`cov 0.18`) ออกหมด → เหลือแค่ `[TEST] สัมภาระ` **1 เอกสารสะอาดๆ** (`inTok` ลดจาก `~6,200` → `~2,500`, ลดต้นทุน/TTFT ทันที!)
    - `P09`/`AB09` (`เชียงใหม่` / `ภูเก็ต`): ตัด `เชียงราย` (`cov 0.09`), `ขอนแก่น` (`cov 0.09`), `สงขลา` (`cov 0.10`) ออกหมด → เหลือแค่เส้นทางที่ตรงจริง!
    - `P05` / `AB08` (2 คำถาม): ทั้งสองหัวข้อมี `vec >= 0.73` และ `cov = 0.43–0.46` → ยังผ่านเข้ามาครบทั้ง 2 หัวข้อ!
- **เติม `meta.provinces` ให้ `MicroKnowledge` (เปิดใช้งาน `filterByPlace()` ที่เขียนไว้แล้ว!):**
  - แค่ใส่ `{ "provinces": ["กรุงเทพมหานคร", "เชียงใหม่"] }` ลงใน `MicroKnowledge.meta` ของ 9 เส้นทาง (หรือ extract อัตโนมัติตอน save KB) ตัวกรอง `filterByPlace()` ใน [knowledge-places.ts](file:///home/codeine/document/mine/chatbot-agents/src/shared/knowledge/knowledge-places.ts) จะทำงานทันทีโดยแทบไม่ต้องแก้โค้ด!
- **ปิดความเสี่ยง `TRUNCATED_OUTPUT` (สำคัญมาก!):**
  1. เพิ่ม `AI_MAX_OUTPUT_TOKENS` จาก `1500` เป็น **`2000`** (สำหรับ grounded JSON + thinking tokens — เพราะตอนนี้ `AB09t1=1379`, `X04=1382`, `X07=1366` ใกล้ขอบระเบิดแล้ว!)
  2. ลด `reasoningEffort` ใน [answer.service.ts:378](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/answer/answer.service.ts#L378) จาก `'medium'` เป็น **`'low'`** เมื่อเป็น single-question grounded ที่มี `selectedItems.length <= 2` และ `topVector >= 0.78` (จะลด `outTok` ลง 500–700 tokens และลด latency ลง 1.5–2.5 วินาทีต่อคำถาม!)

---

## 5. เทียบกับ 2025–2026 Industry AI RAG Best Practices

| Best Practice (2025–2026) | สิ่งที่ระบบมีอยู่แล้ว | ช่องว่างที่พบ | แนวทางนำมาใช้แบบไม่ Over-Engineer |
|---|---|---|---|
| **Adaptive-RAG ("Triage-and-Route")** — ไม่ส่งทุกเทิร์นเข้า Rewriter (<30% เท่านั้นที่ต้อง rewrite) | ✅ มี `DIRECT` + `RAG (>= 0.75)` ข้าม Classifier อยู่แล้ว | ⚠️ Short follow-up ที่บังเอิญ hit `>= 0.75` ข้าม rewrite | เพิ่ม `needsInterpretation` gate เบาๆ (Phase C) ดักเฉพาะข้อความสั้น/อ้างอิง/หลัง `ASKED` |
| **Conversational State Machine (CSM / Rasa CALM) + HandoffBridge** | ✅ `feat/turn-understanding-ab` มี `TurnMetaStore` + `decidePhatic` | ❌ `roomState` ตาบอดเมื่อหลุด `phatic.ts` (`AB03`, `X01`) | ฉีด `[ROOM_STATE]` เข้า Classifier + General LLM เสมอ + เพิ่ม `WAITING_NUDGE` |
| **Hybrid BM25 + Dense Vector + RRF (`k=60`)** | ✅ ทำได้ดีมากแล้ว (`thai-bm25.ts` + `pgvector` + RRF) | ❌ `selectContexts` ดึง noise + `MicroKnowledge.meta=null` | แก้ coverage & dropoff filter ใน `selectContexts()` + เติม `meta.provinces` |
| **Multi-Question Atomic Decomposition + Parallel Retrieval** | ⚠️ Classifier แตก `questions[]` ไว้แล้ว แต่ไม่ถูกใช้งาน! | ❌ Dead code + `standaloneQuery` ตัด Q2/Q3 ทิ้ง (`X02`) | Wire up `analysis.questions` ยิง `Promise.all` + pool สูงสุด 6 docs (0 extra LLM) |
| **Model Cascading (Tier 1 Tiny Classifier → Tier 2 Grounded)** | ⚠️ ใช้โมเดลเดียวทุกจุด + `reasoningEffort: 'medium'` ทุกครั้ง | ⚠️ เปลือง thinking tokens + latency `4–10s` | ใช้ `reasoningEffort: 'low'` บน easy RAG + แยกตั้งค่าโมเดล Classifier ที่เบา/เร็วกว่าได้ |
| **Selective Cross-Encoder Reranking** | ❌ ยังไม่มี | ยัง **ไม่จำเป็น** ตอน KB < 150 รายการ (RRF + `selectContexts` ที่แก้แล้วเอาอยู่) | เก็บไว้เป็น **P3** เมื่อ KB โตเกิน 200–500 รายการ (rerank เฉพาะ Top 15 → Top 4 เมื่อ `scoreGap` แคบ) |
| **Hierarchical Conversation Memory** | ⚠️ Hot window แค่ 3 turns / 30 min (`X05` พัง) | ❌ ขาด Warm Topic Summary + Lazy DB Fallback | ขยาย Hot เป็น 5 turns/60m + เก็บ `lastTopic` ใน `TurnMeta` (24h) + Lazy DB fallback |
| **Multi-Tenant Prompt Hygiene** | ⚠️ แยก `aiSettings` ต่อ tenant แล้ว | ⚠️ `KNOWLEDGE_RULES` มีกฎเฉพาะรถทัวร์ hardcode อยู่ | ย้ายกฎเฉพาะธุรกิจ (รอบรถ/จังหวัด) ไปไว้ใน `aiSettings` เพื่อ reuse ข้ามทุกธุรกิจ |

---

## 6. แผนการนำไปใช้แบบเป็นลำดับขั้น (Prioritized Sustainable Roadmap)

### P0 — ทำได้ทันที (Quick Wins & Merge Safety — ความเสี่ยงต่ำมาก, ผลลัพธ์สูง)
1. **Merge `feat/turn-understanding-ab` (`ffe741b`) เข้า `product`** (verified 0 conflicts, 0 `tsc` errors) และเปิด `PHATIC_FAST_PATH_ENABLED=true` ใน env
2. **แก้ 3 จุดเล็กก่อน/พร้อม Deploy:**
   - แก้ `booleanFlag()` ใน `turn-understanding.config.ts` ให้ค่าว่าง (`""`) ไม่ throw error ตอน boot
   - ปรับ `AI_MAX_OUTPUT_TOKENS=2000` (ป้องกัน `TRUNCATED_OUTPUT` ที่เกือบชนเพดาน `1382/1500` ใน `AB09`, `X04`, `X07`)
   - ตั้ง `responseStyle.politeParticle: "female"` (หรือ `"ค่ะ/คะ"`) ในแถว active ของ `aiSettings` + เติม `meta.provinces` ใน `MicroKnowledge` ทั้ง 9 เส้นทาง

### P1 — ปิดช่องโหว่ใหญ่ที่พิสูจน์แล้วจาก Live Test (Core Impact สูงสุด)
1. **ปิดอาการ Waiting-Admin ตาบอดขาด 100% (`AB03`, `X01`):**
   - ฉีด `[ROOM_STATE]` (`waitingForStaff`, `lastAssistantAct`, `lastTopic`) เข้าทั้ง `AiIntentClassifierService` และ `AnswerService.answerGeneral()`
   - เพิ่ม Thai diacritic-order normalizer + typos (`คร่ั`, `ครั่บ`, `ค้ะ`, `คร้า`) และ `WAITING_NUDGE` fast-path ใน `phatic.ts` / `phatic-policy.ts`
2. **Wire Up Multi-Question Parallel Retrieval (`X02`):**
   - ใช้ `analysis.questions` (เมื่อ length ≥ 2) ค้นหาขนาน + deduplicated pool สูงสุด 6 docs และไม่ให้ `standaloneQuery` ทับผลรวม
3. **แก้ Noise Bug ใน `selectContexts()` (`P02`, `AB07`, `P09`, `AB09`):**
   - เพิ่ม relative vector dropoff (`> 0.10`) และ `lexicalCoverage >= 0.45` สำหรับเอกสารรองที่ `!strongVector` + ลด `reasoningEffort` เป็น `'low'` บน easy RAG (ลด `inTok` 30–40% และลด latency ลง ~2s)
4. **เพิ่ม Deterministic Gibberish Pre-Gate (`P08`):** ตัดเคส keyboard smash ใน 0 LLM

### P2 — ยกระดับ Multi-Turn Intelligence & Memory
1. **Rebase Phase C (`feat/turn-understanding-c`) บน `feat/turn-understanding-ab`:**
   - เปิดใช้ `needsInterpretation` gate (กัน False-Confident Short Follow-up), `turnType` (`COMPLAINT` → ตอบคำถาม + `forceHandoff: true` แก้ `P13`), และ `asksCustomer` flag (จับ `MK:6a464388` เป็น `ASKED`)
   - เปิด `disableProduct: false` บน Classifier Re-Retrieval เมื่อ tenant เปิดโหมด Product
2. **3-Tier Hybrid Memory (`X05`, `P10`):**
   - ขยาย Hot context เป็น `5 turns / 60 min`, เก็บ `lastTopic` + `lastUserQuestion` ใน `TurnMeta` (TTL 24h), และเพิ่ม Lazy DB History Fallback เฉพาะตอน `FOLLOW_UP` เจอ Hot context ว่าง
   - ย้ายกฎเฉพาะรถทัวร์ออกจาก global `KNOWLEDGE_RULES` ไปไว้ใน `aiSettings`

### P3 — Scale-Up (ทำเมื่อ Production Traffic / KB โตจริง)
1. **Phase D (`PendingClarify`)** สำหรับเคสที่ลูกค้าถามกำกวมจริงๆ แล้วบอทถามกลับแบบมี state
2. **Adaptive Burst Debounce (1.5–2.0s Redis Window)** — วัด % burst message จาก production log ก่อนเปิดใช้
3. **Selective Reranker** (เช่น BGE/Cohere/Cross-Encoder) — เพิ่มเมื่อจำนวน KB ต่อ tenant โตเกิน 200–500 รายการและ `scoreGap` เริ่มแคบ
4. **Regression Eval Suite อัตโนมัติ:** นำ 29 scenarios จากการทดสอบครั้งนี้ไปทำเป็น Automated Eval Suite สำหรับรันตรวจก่อน merge ทุกครั้งที่แตะ `retrieval`, `intent-router`, หรือ `prompt`

---

*จัดทำจากการตรวจสอบโค้ดจริงทุกบรรทัดใน [src/modules/chatbot/](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/) และ [src/modules/knowledge/](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/) ร่วมกับผลการทดสอบ Live LLM จำนวน 41/50 calls โดยไม่มีการแก้ไขซอร์สโค้ดใน repository*
