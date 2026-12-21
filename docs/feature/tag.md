# แผนออกแบบ Feature: Customer Tag & Analytics Report (`docs/feature/tag.md`)

> 13 ธ.ค. 2026 · ออกแบบบน branch `understanding` พร้อมรองรับ SaaS เต็มรูปแบบ (`IS_SAAS=true/false`)
> ทำงานคู่กับ [docs/multi-setting.md](../multi-setting.md) ผ่าน Feature Flag `features.tag` (`@RequireCompanyFeature('tag')`)
> เป้าหมาย: ติด Tag รายคนได้ทุกช่องทาง (LINE, Facebook, App/Widget และช่องทางในอนาคต), ใส่ค่าอะไรก็ได้ตามธุรกิจ (Label, ข้อความ, ตัวเลข, ตัวเลือก, วันที่ + `meta` เสริม), และ **สรุป/วิเคราะห์เป็น Report ได้เร็ว** เช่น *"กลุ่มลูกค้าช่วงอายุเท่าไร เดินทางไปจังหวัดไหน กี่คน"*

---

## 1. โครงสร้าง "ลูกค้าแต่ละช่องทาง" ในระบบปัจจุบัน (อิง Schema จริง)

จากการตรวจ Prisma schema ปัจจุบัน ลูกค้าที่ทักเข้ามาถูกเก็บแยกเป็น **2 ตารางหลัก** (โดยส่วนใหญ่ยังไม่ได้สมัครสมาชิก จึงยังไม่มี `Customer` row):
1. **ช่องทาง LINE:** `LineMember` (`prisma/schema.prisma:300`) — `id (UUID)`, `lineUserId`, `displayName`, `customerId?`
2. **ช่องทาง Facebook / App / Web Widget (และช่องทางใหม่ในอนาคต เช่น TikTok, Shopee):** `ChannelContact` (`prisma/models/channel/channel.prisma:18`) — `id (UUID)`, `companyId`, `channel (APP | FACEBOOK)`, `externalUserId?`, `displayName`, `customerId?`

**ข้อสรุปสำคัญของการผูก Tag:**
- **ห้ามผูก Tag ไว้ที่ `Customer` อย่างเดียว** เพราะลูกค้าทั่วไปที่ทักมาใน LINE / Facebook / App ส่วนใหญ่ยังไม่มี `Customer`
- **ห้ามใช้ `targetType + targetId` แบบไม่มี Foreign Key** เพราะเมื่อระบบ retention purge ลบ `ChannelContact` (App guest) จะเกิดแถว Tag ขยะ (orphan rows) ค้างใน Report
- **ทางออกที่สะอาดและตรงกับ Pattern ของ `CommerceTurn` ใน repo นี้:** ใช้ **Dual Nullable Foreign Keys** (`lineMemberId?` → `LineMember`, `channelContactId?` → `ChannelContact`) พร้อม `ON DELETE CASCADE` และ DB `CHECK` constraint บังคับให้มีเจ้าของ **อย่างใดอย่างหนึ่งพอดี (XOR)** + เก็บ `channel` (`'LINE' | 'FACEBOOK' | 'APP'`) ไว้กรอง Report ได้ทันที!

---

## 2. ทำไม "ใส่ใน `meta` JSON อย่างเดียว" ถึงไม่พอสำหรับ Report — และโครงสร้าง Hybrid ที่ดีที่สุด

### ปัญหาถ้าเก็บทุกอย่างเป็น Free-Form `meta: Json` อย่างเดียว
- แอดมินคนที่ 1 พิมพ์ `{"age": "28"}`, คนที่ 2 พิมพ์ `{"อายุ": 28}`, คนที่ 3 พิมพ์ `{"province": "กทม."}` vs `"กรุงเทพ"` → **Report นับรวมและจัดช่วงอายุไม่ได้!**
- Query `GROUP BY` หรือ cross-tab (`อายุ × จังหวัด`) บน JSONB หลายแสนแถวจะช้ามากและเขียน index ยาก

