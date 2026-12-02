# แผนสถานะห้องแชท (Room Status + Sales Stage)

> เขียนเมื่อ 2026-12-01 บน branch `understanding` · ตรวจโค้ดแล้ว (backend `chatbot-agents`, dashboard `chatbot-dashboard (Copy)` @ `newUi`)
> สถานะ: **แผน ยังไม่ได้ทำ** · ทุก Phase อยู่หลัง flag ปิดเป็นค่าเริ่มต้น

## 0. สรุปสั้น (อ่านแค่ส่วนนี้ก็พอ)

ปัญหาตอนนี้: ห้องมีแค่ `open` / `waiting_admin` + `unreadCount` แอดมินจึงตอบไม่ได้ว่า
"แชทนี้จบหรือยัง" และ "ลูกค้าคนนี้ซื้อแล้วหรือยัง" เพราะเอาสองคำถามนี้มาอัดไว้ในช่องเดียว (หรือไม่มีช่องเลย)

ข้อเสนอ: **แยกเป็น 2 แกน แสดงคนละแบบ ไม่ปนกัน**

| แกน | ตอบคำถาม | ค่า | ใครเปลี่ยน | แสดงบน UI เป็น |
|---|---|---|---|---|
| **A. สถานะงาน** (`status`) | "ตอนนี้ใครต้องทำอะไรกับห้องนี้" | บอทดูแล · รอแอดมิน · แอดมินดูแล · ปิดแล้ว | ระบบเป็นหลัก (เหมือนตอนนี้) + ปุ่ม "ปิดเคส" | **แท็บ** ของ inbox + badge |
| **B. สถานะการขาย** (`salesStage`) | "ลูกค้าคนนี้อยู่ตรงไหนของการซื้อ" | ทั่วไป · สนใจ · กำลังจอง · ซื้อแล้ว · ไม่ซื้อ | keyword/สัญญาณจากบอท (**เลื่อนขึ้นได้อย่างเดียว**) + แอดมิน | **สี** (แถบซ้ายของการ์ด + chip) พร้อมข้อความเสมอ |

สองแกนนี้เชื่อมกันจุดเดียว: **ตอนกด "ปิดเคส" แอดมินต้องเลือกผลลัพธ์** (ขายได้ / ไม่ซื้อ / แค่ถามข้อมูล)
นี่คือวิธีที่ระบบจะรู้ได้จริงว่า "ปิดการขายแล้ว" โดยไม่ต้องเดาจาก message count

ทำไมไม่ใช้สีเดียวแทนทุกอย่าง: ห้องที่ "ซื้อแล้ว" ก็ยังอาจ "รอแอดมิน" ได้ (ถามเรื่องเปลี่ยนรอบ)
และห้อง "ทั่วไป" ก็ "ปิดแล้ว" ได้ ถ้าใช้สถานะเดียว ข้อมูลอย่างใดอย่างหนึ่งจะหายทุกครั้งที่เปลี่ยน
เครื่องมือแชทเชิงพาณิชย์ก็แยกแบบนี้ เช่น respond.io แยก Lifecycle stage ออกจาก open/closed
และมีผู้ใช้ร้องว่า open/closed อย่างเดียวไม่พอสำหรับจัดการ lead (ดูแหล่งอ้างอิง)

---

## 1. ของเดิม (ตรวจกับโค้ดแล้ว)