### Best Practice (Hybrid: Typed Tag Definition + Indexed Value Columns + Optional `meta` JSONB)
ได้ทั้ง **ความยืดหยุ่น (เพิ่มอะไรก็ได้ตามธุรกิจ)** และ **ความเร็วระดับ SQL Index สำหรับ Report** ในแค่ **2 ตาราง**:

1. **`TagDefinition` (`tagDefinitions`)** — รายการชนิด Tag ที่แต่ละบริษัทสร้างเองได้อิสระ (เช่น ขนส่งสร้าง `age`, `province`, `vip`; คลินิกสร้าง `age`, `service`, `branch`; ร้านเสื้อผ้าสร้าง `size`, `budget`, `lead_tier`)
2. **`ContactTag` (`contactTags`)** — การติด Tag ให้คนใดคนหนึ่ง (LINE / Facebook / App) โดยเก็บ:
   - **คอลัมน์ค่าที่มีชนิดและ Index ชัดเจน:** `valueText`, `valueNormalized`, `valueNumber`, `valueDate` → ใช้ทำ `COUNT`, `SUM`, `AVG`, จัดช่วงอายุ (Histogram), และ Cross-Tab (`อายุ × จังหวัด`) ได้ใน < 20 ms!
   - **คอลัมน์ `meta Json?` เสริม:** เอาไว้เก็บข้อมูลเพิ่มเติมที่ยืดหยุ่นต่อการติด Tag ครั้งนั้นๆ (เช่น `{ note: "ลูกค้าเดินทางช่วงสงกรานต์", sourceMessageId: "...", confidence: 0.91 }`) โดยไม่ทำให้โครงสร้าง Report พัง!

---

## 3. Database Schema (`prisma/models/tag/tag.prisma`)

```prisma
enum TagValueType {
  LABEL   // แท็กป้ายเฉยๆ ไม่มีค่า เช่น VIP, ลูกค้าเก่า, รอโอน
  TEXT    // ข้อความอิสระ เช่น หมายเหตุสั้น, ชื่อรุ่น
  SELECT  // เลือกจากรายการที่ร้านกำหนด (กันพิมพ์ผิด!) เช่น จังหวัดปลายทาง, สาขา
  NUMBER  // ตัวเลข สำหรับจัดช่วง/หาค่าเฉลี่ย เช่น อายุ (age), งบประมาณ (budget)
  DATE    // วันที่ เช่น วันเดินทาง, วันนัดติดตาม
}

enum ContactTagSource {
  ADMIN   // แอดมินติดเองใน Inbox
  RULE    // ติดอัตโนมัติจากกฎ (อนาคต)
  AI      // AI สกัดจากแชท (อนาคต)
  IMPORT  // นำเข้าจาก CSV / Chat Import
}

model TagDefinition {
  id        String   @id @default(uuid()) @db.Uuid
  companyId String   @db.Uuid
  company   Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)

  /// Key ภาษาอังกฤษสั้นๆ สำหรับอ้างอิงใน Report/API เช่น "age", "province", "vip"
  key           String       @db.VarChar(64)
  /// ชื่อแสดงบน UI เช่น "อายุ", "จังหวัดปลายทาง", "ลูกค้า VIP"
  label         String       @db.VarChar(100)
  valueType     TagValueType @default(LABEL)
  /// false = 1 คนมีได้ค่าเดียว (เช่น age); true = 1 คนติดได้หลายค่า (เช่น province หลายจังหวัด)
  allowMultiple Boolean      @default(false)
  color         String       @default("#6366F1") @db.VarChar(20)
  description   String?      @db.VarChar(300)

  /// Config ยืดหยุ่นต่อชนิด Tag:
  /// - SELECT: { options: ["กรุงเทพมหานคร", "ภูเก็ต", "อุบลราชธานี"] }
  /// - NUMBER: { unit: "ปี", buckets: [{ label: "18-24", min: 18, max: 24 }, ...] }
  /// - AI (อนาคต): { autoExtractHint: "สกัดจังหวัดปลายทางที่ลูกค้าสอบถาม" }
  meta Json?

  sortOrder Int      @default(0)
  active    Boolean  @default(true)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  assignments ContactTag[]

  @@unique([companyId, key])
  @@index([companyId, active, sortOrder])
  @@map("tagDefinitions")
}

model ContactTag {
  id        String        @id @default(uuid()) @db.Uuid
  companyId String        @db.Uuid
  company   Company       @relation(fields: [companyId], references: [id], onDelete: Cascade)
  tagId     String        @db.Uuid
  tag       TagDefinition @relation(fields: [tagId], references: [id], onDelete: Cascade)

  /// เจ้าของ Tag: มีอย่างใดอย่างหนึ่งพอดี (บังคับด้วย DB CHECK constraint ใน migration)
  lineMemberId     String?         @db.Uuid
  lineMember       LineMember?     @relation(fields: [lineMemberId], references: [id], onDelete: Cascade)
  channelContactId String?         @db.Uuid
  channelContact   ChannelContact? @relation(fields: [channelContactId], references: [id], onDelete: Cascade)

  /// Denormalized เพื่อกรอง Report รายช่องทางเร็ว: 'LINE' | 'FACEBOOK' | 'APP'
  channel String @db.VarChar(20)

  /// ค่าที่มีชนิดและ Index สำหรับ GROUP BY / Range Bucket / Cross-Tab Report
  valueText       String?   @db.VarChar(200)
  valueNormalized String?   @db.VarChar(200)
  valueNumber     Decimal?  @db.Decimal(18, 4)
  valueDate       DateTime?

  /// ข้อมูลเสริมอิสระต่อการติด Tag ครั้งนี้ (note, sourceMessageId, extra attributes)
  /// หมายเหตุ: ไม่ส่งเข้า LLM Prompt โดยตรงเพื่อกัน Prompt Injection
  meta Json?

  source           ContactTagSource @default(ADMIN)
  createdByAdminId String?          @db.Uuid
  createdAt        DateTime         @default(now())
  updatedAt        DateTime         @updatedAt

  // Indexes ออกแบบมาเพื่อ Inbox และ Analytics Report โดยเฉพาะ:
  @@index([companyId, lineMemberId])
  @@index([companyId, channelContactId])
  @@index([companyId, tagId, valueNormalized])
  @@index([companyId, tagId, valueNumber])
  @@index([companyId, tagId, createdAt])
  @@index([companyId, channel, tagId])
  @@map("contactTags")
}
```

### Constraints เพิ่มเติมใน `migration.sql` (สำคัญมาก — กันข้อมูลพังระดับ DB!)
```sql
-- 1. บังคับว่า ContactTag 1 แถวต้องผูกกับ LineMember หรือ ChannelContact อย่างใดอย่างหนึ่งพอดี (XOR)
ALTER TABLE "contactTags"
  ADD CONSTRAINT "contactTags_owner_xor_chk"
  CHECK (("lineMemberId" IS NOT NULL) <> ("channelContactId" IS NOT NULL));

-- 2. กันติด Tag + ค่าเดิมซ้ำให้คนเดิม (รองรับทั้ง allowMultiple=false และ true)
CREATE UNIQUE INDEX "contactTags_line_unique_val_idx"
  ON "contactTags" ("companyId", "lineMemberId", "tagId", COALESCE("valueNormalized", ''))
  WHERE "lineMemberId" IS NOT NULL;

CREATE UNIQUE INDEX "contactTags_channel_unique_val_idx"
  ON "contactTags" ("companyId", "channelContactId", "tagId", COALESCE("valueNormalized", ''))
  WHERE "channelContactId" IS NOT NULL;
```

*(หมายเหตุ: ถ้า `tag.allowMultiple === false` เช่น `age` — Service จะใช้ `upsert`/แทนที่แถวเดิมของ `(owner, tagId)` ใน transaction เพื่อให้ 1 คนมีอายุแค่ค่าเดียวเสมอ!)*

---

## 4. ระบบ Analytics & Report (ตอบโจทย์ *"ช่วงอายุเท่าไร เดินทางไปจังหวัดไหน"*)