| ที่ | สิ่งที่มี |
|---|---|
| `lineConversation` (`prisma/schema.prisma`) | `status String @default("open")`, `unreadCount`, `lastMessage*`, `importedAt`; 1 ห้องต่อ 1 `lineMember` (unique) |
| `channelConversations` (`prisma/models/channel/channel.prisma`) | `status` (`open \| waiting_admin`), `unreadCount`, `activeTurnId` (room lock); 1 ห้องต่อ 1 contact (unique) |
| เปลี่ยนเป็น `waiting_admin` | `UserSessionService.requestAdmin` → `LineHandoffHandler` / `ChannelHandoffHandler` (`where status != waiting_admin`, แจ้งเตือนเฉพาะตอนเปลี่ยนจริง) |
| กลับเป็น `open` | แอดมินส่งข้อความ (`sendAdminMessage`), `holdBotForAdmin`, `resumeBot` (`line-webhook.service.ts`, `channel-inbox.service.ts`) |
| `done` (ทำแล้ว 2026-12-03) | แอดมินตั้งเองด้วย `PATCH …/:id/status {status: open\|done}`; นอกนั้นทำงานเหมือน `open` ทุกอย่าง (บอทตอบเอง). ลูกค้าทักใหม่ → `open`, ลูกค้าขอแอดมิน → `waiting_admin`; แอดมินตอบ / admin-hold / resume-bot ไม่เปลี่ยน `done`. ค่าคงที่ `src/shared/inbox/room-status.ts` (ยังไม่มีการเลือกผลลัพธ์ตอนปิดเคสตามแผนแกน B) |
| รายการห้อง | `pageInboxRooms` (`src/shared/inbox/inbox-page.ts`): กลุ่ม waiting ขึ้นก่อน แล้วเรียง `lastMessageAt` (`order=newest\|oldest`); filter `status: waiting_admin \| open`, `unread`, `q`. หน้าแชท dashboard ใช้ `GET /api/admin/inbox/conversations?channel=all\|line\|facebook` (`src/modules/channels/inbox/`) ที่รวม LINE + Facebook เป็นรายการเดียวด้วย cursor เดียว |
| ตัวนับแท็บ | `GET /api/admin/inbox/conversations/counts` → `{ allChannels, lineChannels, facebookChannels }` แต่ละตัว `{ all, unread, status: { waitingAdmin, open } }` |
| สถานะบอท (mute) | Redis `chat:control:{userId}` = ADMIN / PAUSE (ไม่ได้เก็บใน DB, หมดอายุเอง) |
| Dashboard | `AppRoomList.tsx`, `LineChat.tsx`, `CustomerPanel.tsx`, `BotModeSelect.tsx` เช็ก `status === "waiting_admin"` ตรง ๆ |
| สิ่งที่ใช้ตัดสินเรื่องการขายได้ | `commerceTurns` (product RAG: plan/retrieval เป็น FOUND หรือไม่), `decisionLogs` (`intent`, `action`, `handoffRequested`), preset `transport` + `products/slots/slot-availability.ts` (ที่นั่ง/`reserved`) **แต่ยังไม่มีระบบ order / การจองจริง** |

จุดอ่อนที่ต้องแก้:
1. **ไม่มีสถานะ "จบ"** ห้องที่คุยเสร็จแล้วกับห้องที่บอทกำลังคุยอยู่มีค่าเดียวกันคือ `open`
2. **หลังแอดมินตอบ ห้องกลับเป็น `open` ทันที** จึงไม่รู้ว่าแอดมินยังรับผิดชอบเคสนี้อยู่ไหม
3. **ไม่มีข้อมูลการขายเลย** ทั้งในห้องและใน `Customer`
4. ทั้ง `status` เป็น `String` ไม่มี CHECK ใส่ค่าอะไรก็ได้ (ต้องคุมด้วย const + CHECK constraint ตอนขยาย)

---

## 2. แกน A: สถานะงาน (ขยาย `status` เดิม)

### 2.1 ค่า

| ค่า | ชื่อบน UI | ความหมาย (ประโยคเดียวที่แอดมินต้องจำ) | เข้าสถานะเมื่อ |
|---|---|---|---|
| `open` | **บอทดูแล** | บอทตอบอยู่ ไม่ต้องทำอะไร | ข้อความใหม่เข้าห้องที่ `closed`, `resumeBot` |
| `waiting_admin` | **รอแอดมิน** | ลูกค้ารอคน **ต้องตอบ** | `requestAdmin` (เหมือนเดิมทุกอย่าง) |
| `admin_handling` | **แอดมินดูแล** | แอดมินรับเคสแล้ว ยังไม่จบ | แอดมินส่งข้อความ / `holdBotForAdmin` (แทนที่การกลับเป็น `open` ในวันนี้) |
| `closed` | **ปิดแล้ว** | จบเคส ไม่ต้องดูอีก | แอดมินกด "ปิดเคส", หรือระบบปิดอัตโนมัติเมื่อเงียบ (2.3) |

ไม่ทำค่า "เงียบ / ค้าง" เป็นสถานะใน DB ให้**คำนวณตอนแสดง** จาก `lastMessageAt` + ใครพูดคนสุดท้าย
(เก็บเป็นสถานะจะต้องมี job คอยอัปเดตทุกห้อง และจะเพี้ยนเมื่อ job ช้า)

### 2.2 Transition (ทั้งหมด ไม่มีเส้นอื่น)

```
                 requestAdmin                 แอดมินส่งข้อความ / hold
   ┌──────────┐ ─────────────▶ ┌──────────────┐ ───────────────▶ ┌────────────────┐
   │  open    │                │ waiting_admin│                  │ admin_handling │
   │ บอทดูแล  │ ◀───────────── └──────────────┘ ◀─────────────── └────────────────┘
   └──────────┘   resumeBot          ▲          requestAdmin อีกครั้ง   │   │
        ▲  │                         │          (ลูกค้าขอคนอีก)         │   │ resumeBot
        │  │ เงียบเกิน N ชม.          │ requestAdmin                   │   ▼
        │  ▼                         │                               │  open
   ┌──────────┐ ◀─────── ปิดเคส (เลือกผลลัพธ์) ──────────────────────────┘
   │  closed  │ ◀─────── เงียบเกิน M ชม. (เฉพาะ admin_handling)
   │ ปิดแล้ว  │
   └──────────┘ ── ข้อความใหม่จากลูกค้า ──▶ open (เปิดรอบใหม่)
```