ออกแบบ Report API ให้เป็น **Generic Analytics Engine** ที่ใช้ได้กับทุกธุรกิจ (ไม่ hardcode คำว่า `age` หรือ `province` ในโค้ด!):

### 4.1 Overview Summary (`GET /api/admin/tags/reports/summary`)
- Filter: `channel?` (`ALL | LINE | FACEBOOK | APP`), `from?`, `to?`
- คืนค่า:
  - จำนวน Tag ทั้งหมดที่ใช้งาน, จำนวนลูกค้าที่มี Tag อย่างน้อย 1 อัน (แยกตามช่องทาง)
  - รายการแต่ละ `TagDefinition`: `assignmentCount` (จำนวนครั้งที่ติด) และ `uniqueContacts` (จำนวนคนไม่ซ้ำ)

### 4.2 Single-Tag Breakdown / Histogram (`GET /api/admin/tags/reports/breakdown`)
- Params: `tagKey` (เช่น `province` หรือ `age`), `channel?`, `from?`, `to?`, `buckets?` (สำหรับ `NUMBER`), `limit?` (default 20)
- พฤติกรรมอัตโนมัติตาม `valueType`:
  - **`SELECT` / `TEXT` / `LABEL`:** `GROUP BY valueNormalized` เรียงจากมากไปน้อย พร้อม % ของลูกค้าทั้งหมด
    - ตัวอย่าง `tagKey=province` → `ภูเก็ต: 193 คน (38%)`, `อุบลราชธานี: 128 คน (25%)`, `เชียงใหม่: 115 คน (23%)`
  - **`NUMBER`:** จัดกลุ่มตามช่วง (`buckets` จาก query หรือ default จาก `tagDefinition.meta.buckets` เช่น `<18`, `18-24`, `25-34`, `35-44`, `45+`) + คำนวณ `min`, `max`, `avg`, `uniqueContacts`!
  - **`DATE`:** จัดกลุ่มตาม `day` / `week` / `month`

### 4.3 Cross-Tab Matrix 2 มิติ (`GET /api/admin/tags/reports/crosstab`) — **ตัวเอกสำหรับวิเคราะห์กลุ่มลูกค้า!**
- Params: `rowTagKey` (เช่น `age`), `colTagKey` (เช่น `province`), `rowBuckets?`, `channel?`, `from?`, `to?`, `topCols?` (default 10)
- **หลักการทำงาน (Pure Indexed PostgreSQL Query — เร็วและไม่ต้องมี Data Warehouse):**
  - Join `contactTags r` (ของ `rowTagKey`) กับ `contactTags c` (ของ `colTagKey`) บน `companyId` เดียวกัน และเจ้าของเดียวกัน:
    `(r."lineMemberId" = c."lineMemberId" OR r."channelContactId" = c."channelContactId")`
  - จัดกลุ่มแกนแถว (เช่น ช่วงอายุ `18-24`, `25-34`, `35-44`, `45+`) × แกนคอลัมน์ (Top N จังหวัดปลายทาง) → นับ `COUNT(DISTINCT COALESCE(r."lineMemberId", r."channelContactId"))`!
- **ตัวอย่างผลลัพธ์ JSON (Frontend เอาไปวาด Heatmap / Stacked Bar Chart / Table ได้เลย!):**
  ```json
  {
    "rowTag": { "key": "age", "label": "อายุ", "valueType": "NUMBER" },
    "colTag": { "key": "province", "label": "จังหวัดปลายทาง", "valueType": "SELECT" },
    "columns": ["ภูเก็ต", "อุบลราชธานี", "เชียงใหม่", "อื่นๆ"],
    "rows": [
      { "bucket": "18-24", "total": 87,  "counts": { "ภูเก็ต": 45, "อุบลราชธานี": 12, "เชียงใหม่": 30, "อื่นๆ": 0 } },
      { "bucket": "25-34", "total": 259, "counts": { "ภูเก็ต": 110, "อุบลราชธานี": 64, "เชียงใหม่": 85, "อื่นๆ": 0 } },
      { "bucket": "35-44", "total": 130, "counts": { "ภูเก็ต": 38, "อุบลราชธานี": 52, "เชียงใหม่": 40, "อื่นๆ": 0 } }
    ]
  }
  ```