กติกา:
- `waiting_admin` **ห้ามปิดอัตโนมัติ** ไม่งั้นคำขอของลูกค้าจะหายจากคิว (ปิดได้ด้วยมือเท่านั้น และต้องเลือกผลลัพธ์)
- ข้อความใหม่เข้าห้อง `closed` → `open` + เริ่ม "รอบใหม่" (`caseOpenedAt = now`) ไม่ลบประวัติ
- ทุก transition เขียนผ่าน **ฟังก์ชันเดียว** `RoomStatusService.transition(room, to, reason)`
  ซึ่งเป็น conditional `updateMany({ where: { id, status: { in: allowedFrom } } })` แบบเดียวกับ handoff ตอนนี้
  (race-safe, idempotent, ไม่ต้อง lock เพิ่ม)
- สถานะงาน ≠ สถานะบอท (mute) ห้ามอนุมานกัน (ตรงกับกฎ §13.10) เช่น `admin_handling` ไม่ได้แปลว่าบอทเงียบ
  ระยะเวลา mute ยังเป็นของ Redis เหมือนเดิม

### 2.3 ปิดอัตโนมัติ (sweep)

job ทุก 10 นาที (ใช้ pattern เดียวกับ recovery sweep ที่มีอยู่) ทีละ ≤200 ห้อง:
- `open` และ `lastMessageAt < now − ROOM_AUTO_CLOSE_OPEN_HOURS` (ค่าเริ่ม 24) → `closed`, reason `AUTO_INACTIVE`
- `admin_handling` และเงียบเกิน `ROOM_AUTO_CLOSE_HANDLING_HOURS` (ค่าเริ่ม 72) → `closed`, reason `AUTO_INACTIVE`, ผลลัพธ์ = `UNKNOWN`
- ไม่แตะ `waiting_admin`
- ห้องที่สร้างจาก LINE chat import (`importedAt` มีค่า และไม่มีข้อความใหม่) → `closed` ตั้งแต่ตอน import

ทำไมต้องมี: Zendesk ใช้หลักเดียวกัน (Solved → Closed อัตโนมัติหลังเวลาที่ตั้งไว้)
ส่วน respond.io ใช้ inactivity timer ปิดแชทที่ลูกค้าไม่ตอบ (ดูแหล่งอ้างอิง)

---

## 3. แกน B: สถานะการขาย (`salesStage`) ใหม่

### 3.1 ค่าและสี

| ค่า | ชื่อบน UI | สี (ข้อเสนอ) | ความหมาย | ใครตั้งได้ |
|---|---|---|---|---|
| `NONE` | ทั่วไป | เทา | ยังไม่มีสัญญาณซื้อ (ถามทั่วไป, ทักทาย) | ค่าเริ่ม |
| `INTERESTED` | สนใจ | เหลือง | ถามราคา / รอบ / ที่ว่าง / สินค้าตัวไหนชัดเจน | ระบบ + แอดมิน |
| `BOOKING` | กำลังจอง | ส้ม | ขอจอง, ให้ชื่อ-วันเดินทาง-จำนวนคน, ถามวิธีโอน, ส่งสลิป | ระบบ + แอดมิน |
| `WON` | ซื้อแล้ว | เขียว | ปิดการขายแล้ว | **แอดมินเท่านั้น** (ภายหลัง: ระบบ order) |
| `LOST` | ไม่ซื้อ | แดง | ตัดสินแล้วว่าไม่ซื้อ / ยกเลิก | **แอดมินเท่านั้น** |

> **ข้อเสนอเรื่องสีต่างจากที่คิดไว้เดิมเล็กน้อย** (ต้องตัดสินใจ ดู §8):
> เดิมคิดไว้ว่า เขียว = มีโอกาสซื้อ, เหลือง = ตัดสินใจซื้อ, แดง = ไม่ซื้อ / ลูกค้าธรรมดา
> แนะนำให้ปรับเป็นตามตารางด้านบน เพราะ
> 1. **เขียว = สำเร็จ** เป็นความหมายที่คนส่วนใหญ่เข้าใจทันที (สีเขียวแปลว่าเสร็จ/ผ่าน) ถ้าเขียวคือ "สนใจ" แอดมินจะเข้าใจผิดว่าขายได้แล้ว
> 2. **"ไม่ซื้อ" กับ "ลูกค้าธรรมดา" ต้องแยกกัน** อันแรกคือ *รู้แล้ว* ว่าไม่ซื้อ อันหลังคือ *ยังไม่รู้* ถ้าใช้สีเดียวกัน รายงาน conversion จะผิด
> 3. ส้ม/เหลืองไล่ความร้อน (เหลือง < ส้ม) ทำให้รู้ว่าห้องไหนควรรีบตาม
> 4. **ห้ามสื่อความด้วยสีอย่างเดียว** ต้องมีคำกำกับทุกครั้ง (คนตาบอดสีแดง-เขียวมีไม่น้อย และจอแต่ละเครื่องแสดงสีไม่เหมือนกัน)
> 5. badge "รอแอดมิน" ที่มีอยู่ตอนนี้ไม่ควรเป็นสีแดงซ้ำกับ `LOST` (เปลี่ยน badge รอแอดมินเป็นจุดสีน้ำเงิน/ม่วง หรือไอคอน 🔔)

### 3.2 กติกาการเปลี่ยน (สำคัญที่สุดของแกนนี้)

1. **ระบบเลื่อนขึ้นได้อย่างเดียว**: `NONE → INTERESTED → BOOKING` ห้ามลดอัตโนมัติ
   (ลูกค้าที่พิมพ์ "จอง" แล้วพิมพ์ "ขอบคุณครับ" ต้องยังเป็น BOOKING)
2. **`WON` / `LOST` มาจากคนเท่านั้น** (หรือจากระบบ order ในอนาคต) เพราะ keyword ไม่มีทางรู้ว่าเงินเข้าจริง
3. **แอดมินแก้ได้ทุกค่า ทุกเวลา** และค่าที่แอดมินตั้งจะ**ล็อกไม่ให้ระบบเลื่อน**จนกว่าจะเริ่มรอบใหม่ (manual override ชนะเสมอ)
4. **เริ่มรอบใหม่** (ห้อง `closed` → `open` เพราะมีข้อความใหม่): `salesStage` กลับเป็น `NONE`
   แต่เก็บผลรอบก่อนไว้ใน `lastOutcome` + ประวัติ event ทำให้ UI แสดงได้ว่า "ลูกค้าเก่า · เคยซื้อ 2 ครั้ง"
5. **ทุกการเปลี่ยนต้องมีเหตุผลที่คนอ่านเข้าใจ** เช่น `พิมพ์ "จองตั๋ว" · 14:02 · อัตโนมัติ`
   แอดมินต้องตอบได้เสมอว่า "ทำไมห้องนี้เป็นสีส้ม" ถ้าตอบไม่ได้ แอดมินจะเลิกเชื่อสี

### 3.3 สัญญาณที่ใช้ (Phase 2: 0 LLM)

| สัญญาณ | เลื่อนเป็น | แหล่ง |
|---|---|---|
| keyword กลุ่ม "สนใจ": ราคา, กี่บาท, ว่างไหม, รอบกี่โมง, มีที่ไหม, เส้นทาง… | `INTERESTED` | ข้อความเข้า (ตาราง rule §4.3) |
| keyword กลุ่ม "จอง": จอง, จองตั๋ว, ขอจอง, ซื้อ, สั่ง, โอนยังไง, เลขบัญชี, ชำระ… | `BOOKING` | ข้อความเข้า |
| product RAG ได้ `FOUND` | `INTERESTED` | `commerceTurns.retrieval` ของเทิร์นนั้น |
| ลูกค้าส่งรูปขณะห้องเป็น `BOOKING` (อาจเป็นสลิป) | คง `BOOKING` + ติดธง "อาจมีสลิป" | `ChatTurn.kind = image` (ไม่เรียก LLM เพิ่ม) |

กันคำปฏิเสธ: ถ้าข้อความมี "ไม่", "ยกเลิก", "ไม่เอา", "ยังไม่" อยู่หน้า keyword ภายใน 2 token (ใช้ `Intl.Segmenter` ตัวเดียวกับ `thai-bm25.ts`)
**ไม่เลื่อน** และไม่ลดด้วย (เพราะ "ยกเลิก" อาจหมายถึง LOST ซึ่งเป็นสิทธิ์แอดมิน) แต่ให้ติดธง "ลูกค้าพูดถึงการยกเลิก" ให้แอดมินดู

Phase 4 (ทางเลือก ปิดไว้): ให้ classifier/planner ที่เรียกอยู่แล้วคืน `buyingSignal` มาด้วยในการเรียกเดิม (**ไม่เพิ่มจำนวนการเรียก LLM**, ดู F10)
ห้ามเพิ่ม LLM call ใหม่เพื่อเดาสถานะการขายอย่างเดียว

---

## 4. Data model

### 4.1 คอลัมน์ใหม่ (เพิ่มให้ทั้ง `lineConversation` และ `channelConversations` เหมือนกันทุกตัว)