- **Reuse ได้ทุกธุรกิจ 100%:**
  - ขนส่ง (BKS): `rowTagKey=age` × `colTagKey=province`
  - คลินิก: `rowTagKey=age` × `colTagKey=service` หรือ `branch` × `lead_source`
  - E-Commerce: `rowTagKey=gender` × `colTagKey=category` หรือ `budget` × `channel`

### 4.4 Multi-Tag Contact Filter (สำหรับหน้า Inbox & Marketing Segment)
- `GET /api/admin/tags/contacts?filters=[{"key":"age","min":25,"max":34},{"key":"province","in":["ภูเก็ต"]}]&channel=ALL`
- คืนรายชื่อลูกค้าจากทุกช่องทาง (`LINE` + `FACEBOOK` + `APP`) ที่ตรงเงื่อนไขทั้งหมด พร้อมลิงก์เปิดห้องแชทใน Inbox หรือ Export CSV (สำหรับทำแคมเปญต่อ)

---

## 5. เชื่อมต่อกับ `multi-setting.md` และหน้า Inbox เดิม

### 5.1 Feature Flag Gate (`@RequireCompanyFeature('tag')`)
- ลงทะเบียน `'tag'` ใน `FEATURE_FLAG_REGISTRY` ของ [docs/multi-setting.md](../multi-setting.md) (`defaultEnabled: false`)
- ทุก endpoint ใต้ `/api/admin/tags/*` ติด `@RequireCompanyFeature('tag')` (อ่านจาก L1 RAM cache = 0 DB query)
- หากบริษัทปิดฟีเจอร์ `tag` → หน้า Admin ซ่อนเมนู Tag & Tag Report และ Inbox ไม่โหลด tag (0 overhead สำหรับบริษัทที่ไม่ได้ใช้!)

### 5.2 การแสดงผลและติด Tag ใน Inbox ทุกช่องทาง
- **Unified Contact Target DTO:** ทุก API ติด/ลบ Tag รับ `{ channel: 'LINE' | 'FACEBOOK' | 'APP', contactId: UUID }` (สำหรับ `LINE` ตัว `contactId` คือ `lineMemberId`, สำหรับ `FACEBOOK`/`APP` คือ `channelContactId`) — หน้า Frontend ใช้ Component เดียวกันได้ทุกช่องทาง!
- **Batch Load ในรายการห้องแชท (กัน N+1 Query!):**
  - เวลาโหลดหน้า Inbox 20 ห้อง → ยิง `contactTag.findMany({ where: { companyId, lineMemberId: { in: ids } }, include: { tag: ... } })` แค่ **1 query** แล้ว map กลับเข้าห้องแชทแต่ละห้อง
- **Unified `ContactTagService` Endpoints:**
  - `GET / POST / PATCH / DELETE /api/admin/tags/definitions` — จัดการชนิด Tag ของบริษัท (`owner` / `dev` สร้าง/แก้, `admin` อ่านได้)
  - `GET /api/admin/tags/contacts/:channel/:contactId` — ดู Tag ทั้งหมดของลูกค้าคนนี้
  - `POST /api/admin/tags/contacts/:channel/:contactId` — ติด/อัปเดต Tag (`{ tagId, value?, meta? }`) — `admin` / `owner` / `dev` ทำได้
  - `DELETE /api/admin/tags/contacts/:channel/:contactId/:assignmentId` — ถอด Tag
  - `GET /api/admin/tags/reports/summary | breakdown | crosstab` — ดู Report วิเคราะห์

---

## 6. ความปลอดภัย, Performance & Data Integrity (SaaS Best Practices)