```prisma
  /// open | waiting_admin | admin_handling | closed   (CHECK constraint)
  status          String    @default("open") @db.VarChar(20)   // มีอยู่แล้ว, LINE ต้องเพิ่ม VarChar
  statusChangedAt DateTime  @default(now())
  /// เริ่มรอบการคุยปัจจุบัน (เปลี่ยนเมื่อ closed → open)
  caseOpenedAt    DateTime  @default(now())
  closedAt        DateTime?
  closedBy        String?   @db.Uuid          // adminId; null = ระบบ
  /// NONE | INTERESTED | BOOKING | WON | LOST   (CHECK constraint)
  salesStage      String    @default("NONE") @db.VarChar(20)
  salesStageAt    DateTime?
  /// RULE | PRODUCT | ADMIN  ; ADMIN = ล็อกไม่ให้ระบบเลื่อนในรอบนี้
  salesStageSource String?  @db.VarChar(20)
  /// ผลลัพธ์ตอนปิดรอบล่าสุด: WON | LOST | INFO_ONLY | UNKNOWN
  lastOutcome     String?   @db.VarChar(20)
  lastCustomerMessageAt DateTime?             // ใช้คำนวณ "เงียบ/ค้าง" และ sweep

  @@index([status, lastMessageAt])
  @@index([salesStage, lastMessageAt])
```

เก็บที่ห้อง ไม่ใช่ที่ `Customer` เพราะ (1) ห้องเป็น 1:1 กับลูกค้าต่อช่องทางอยู่แล้ว (2) contact ส่วนใหญ่ยังไม่มี `customerId`
ถ้าวันหนึ่งรวมลูกค้าข้ามช่องทาง ค่อยยกขึ้นไปที่ `Customer` โดยคำนวณจาก event (§4.2) ได้เลย ไม่ต้อง migrate ข้อมูลเดิม

### 4.2 ตาราง event ใหม่ `conversationStatusEvents` (ประวัติ + เหตุผล + รายงาน)

```prisma
model ConversationStatusEvent {
  id                    String   @id @default(uuid()) @db.Uuid
  companyId             String   @db.Uuid
  /// owner XOR แบบเดียวกับ commerceTurns
  lineConversationId    String?  @db.Uuid
  channelConversationId String?  @db.Uuid
  axis       String   @db.VarChar(10)   // STATUS | SALES
  fromValue  String?  @db.VarChar(20)
  toValue    String   @db.VarChar(20)
  source     String   @db.VarChar(20)   // SYSTEM | RULE | PRODUCT | ADMIN | SWEEP
  reason     String   @db.VarChar(200)  // ข้อความที่แสดงให้แอดมินอ่าน, ห้ามมี PII
  matchedRuleId String? @db.Uuid
  eventId    String?  @db.VarChar(255)  // turnId ที่ทำให้เปลี่ยน (idempotency)
  actorId    String?  @db.Uuid          // adminId
  createdAt  DateTime @default(now())

  @@unique([eventId, axis])             // replay ของเทิร์นเดิมไม่เขียนซ้ำ
  @@index([lineConversationId, createdAt])
  @@index([channelConversationId, createdAt])
  @@index([companyId, axis, toValue, createdAt])
  @@map("conversationStatusEvents")
}
```

- `reason` เก็บแค่ keyword ที่ match (เช่น `"จองตั๋ว"`) **ไม่เก็บข้อความเต็มของลูกค้า** (กันปัญหา PII แบบ F8)
- ใช้ retention ตาม `DECISION_LOG_RETENTION_DAYS` หรือ env ใหม่

### 4.3 ตาราง rule `salesSignalRules` (แอดมินแก้ได้ ไม่ต้อง deploy)

```prisma
model SalesSignalRule {
  id        String  @id @default(uuid()) @db.Uuid
  companyId String  @db.Uuid
  stage     String  @db.VarChar(20)   // INTERESTED | BOOKING
  phrase    String  @db.VarChar(100)  // normalize แล้ว (NFC, lower, ตัดวรรณยุกต์ซ้ำ/ช่องว่าง)
  enabled   Boolean @default(true)
  createdBy String? @db.Uuid
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([companyId, stage, phrase])
  @@map("salesSignalRules")
}
```

- seed ค่าเริ่มตาม preset ของบริษัท (`transport` = จอง/ตั๋ว/รอบ/ที่นั่ง; `ECOMMERCE` = สั่ง/ซื้อ/ตะกร้า…) ไว้ใน `products/attributes/presets/*` ข้าง lexicon เดิม
- cache ในหน่วยความจำ + reload ผ่าน Redis pub/sub แบบเดียวกับ `AnswerPatternCacheService` (`knowledge:changed` → ใช้ channel ใหม่ `sales-rules:changed`)
- matcher เป็น pure function `matchSalesSignal(text, rules) → { stage, phrase } | null` (ไม่มี I/O, test ง่าย)

---

## 5. Backend: จุดที่ต้องแก้

| # | งาน | ไฟล์ |
|---|---|---|
| B1 | const + type กลาง `ROOM_STATUS`, `SALES_STAGE`, `CASE_OUTCOME` + migration + CHECK constraint | `src/shared/contracts/room-status.ts` (ใหม่), `prisma/...` |
| B2 | `RoomStatusService` (`transition`, `setSalesStage`, `closeCase`, `reopen`) ทั้ง LINE และ channel ผ่าน adapter เดียว เขียนห้อง + event ใน tx เดียว | `src/modules/conversation/room-status/` (ใหม่) |
| B3 | handoff: เขียน `waiting_admin` ผ่าน B2 (`from: open/admin_handling/closed`) logic แจ้งเตือนแอดมินเหมือนเดิม | `line-handoff.handler.ts`, `channel-handoff.handler.ts` |
| B4 | แอดมินส่งข้อความ / `holdBotForAdmin`: `waiting_admin\|open\|closed → admin_handling` (แทน `→ open`) | `line-webhook.service.ts`, `channel-inbox.service.ts` |
| B5 | inbound save: ถ้าห้อง `closed` → `open` + `caseOpenedAt`, reset `salesStage` (ทำใน update เดียวกับ `unreadCount+1`) อัปเดต `lastCustomerMessageAt` | `line-channel.adapter.ts` (`saveIncomingEvent`), `channel-inbound.service.ts` |
| B6 | `SalesSignalObserver.observe(turn, result)` เรียกใน `MessageProcessorService` **หลัง** `saveReply` แบบ best-effort (error = warn แล้วกลืน แบบเดียวกับ `DecisionLogService.save`) ไม่บล็อกการตอบ ไม่อยู่ใน tx เดียวกับ LLM ทำงานตอน mute ด้วย (ข้อความยังเข้า) **ข้ามตอน replay** (`findDelivery` เจอแล้ว) และ unique `(eventId, axis)` กันซ้ำอีกชั้น | `conversation/message/message-processor.service.ts` |
| B7 | sweep ปิดอัตโนมัติ (§2.3) + flag | `room-status/room-auto-close.job.ts` |
| B8 | API แอดมิน: `PATCH .../conversations/:id/status` `{ action: 'close', outcome }` / `PATCH .../:id/sales-stage` `{ stage }` / `GET .../:id/status-events` | LINE + channel inbox controllers |
| B9 | list/count: filter `status` (ทั้ง 4 ค่า + `active` = ทุกอย่างยกเว้น closed), `salesStage[]`; count คืน `{ all, unread, waitingAdmin, adminHandling, open, closed, bySalesStage }` **คงฟิลด์เดิมไว้** | `inbox-page.ts`, `line-webhook.service.ts`, `channel-inbox.service.ts` |
| B10 | `decisionTrace.note('salesStage', …)` เมื่อเลื่อน เพื่อให้ debug ได้ว่าเทิร์นไหนทำให้เปลี่ยน | B6 |

Backward compatibility (ต้องไม่พัง):
- ทุกที่ที่เช็ก `status === 'waiting_admin'` / `!= 'waiting_admin'` ยังถูกต้อง เพราะค่า `waiting_admin` ไม่เปลี่ยน
- `handoffPending` (B3 ของ turn-understanding) อ่านจาก `waiting_admin` เหมือนเดิม
- dashboard เก่าที่เจอค่า `admin_handling` / `closed` จะแสดงเป็นห้องปกติ (เพราะเช็กแค่ waiting) **ไม่พัง** deploy backend ก่อน frontend ได้
- zod `status` ใน query ขยาย enum (ค่าเดิมยังใช้ได้)
- `scripts/seed-mock-line-rooms.ts` เพิ่ม mock ทุกสถานะ

---

## 6. Dashboard: ทำให้คนทำงานเข้าใจง่าย

หลักออกแบบ:
1. **แท็บ = สถานะงาน, สี = สถานะการขาย** ไม่สลับบทบาทกัน
2. **ทุกสีมีคำกำกับ** และมี legend ให้กดดูได้
3. **ค่าเริ่มของ inbox ซ่อนห้อง `closed`** แอดมินจะเห็นแค่งานที่ยังไม่จบ (ปัญหาหลักของตอนนี้)
4. **หนึ่งการกระทำหลักต่อห้อง** คือปุ่ม "ปิดเคส" ที่เห็นชัด

### 6.1 Inbox

```
┌ แท็บ ─────────────────────────────────────────────────────────┐
│ ต้องตอบ (3) │ กำลังดูแล (5) │ บอทดูแล (40) │ ปิดแล้ว │ ทั้งหมด │
└───────────────────────────────────────────────────────────────┘
 กรองการขาย: [● สนใจ] [● กำลังจอง] [● ซื้อแล้ว] [● ไม่ซื้อ] [ทั่วไป]

▌คุณเอ           🔔 รอแอดมิน     14:02
▌ส้ม · กำลังจอง   "ขอจองตั๋ว 2 ที่ วันศุกร์"            (2)
──────────────────────────────────────────
▌คุณบี           แอดมินดูแล · เงียบ 5 ชม.   09:10
▌เหลือง · สนใจ    "รอบเช้ามีกี่โมงคะ"
```