1. **Tenant Isolation 100%:** ทุก query บังคับ `where: { companyId }` เสมอ — ก่อนติด Tag ต้องตรวจว่าทั้ง `tagId` และ `lineMemberId`/`channelContactId` อยู่ใน `companyId` เดียวกัน! (กัน Cross-Tenant Tag Injection)
2. **ห้ามส่ง `ContactTag.meta` หรือ `valueText` เข้า LLM Prompt โดยตรง:** ข้อมูล Tag อาจมีข้อมูลส่วนตัวลูกค้า (อายุ, จังหวัด, หมายเหตุแอดมิน) จึงเก็บแยกจาก RAG prompt เหมือน `ChannelContact.metadata`
3. **Value Normalization & Strict Validation:**
   - `NUMBER`: validate ด้วย Zod finite number และเก็บทั้ง `valueNumber` + `valueNormalized = String(num)`
   - `SELECT`: ตรวจว่าค่าที่ส่งมาอยู่ใน `tagDefinition.meta.options` (ถ้าเปิด `strictOptions: true`) กันคำสะกดเพี้ยนใน Report
   - `TEXT`: trim + collapse spaces + lowercase (`normalizeText`) ลง `valueNormalized` เพื่อจัดกลุ่ม `GROUP BY` ได้แม่น
   - `meta`: จำกัดขนาด payload (`≤ 4 KB`, depth ≤ 3) ป้องกันการยัด JSON ใหญ่เกินจน DB บวม
4. **Performance เมื่อข้อมูลโต (100k–1M+ `contactTags`):**
   - Index 6 ตัวใน §3 รองรับ `GROUP BY` และ `CROSS-TAB` ได้เร็วถึงระดับหลายแสนแถว
   - Report API บังคับช่วงเวลาเริ่มต้น (เช่น 90 วันล่าสุดถ้าไม่ระบุ) + `topCols <= 20` + optional L1 cache สั้นๆ 30 วินาทีต่อ `(companyId, queryHash)` สำหรับหน้า Dashboard

---

## 7. แผนการลงมือทำ (Phased Rollout — ไม่ Over-Engineer)

| Phase | ขอบเขตงาน | เกณฑ์ผ่าน |
|---|---|---|
| **Phase 1: Schema + Feature Gate + Tag Definition CRUD** | เพิ่ม `prisma/models/tag/tag.prisma` + migration (รวม XOR `CHECK` + partial unique indexes), ลงทะเบียน `'tag'` ใน `FEATURE_FLAG_REGISTRY`, สร้าง CRUD `/api/admin/tags/definitions` | สร้าง Tag ครบ 5 ชนิด (`LABEL`, `TEXT`, `SELECT`, `NUMBER`, `DATE`) พร้อม `meta` buckets/options; ปิด flag แล้ว API คืน 403 |
| **Phase 2: Multi-Channel Contact Tagging + Inbox Integration** | สร้าง API ติด/อัปเดต/ถอด Tag รองรับ `LINE` (`LineMember`) และ `FACEBOOK`/`APP` (`ChannelContact`), จัดการ `allowMultiple=false` (replace) vs `true` (append), batch load ใน Inbox | ติด Tag `age=28` และ `province=ภูเก็ต` ได้ทั้ง LINE, Facebook, App; ลบ `ChannelContact` แล้ว cascade ลบ Tag อัตโนมัติ; ไม่มี N+1 query |
| **Phase 3: Analytics Reports (`summary`, `breakdown`, `crosstab`) + Segment Filter** | สร้าง Report Service (Summary, Single-Tag Breakdown/Histogram, 2D Cross-Tab Matrix, Multi-Tag Audience Filter) | Query `age × province` คืนจำนวนคนไม่ซ้ำ (`uniqueContacts`) แยกตามช่วงอายุและจังหวัดตรงเป๊ะ ทั้งแบบรวมทุกช่องทางและแยกตามช่องทาง |
| **Phase 4 (อนาคต — Optional): AI Auto-Tagging & Batch Enrichment** | ให้ Background Worker / Batch LLM (เช่น OpenRouter Batch จาก `after-saas.md`) สกัด `province` / `intent` จากแชทมาติด Tag ด้วย `source = 'AI'` + `meta.confidence` โดย **ไม่ต้องแก้ schema เดิมเลย** | แอดมินสามารถ filter/review Tag ที่ `source = 'AI'` ได้จากหน้าเดิม |