- **ต้องตอบ** = `waiting_admin` + ห้อง `admin_handling` ที่ลูกค้าพูดคนสุดท้าย (แอดมินยังไม่ได้ตอบกลับ)
- **กำลังดูแล** = `admin_handling` ที่แอดมินพูดคนสุดท้าย (รอลูกค้า)
- **บอทดูแล** = `open` · **ปิดแล้ว** = `closed`
- แถบสีซ้ายของการ์ด = `salesStage` (+ คำ), badge ขวา = สถานะงาน, "เงียบ X ชม." คำนวณจาก `lastMessageAt`
- เรียงในแท็บ "ต้องตอบ" ตามเวลาที่รอนานสุดก่อน (ไม่ใช่ข้อความล่าสุดก่อน)

### 6.2 แผงลูกค้า (`CustomerPanel.tsx`)

- dropdown สถานะการขาย (เปลี่ยนแล้วเห็นผลทันที, ระบบไม่เลื่อนทับในรอบนี้)
- **"ทำไมเป็นสีนี้"**: 3 event ล่าสุด เช่น `กำลังจอง ← พิมพ์ "จองตั๋ว" · 14:02 · อัตโนมัติ`
- ประวัติรอบก่อน: `ลูกค้าเก่า · ซื้อแล้ว 2 ครั้ง · ล่าสุด 12 พ.ย.`
- ปุ่ม **ปิดเคส** → dialog เลือก 1 จาก 3 (บังคับ):
  `✅ ขายได้ (ซื้อแล้ว)` · `❌ ไม่ซื้อ` · `💬 แค่ถามข้อมูล` (+ หมายเหตุสั้น ไม่บังคับ)
  ผลลัพธ์จะตั้ง `salesStage` (WON/LOST/คงเดิม), `lastOutcome`, และ `status = closed` ใน tx เดียว

### 6.3 คำอธิบายสำหรับแอดมิน (ใส่ใน legend / onboarding ตรง ๆ)

> **แท็บบอกว่าใครต้องทำอะไร สีบอกว่าลูกค้าใกล้ซื้อแค่ไหน**
> 🔔 รอแอดมิน = ลูกค้ารอคุณ · แอดมินดูแล = คุณรับเคสแล้ว · บอทดูแล = ไม่ต้องทำอะไร · ปิดแล้ว = จบเคส
> เทา ทั่วไป → เหลือง สนใจ → ส้ม กำลังจอง → เขียว ซื้อแล้ว / แดง ไม่ซื้อ
> ระบบเปลี่ยนสีให้จากคำที่ลูกค้าพิมพ์ แต่ **"ซื้อแล้ว" และ "ไม่ซื้อ" ต้องกดเองตอนปิดเคส**
> ข้อความใหม่จากลูกค้าในห้องที่ปิดแล้วจะเปิดห้องขึ้นมาใหม่เอง

---

## 7. Phase

| Phase | ขอบเขต | Flag | LLM เพิ่ม | เสร็จเมื่อ |
|---|---|---|---|---|
| **1. สถานะงาน** | B1–B5, B7–B9 (เฉพาะ status), UI แท็บ + ปุ่มปิดเคส + dialog ผลลัพธ์ | `ROOM_LIFECYCLE_ENABLED` | 0 | แอดมินเห็นเฉพาะห้องที่ยังไม่จบ; ปิดเคสแล้วได้ WON/LOST |
| **2. สีการขายจาก keyword** | `salesStage`, event, rules + cache, B6, B10, UI สี + legend + "ทำไมเป็นสีนี้" + หน้าแก้ keyword | `SALES_STAGE_ENABLED` | 0 | ห้องที่พิมพ์ "จองตั๋ว" เป็นสีส้มภายในเทิร์นเดียว พร้อมเหตุผล |
| **3. รายงาน** | funnel ต่อวัน/สัปดาห์จาก `conversationStatusEvents` (NONE→INTERESTED→BOOKING→WON), เวลารอแอดมินเฉลี่ย, ห้องที่ BOOKING แต่เงียบ > 24 ชม. (รายชื่อตามลูกค้า) | — | 0 | มี dashboard conversion |
| **4. (ทางเลือก)** | `buyingSignal` จาก classifier/planner ในการเรียกเดิม; WON อัตโนมัติเมื่อมีระบบ order/การจองที่นั่ง (`reserved`) จริง | `SALES_STAGE_AI_ENABLED` | 0 call ใหม่ | วัด precision ของ keyword vs AI บน log จริงก่อนเปิด |

ลำดับ deploy: migration (คอลัมน์มี default ไม่ล็อกตารางนาน) → backend flag off → backfill
(ห้อง `open` ที่เงียบ > 24 ชม. → `closed` reason `BACKFILL`, ห้อง import → `closed`) → เปิด flag → deploy dashboard

### Test ที่ต้องมี
- unit: transition table (ทุกคู่ from→to ที่อนุญาต/ไม่อนุญาต), `matchSalesSignal` (ภาษาไทยติดกัน, คำปฏิเสธ "ไม่จอง", "ยกเลิกการจอง", emoji, สะกดผิดที่พบบ่อย), monotonic + manual lock
- integration: handoff ซ้ำ 2 ครั้ง → แจ้งเตือน 1 ครั้ง; แอดมินตอบ → `admin_handling`; ข้อความเข้าห้อง closed → open + stage reset; replay event เดิม → event ไม่ซ้ำ; sweep ไม่แตะ `waiting_admin`; App channel (409 BUSY / room lock) ไม่ถูกกระทบ
- ตามกฎ AGENTS.md: matcher ภาษาไทยต้องมีชุดทดสอบภาษาไทย

---

## 8. สิ่งที่เจ้าของโปรเจกต์ต้องตัดสินใจ

1. **สี**: ใช้ข้อเสนอใน §3.1 (เขียว = ซื้อแล้ว) หรือแบบเดิม (เขียว = มีโอกาสซื้อ)?
2. **ปิดอัตโนมัติ**: 24 ชม. (บอทดูแล) / 72 ชม. (แอดมินดูแล) เหมาะกับธุรกิจตั๋วไหม? (ถ้าลูกค้าจองล่วงหน้าหลายวัน อาจต้องยาวขึ้น)
3. **บังคับเลือกผลลัพธ์ตอนปิดเคส** หรือให้ข้ามได้ (= `UNKNOWN`)? แนะนำบังคับ ไม่งั้นรายงานยอดขายใช้ไม่ได้
4. **keyword เริ่มต้น** ของธุรกิจนี้ (ขอรายการคำที่ลูกค้าพิมพ์จริงจาก LINE chat import หรือ decision log 30 วัน)
5. ใครแก้ keyword ได้: ทุก admin หรือเฉพาะ owner/dev?
6. ต้องการ "มอบหมายห้องให้แอดมินคนไหน" (assignee) ด้วยไหม? (นอกขอบเขตแผนนี้ แต่ `admin_handling` + `closedBy` เตรียมไว้ให้ต่อยอดได้)

## 9. ข้อควรระวัง

- Facebook มีหน้าต่างส่งข้อความ 24 ชม. หลังลูกค้าทักล่าสุด ห้อง FB ที่ "กำลังดูแล" แต่เงียบเกิน 24 ชม. อาจตอบไม่ได้แล้ว ควรแสดงเตือนบนการ์ด (ตรวจเงื่อนไขกับเอกสาร Meta ปัจจุบันก่อนทำ)
- keyword ผิดพลาดได้ (เช่น "จองที่จอดรถได้ไหม" ทั้งที่ไม่ได้ซื้อตั๋ว) ยอมรับได้เพราะเลื่อนแค่ถึง BOOKING และแอดมินแก้ได้ แต่**ห้ามใช้ keyword ตั้ง WON**
- อย่าใช้สถานะการขายไปเปลี่ยนพฤติกรรมบอท (เช่น ห้าม mute เพราะเป็น BOOKING) ในแผนนี้ สถานะเป็นข้อมูลสำหรับคนดูเท่านั้น
- ตาราง event โตตามจำนวนเทิร์นที่มีสัญญาณ (ไม่ใช่ทุกเทิร์น) เขียนเฉพาะเมื่อค่าเปลี่ยนจริง

## แหล่งอ้างอิง

- respond.io: Lifecycle stages แยกจากสถานะ open/closed, มี Lost stages, และตั้งเกณฑ์การเลื่อน stage ให้ชัด — https://respond.io/help/workspace-settings/workspace-settings-lifecycle.md
- respond.io: ปิดแชทเมื่อจบงาน / inactivity timer / closing notes — https://respond.io/help/ai-skills/ai-skill-close-conversations.md
- respond.io roadmap: ผู้ใช้บอกว่า open/closed อย่างเดียวไม่พอสำหรับจัดการ lead — https://roadmap.respond.io/feature-request/p/manage-contacts-lifecycle-status
- Zendesk: New / Open / Pending / Solved / Closed และการปิดอัตโนมัติหลัง Solved — https://support.zendesk.com/hc/en-us/articles/8263915942938-About-the-ticket-lifecycle-and-ticket-statuses
- LINE OA Manager มี Follow up / Resolved / pin แต่ยังมอบหมายห้องให้แอดมินแต่ละคนไม่ได้ (บทความจาก vendor อื่น ไม่ใช่เอกสารทางการของ LINE) — https://respond.io/blog/line-customer-service
