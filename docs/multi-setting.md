# แผนออกแบบ Per-Company Settings & Feature Config สำหรับ SaaS (`multi-setting.md`)

> 13 ธ.ค. 2026 · อิงโครงสร้างจริงจาก branch `understanding` + branch `saas` (`BoundedLruCache`, `CacheInvalidationBus`, `RateLimitOrchestratorService`, `CompanyRateLimitSetting`, `CompanyChannelConfig`)
> เป้าหมาย: ให้แต่ละบริษัทตั้งค่า feature, AI, rate limit, spam/abuse และค่าพื้นฐานของตัวเองได้ใน DB โดย **ไม่ query DB ทุก request**, **ไม่ over-engineer**, **ไม่พังเมื่อ `IS_SAAS=false`**, และ **ป้องกันบริษัทตั้งค่าเกินเพดานระบบรวม**

---

## 1. แยกให้ขาดก่อน: ค่าไหนอยู่ `.env` (Global Infra) vs ค่าไหนย้ายลง DB (Per-Company)

กฎเหล็กของ SaaS คือ **ห้ามเอาค่า Process / Infrastructure / Connection Pool ไปเก็บต่อบริษัทใน DB** เพราะ 1 instance แชร์ pool/worker ร่วมกันทุกบริษัท ส่วนค่าที่เป็นนโยบายของแต่ละร้านให้เก็บใน DB โดยมี `.env` เป็น **Default + Platform Hard Ceiling (เพดานสูงสุด / Kill Switch)**

### กลุ่มที่ 1: Platform / Process Global เท่านั้น (**คงไว้ใน `.env` ห้ามย้ายลง DB**)

| Env Key | เหตุผลที่ต้องอยู่ที่ `.env` เท่านั้น |
|---|---|
| `DEFAULT_POOL_MAX=60` | ขนาด Postgres connection pool ของ Node process (`prisma.service.ts:25`) สร้างครั้งเดียวตอน boot |
| `LINE_EVENTS_CONCURRENCY=100` | จำนวน BullMQ worker concurrent job ของทั้งเครื่อง (`chat-events.queue.ts:28`) |
| `LINE_EVENTS_RETRY_CONCURRENCY=5` | จำนวน retry worker concurrency ของทั้งเครื่อง |
| `LINE_EVENTS_RATE_LIMIT_MAX=25` / `LINE_EVENTS_RATE_LIMIT_DURATION_MS=1000` | BullMQ worker-level rate limiter รวมของทั้ง process |
| `LINE_GLOBAL_INGRESS_LIMIT_PER_SEC=100` / `LINE_GLOBAL_REPLY_LIMIT_PER_SEC=100` | Global ingress/reply guard ป้องกันเครื่องล่ม (`line-webhook.adapter.ts:134`) |
| `KEELA_MAX_*` / `ASK_BACK_MODE` / `PRODUCT_ENABLED` (env) | ทำหน้าที่เป็น **Global Kill Switch / Hard Ceiling** ระดับแพลตฟอร์ม (ไม่ให้บริษัทใดเปิด/ตั้งค่าเกินเพดานระบบ) |

### กลุ่มที่ 2: Per-Company Settings (**เก็บใน DB แยกตาม `companyId`**, fallback ไป `.env` เมื่อ `IS_SAAS=false` หรือยังไม่มีแถวใน DB)

| หมวด | Env เดิม | คอลัมน์ใน DB | เก็บที่ตารางไหน | พฤติกรรม Ceiling / กติกา |
|---|---|---|---|---|
| **AI & Feature Flags** | *(ใหม่ ระดับบริษัท)* | `aiEnabled` (`Boolean`, default `true`) | `companySettings` | ปิด AI ทั้งบริษัทได้ (แยกจาก `adminMember.aiEnabled` ซึ่งเป็นรายแอดมิน) |
| | *(ใหม่)* | `tagFeatureEnabled` (`Boolean`, default `false`) | `companySettings` | เปิด/ปิดฟีเจอร์ Tag ของบริษัท |
| | `ASK_BACK_MODE` | `askBackMode` (`'off' \| 'shadow' \| 'on'`) | คงที่ `aiSettings` หรือย้ายมา `companySettings` *(ดู §3.2)* | ถูกจำกัดด้วย env `ASK_BACK_MODE` + บังคับมีแถว `need_info` ≥ 1 |
| | `CAN_REGISTER` | `canRegister` (`Boolean`, default `false`) | `companySettings` | แทน `registration-feature.ts:6` |
| | `PRODUCT_ENABLED` | `productEnabled` (`Boolean`, default `false`) | `companySettings` | แทน `commerce-feature.service.ts:13` (capped by env kill switch) |
| | `PRODUCT_RAG_ENABLED` | `productRagEnabled` (`Boolean`, default `false`) | `companySettings` | effective = `productEnabled && productRagEnabled` |
| | `PRODUCT_SEMANTIC_ENABLED` | `productSemanticEnabled` (`Boolean`, default `false`) | `companySettings` | effective = `productRagEnabled && productSemanticEnabled` |
| **Chat / UX Behavior** | `AUTO_MUTE_WHEN_REPLY=10m` | `autoMuteWhenReplySec` (`Int`, default `600`) | `companySettings` | เก็บเป็นวินาที (`60..86400`), แทน `user-session.service.ts:60` + `turn-understanding.config.ts:23` |
| | `DEFAULT_WEBSITE_URL` | `websiteUrl` (`String?`, max 500) | `companySettings` | fallback เป็น `DEFAULT_WEBSITE_URL` และแทนค่า hardcode `https://my-website.com` ใน `answer-template.service.ts:202` |
| **User Rate Limit** | `LINE_USER_BURST_LIMIT=5` | `userBurstLimit` (`Int`, default `5`) | `companyRateLimitSettings` *(มีแล้วบน `saas`!)* | `Math.min(company, platformCeiling)` |
| | `LINE_USER_BURST_WINDOW_SEC=10` | `userBurstWindowSec` (`Int`, default `10`) | `companyRateLimitSettings` *(มีแล้วบน `saas`!)* | `5..300` วินาที |
| | `LINE_USER_HOURLY_LIMIT=60` | `userHourlyLimit` (`Int`, default `60`) | `companyRateLimitSettings` *(มีแล้วบน `saas`!)* | `Math.min(company, platformCeiling)` |
| **Spam Protection** | `SPAM_SAME_TEXT_LIMIT=5` | `spamSameTextLimit` (`Int`, default `5`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `2..50` ครั้ง (`spam-detector.service.ts:40`) |
| | `SPAM_SAME_TEXT_WINDOW_SEC=30` | `spamSameTextWindowSec` (`Int`, default `30`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `5..600` วินาที (`spam-detector.service.ts:43`) |
| | `SPAM_MAX_MESSAGE_LENGTH=3000` | `spamMaxMessageLength` (`Int`, default `3000`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `Math.min(company, platformMax)` (`200..10000`) |
| **Abuse / Ban Policy** | `ABUSE_STRIKE_WINDOW_SEC=86400` | `abuseStrikeWindowSec` (`Int`, default `86400`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `300..604800` วินาที (`ban.service.ts`) |
| | `ABUSE_BAN_1_SEC=300` | `abuseBan1Sec` (`Int`, default `300`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `60..86400` วินาที |
| | `ABUSE_BAN_2_SEC=3600` | `abuseBan2Sec` (`Int`, default `3600`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `60..604800` วินาที |
| | `ABUSE_BAN_3_SEC=86400` | `abuseBan3Sec` (`Int`, default `86400`) | `companyRateLimitSettings` *(เพิ่มคอลัมน์)* | `300..2592000` วินาที |

### กลุ่มที่ 3: Per-Admin Setting (**มีอยู่แล้วใน DB ไม่ต้องสร้างใหม่!**)
- **`enable ai admin`:** มีคอลัมน์ `adminMember.aiEnabled` (`Boolean @default(true)`) อยู่แล้วใน `prisma/schema.prisma` และจัดการผ่าน `AdminService` / `AdminAiProviderSettingsService`
- **แยกความหมายให้ชัด:**
  - `companySettings.aiEnabled` = เปิด/ปิด AI ของ **ทั้งบริษัท** (ถ้าปิด → บอทไม่ตอบ AI ให้ลูกค้าทุกช่องทางของบริษัทนั้น)
  - `CompanyChannelConfig` (มีแล้วบน `saas`) = เปิด/ปิด หรือ pause AI **แยกรายช่องทาง** (LINE / Facebook / App)
  - `adminMember.aiEnabled` = เปิด/ปิดสิทธิ์ใช้ AI ของ **แอดมินรายคน** (เช่น หน้า Preview / Admin AI)

---

## 2. Best Practice การ Cache สำหรับ SaaS เมื่อ Request เยอะ (ไม่ Query DB ทุกครั้ง & ไม่ Over-Engineer)

### คำตอบชัดๆ: **ห้าม Query Postgres ทุก Request และไม่ต้องยัด L2 Redis GET/SET ซ้อนให้ซับซ้อน!**

| วิธี | Latency / req | ภาระ DB เมื่อ 100 req/s | ความซับซ้อน | คำแนะนำ |
|---|---|---|---|---|
| Query Postgres ทุก request | ~2–5 ms | 100–300 SELECT/s (pool 60 เต็ม!) | ต่ำ | ❌ ห้ามทำ |
| ยิง Redis `GET` JSON ทุก request (ไม่มี RAM cache) | ~0.5–1.5 ms | 0 DB แต่เสีย Redis network RTT ทุก req | กลาง | ⚠️ เกินจำเป็น |
| **L1 In-Memory `BoundedLruCache` + Redis Pub/Sub Invalidation (มีโครงสร้างนี้อยู่แล้วบน `saas`!)** | **~0.001 ms (0 I/O)** | **~0 SELECT/s** (ยิง DB แค่ตอน miss/หมด TTL/แอดมินแก้) | **ต่ำ–กลาง** | ✅ **Best Practice ที่เหมาะสุด!** |

### สถาปัตยกรรม Cache ที่แนะนำ (ต่อยอดของเดิมที่มีแล้วบน branch `saas`)

```text
Request เข้ามา (รู้ companyId จาก webhook / JWT / widget token)
 │
 ▼
CompanySettingsService.getEffective(companyId)
 │
 ├─ [Hit ใน L1 RAM: BoundedLruCache<companyId, EffectiveCompanySettings>]
 │    • ขนาด 500 บริษัท × ~1 KB = ~0.5 MB RAM เท่านั้น!
 │    • TTL = 60 วินาที (Safety net กรณี Pub/Sub หลุด)
 │    • ตอบทันที 0 DB query, 0 Redis RTT!
 │
 └─ [Miss หรือเพิ่งถูก invalidate]
      • ใช้ Single-Flight (`cache.getOrLoad(companyId, loader)`)
        → ถ้ามี 50 request เข้ามาพร้อมกันตอน cache ว่าง จะยิง Postgres แค่ 1 query (กัน Cache Stampede!)
      • โหลดจาก Postgres 1 ครั้ง (join/parallel `companySettings` + `companyRateLimitSettings`)
      • ครอบ Platform Hard Ceiling (`.env`) แล้วเก็บลง L1 RAM

--------------------------------------------------------------------------------

เมื่อ Owner / Dev แก้ Setting ผ่าน Admin API:
 1. Validate ด้วย Zod + เช็คสิทธิ์ role + บันทึกลง PostgreSQL (Source of Truth)
 2. ลบ L1 cache ของ companyId นั้นในเครื่องตัวเอง (`cache.delete(companyId)`)
 3. Publish 1 ข้อความสั้นลง Redis Pub/Sub ช่องกลางที่มีอยู่แล้ว (`CacheInvalidationBus` ช่อง `keela:cache:inv`, type `'cfg'` หรือ `'rl'`)
 4. ทุก Node instance รับ event → ลบ L1 cache เฉพาะ `companyId` นั้นทันที (อัพเดต Real-Time < 10 ms โดยไม่กระทบข้อมูลของบริษัทอื่น และไม่สร้าง Pub/Sub channel แยกต่อบริษัท!)
```

**ทำไมวิธีนี้ถึงเป็น Best Practice และไม่ Over-Engineer:**
- ใช้ **`BoundedLruCache`** (`src/infra/tenancy/bounded-lru.ts`) และ **`CacheInvalidationBus`** (`src/infra/tenancy/cache-invalidation.bus.ts`) ที่มีอยู่แล้วบน branch `saas` ได้ 100% — เหมือนกับ `RateLimitOrchestratorService` เป๊ะ!
- **Per-Turn Snapshot Consistency:** โหลด `EffectiveCompanySettings` จาก L1 RAM (O(1)) แล้วส่งต่อใน turn เดียวกัน เพื่อให้ทุกขั้นใน 1 ข้อความเห็นค่าตรงกัน (ไม่เปลี่ยนกลาง turn)
- **เมื่อไหร่ค่อยเพิ่ม L2 Redis GET/SET?** ต่อเมื่อมีบริษัทเกิน ~5,000–10,000 เจ้า หรือเปลี่ยนไปใช้ Serverless ที่ RAM ล้างตลอด — สำหรับ NestJS long-lived server 20–2,000 บริษัท L1 RAM + Pub/Sub เร็วกว่าและดูแลง่ายกว่ามากครับ

---

## 3. ออกแบบ Database Schema (Clean · Minimal · Scalable สำหรับ Feature ใหม่ในอนาคต)

ใช้แค่ **2 ตารางที่แบ่งหน้าที่ชัด** (1 ตารางใหม่ `companySettings` + 1 ตาราง `companyRateLimitSettings`) และออกแบบให้ **เพิ่ม feature ใหม่ในอนาคตได้โดยไม่ต้อง migrate DB ทุกครั้ง!**

### 3.0 Scalable Feature Flag Registry (`features Json` — เพิ่ม Feature ใหม่ = 0 DB Migration!)
ในอนาคตจะมี feature ทยอยเพิ่มเรื่อยๆ (`tag`, `autoTagAi`, `broadcast`, `chatAnalytics`, `internalInboxChat` ฯลฯ) — ถ้าเพิ่มเป็นคอลัมน์ Boolean ทีละอันจะต้อง migrate `companySettings` ทุกครั้งที่ออกฟีเจอร์ใหม่

**Best Practice (Hybrid: Core Columns + Typed Feature Registry JSONB):**
- **Core settings ที่ใช้บ่อย/มีค่าเป็นตัวเลข-สตริง** → เก็บเป็นคอลัมน์ปกติ (`aiEnabled`, `autoMuteWhenReplySec`, `websiteUrl`, `canRegister`, `productEnabled`, `productRagEnabled`, `productSemanticEnabled`)
- **Feature toggles ใหม่ทั้งหมด (เริ่มจาก `tag` เป็นตัวแรก!)** → เก็บในคอลัมน์ **`features Json @default("{}")`** และควบคุมด้วย **Typed Registry กลางไฟล์เดียว** (`src/modules/settings/feature-flags.registry.ts`):

```ts
export const FEATURE_FLAG_REGISTRY = {
  tag: {
    label: 'Customer Tag & Segment Report',
    defaultEnabled: false,
    envCeilingKey: 'FEATURE_TAG_ENABLED', // optional global kill switch (default: true เมื่อไม่ตั้ง)
    minRoleToToggle: 'owner',             // 'dev' | 'owner'
    requires: [] as const,                // dependency เช่น ['product']
  },
  // อนาคตเพิ่ม feature ใหม่แค่เติม 1 บล็อกตรงนี้ — ไม่ต้อง migrate DB!
  // broadcast: { label: '...', defaultEnabled: false, minRoleToToggle: 'dev', requires: ['tag'] },
  // chatAnalytics: { label: '...', defaultEnabled: false, minRoleToToggle: 'dev', requires: [] },
} as const;

export type CompanyFeatureKey = keyof typeof FEATURE_FLAG_REGISTRY;
```

- **NestJS Guard ใช้ซ้ำได้ทุก Module:** สร้าง `@RequireCompanyFeature('tag')` + `CompanyFeatureGuard` (อ่านจาก `CompanySettingsService.isFeatureEnabled(companyId, 'tag')` ที่เป็น L1 RAM = 0 DB query!) → แปะที่ Controller ของ feature ใหม่บรรทัดเดียว จบ!
- **SaaS Plan Entitlement Hook (พร้อมขยาย):** ในอนาคตเมื่อผูกแพ็กเกจ Subscription แค่เช็ค `plan.allowedFeatures.includes(key)` ใน `resolveFeatureEnabled()` จุดเดียว ทุก feature ที่ใช้ `@RequireCompanyFeature(...)` จะถูกคุมตามแพ็กเกจอัตโนมัติ!

### 3.1 ตารางใหม่ `companySettings` (1:1 กับ `Company` — รองรับทำบน branch `understanding` ก่อนได้ทันที!)

```prisma
model CompanySetting {
  id        String   @id @default(uuid()) @db.Uuid
  /// Null = legacy single-company deployment (IS_SAAS=false); UUID = per-company row (IS_SAAS=true).
  companyId String?  @unique @db.Uuid
  company   Company? @relation(fields: [companyId], references: [id], onDelete: Cascade)

  // Core AI & Existing Feature Flags
  aiEnabled              Boolean @default(true)
  canRegister            Boolean @default(false)
  productEnabled         Boolean @default(false)
  productRagEnabled      Boolean @default(false)
  productSemanticEnabled Boolean @default(false)

  // Scalable Future Feature Flags (validated by FEATURE_FLAG_REGISTRY: e.g. { "tag": true })
  features Json @default("{}")

  // Chat Behavior & Branding
  autoMuteWhenReplySec Int     @default(600)
  websiteUrl           String? @db.VarChar(500)

  updatedByAdminId String?  @db.Uuid
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  @@map("companySettings")
}
```

> **หมายเหตุ PostgreSQL `UNIQUE` กับ `NULL`:** ใน Postgres ค่า `NULL` หลายแถวไม่ชน `UNIQUE` ดังนั้นตอนทำบน `understanding` (`IS_SAAS=false`) ให้ใช้ **1 แถวของ default company** (`companyId = defaultCompany.id` จาก `CompanyService.getCompanyId()` ที่มีอยู่แล้วบน `understanding`!) จะได้ไม่เกิดแถว `companyId = NULL` ซ้ำซ้อน และพร้อม merge เข้า `saas` ทันที!

### 3.2 ต่อยอดตารางเดิม `companyRateLimitSettings` (ที่มีอยู่แล้วบน `saas` — เพิ่ม Spam & Abuse)

ไม่ต้องสร้างตาราง `companySpamSettings` / `companyAbuseSettings` แยกให้ซับซ้อน — เพิ่มคอลัมน์ลงใน `CompanyRateLimitSetting` เดิมเลย (เพราะมันถูกอ่านพร้อมกันตอน Ingress/Worker และใช้ `RateLimitOrchestratorService` + `type: 'rl'` cache invalidation ตัวเดียวกัน!):

```prisma
// เพิ่มใน model CompanyRateLimitSetting (บน branch saas หรือสร้างพร้อมกันถ้าทำบน understanding):
spamSameTextLimit     Int @default(5)
spamSameTextWindowSec Int @default(30)
spamMaxMessageLength  Int @default(3000)

abuseStrikeWindowSec  Int @default(86400)
abuseBan1Sec          Int @default(300)
abuseBan2Sec          Int @default(3600)
abuseBan3Sec          Int @default(86400)
```

### 3.3 หมายเหตุเรื่อง `askBackMode` (กัน 2 แหล่งความจริง!)
- ตอนนี้เราเพิ่งเพิ่ม `aiSettings.askBackMode` (บน `understanding`) ไปแล้ว
- **ข้อแนะนำ (เลือก 1 ที่เป็น Single Source of Truth):**
  - **ทางเลือกที่ 1 (แนะนำ — ไม่ต้องรื้อของที่เพิ่งทำ):** ให้ `askBackMode` อยู่กับ **`aiSettings`** ต่อ (เพราะมันผูกกับ prompt/AI setting และถูกโหลดพร้อม `getActiveAiSetting()` อยู่แล้ว 0 extra query) ส่วน `companySettings` คุม feature ระดับบริษัท (`aiEnabled`, `tagFeatureEnabled`, `canRegister`, `product*`, `autoMuteWhenReplySec`, `websiteUrl`)
  - **ทางเลือกที่ 2:** ถ้าต้องการให้หน้า Admin ตั้งค่าทุก toggle อยู่ในหน้าเดียว สามารถ expose `askBackMode` ผ่าน API `GET /api/admin/company-settings` แบบรวมมุมมอง (BFF/aggregation) หรือย้ายมา `companySettings` ตอน merge `understanding` + `saas` ก็ได้ แต่ **ห้ามมีคอลัมน์ `askBackMode` ซ้ำทั้ง 2 ตารางเด็ดขาด!**

---

## 4. พฤติกรรม `IS_SAAS=false` vs `IS_SAAS=true` (Backward Compatibility 100%)

| สถานะ | การโหลด `CompanySettingsService.getEffective(companyId)` |
|---|---|
| **`IS_SAAS=false` และยังไม่มีแถวใน DB** | ใช้ค่าจาก `.env` เดิม 100% (`PRODUCT_ENABLED`, `CAN_REGISTER`, `AUTO_MUTE_WHEN_REPLY`, `DEFAULT_WEBSITE_URL`, `SPAM_*`, `ABUSE_*`, `LINE_USER_*`) → **ระบบเดิมไม่เปลี่ยนแม้แต่จุดเดียว!** |
| **`IS_SAAS=false` และมีแถวใน DB (default company)** | ใช้ค่าจากแถว DB ของ default company (capped ด้วย platform ceiling จาก `.env`) → แอดมินสามารถเปลี่ยนค่าจากหน้าเว็บได้โดยไม่ต้อง restart server! |
| **`IS_SAAS=true`** | โหลดตาม `companyId` ของแต่ละบริษัท (ถ้าบริษัทใหม่ยังไม่มีแถว → ใช้ค่า default ปลอดภัย: `aiEnabled=true`, `product*=false`, `canRegister=false`, `tagFeatureEnabled=false` และสร้างแถวแบบ upsert เมื่อแก้ไขครั้งแรก) |

---

## 5. สิทธิ์การแก้ไข (Role Governance) & Platform Ceilings

| ช่องตั้งค่า | `dev` | `owner` | `admin` (staff) | Platform Ceiling / Rule |
|---|---|---|---|---|
| `productEnabled`, `productRagEnabled`, `productSemanticEnabled`, `tagFeatureEnabled`, `canRegister` | แก้ได้ | อ่านได้ *(หรือแก้ได้เฉพาะที่แพ็กเกจเปิดสิทธิ์)* | อ่านได้ | ถูกจำกัดด้วย env Kill Switch (`PRODUCT_ENABLED` ฯลฯ) และแพ็กเกจ subscription |
| `aiEnabled`, `autoMuteWhenReplySec`, `websiteUrl`, `askBackMode` | แก้ได้ | แก้ได้ | อ่านได้ | `autoMuteWhenReplySec` 60..86400; `askBackMode` ≤ env `ASK_BACK_MODE` + มีแถว `need_info` |
| `userBurstLimit`, `userHourlyLimit`, `spam*`, `abuseBan*` | แก้ได้ | แก้ได้ (ภายใต้เพดาน) | อ่านได้ | `Math.min(companyValue, platformCeiling)` เสมอ! |
| `DEFAULT_POOL_MAX`, `LINE_EVENTS_*`, `LINE_GLOBAL_*` | `.env` เท่านั้น | ❌ | ❌ | Infra global |

---

## 6. จุดในโค้ดเดิมที่ต้อง Refactor (เปลี่ยนจากอ่าน `.env` ตอน Boot → อ่านผ่าน Service ตาม `companyId`)

ปัจจุบันหลาย service อ่าน `configService.get(...)` ครั้งเดียวใน `constructor` ทำให้เปลี่ยนต่อบริษัทไม่ได้ ต้องปรับ **7 จุดหลัก**:

| # | ไฟล์เดิมที่อ่าน `.env` ตอน constructor | สิ่งที่ต้องปรับ |
|---|---|---|
| **1** | [commerce-feature.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/commerce/commerce-feature.service.ts) (`PRODUCT_ENABLED`, `PRODUCT_RAG_ENABLED`, `PRODUCT_SEMANTIC_ENABLED`) | เพิ่ม `getFlags(companyId?)` อ่านจาก `CompanySettingsService` (คำนวณ cascade `enabled → rag → semantic` + env ceiling) และคง property เดิมเป็น fallback |
| **2** | [registration-feature.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/registration/registration-feature.ts) (`CAN_REGISTER`) + [chatbot.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/chatbot.service.ts#L780) | เปลี่ยน `canRegister()` ให้รับค่าจาก `CompanySettingsService.getEffective(companyId)` |
| **3** | [user-session.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/session/user-session.service.ts#L60) + [turn-understanding.config.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/state/turn-understanding.config.ts#L23) (`AUTO_MUTE_WHEN_REPLY`) | ส่ง `autoMuteWhenReplySec` (หรือ `companyId`) เข้า `muteAfterAdminReply()` และ `roomStateOf()` แทนการใช้ค่าคงที่จาก constructor |
| **4** | [spam-detector.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/abuse/spam-detector.service.ts#L40-L43) (`SPAM_*`) | รับ `companyId` ในเมธอดตรวจสแปม → อ่าน `spamSameTextLimit`, `spamSameTextWindowSec`, `spamMaxMessageLength` จาก `RateLimitOrchestratorService` (L1 RAM) |
| **5** | [ban.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/abuse/ban.service.ts#L46-L48) (`ABUSE_*`) | รับ `companyId` ในเมธอดบันทึก strike/ban → อ่าน `abuseStrikeWindowSec`, `abuseBan1Sec`, `abuseBan2Sec`, `abuseBan3Sec` จาก `RateLimitOrchestratorService` (L1 RAM) |
| **6** | [line-events.processor.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/line/worker/line-events.processor.ts#L75-L78) (`LINE_USER_*`) | ให้ใช้ `RateLimitOrchestratorService` (ที่มีแล้วบน `saas`) แทนการอ่าน `LINE_USER_BURST_*` / `LINE_USER_HOURLY_LIMIT` จาก `configService` ใน constructor |
| **7** | [answer-template.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/shared/templates/answer-template.service.ts#L202) (`https://my-website.com`) + [chatbot.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/chatbot.service.ts) | รับ `websiteUrl` จาก `companySettings.websiteUrl ?? DEFAULT_WEBSITE_URL` และเพิ่ม gate เช็ค `companySettings.aiEnabled` ใน `ChatbotService` (ถ้า `false` → ไม่เรียก AI) |

---

## 7. API Endpoints & ไฟล์ที่จะสร้าง (Minimal & Clean)

### ไฟล์ใหม่เพียง 1 โมดูลเล็ก (`src/modules/admin/company-settings/`)
- `company-settings.service.ts`:
  - `getEffective(companyId?: string | null): Promise<EffectiveCompanySettings>` — L1 `BoundedLruCache` (TTL 60s, max 500, single-flight `getOrLoad`) + subscribe `CacheInvalidationBus` (`type: 'cfg'`)
  - `update(companyId, dto, admin)` — validate role (`dev` vs `owner`), upsert `companySettings`, delete L1, publish `CacheInvalidationBus('cfg', companyId)`, บันทึก `AuditLog` (เมื่ออยู่บน `saas`)
- `company-settings.controller.ts`:
  - `GET /api/admin/company-settings` — คืนค่าตั้งค่าของบริษัท + `effective` (หลังครอบ platform ceiling) + `platformCeilings` เพื่อให้หน้า Frontend แสดง max/disabled state ได้ถูกต้อง
  - `PATCH /api/admin/company-settings` — อัพเดตค่าเฉพาะฟิลด์ที่มีสิทธิ์
- `dto/company-settings.dto.ts` — Zod validation เข้มงวด (`websiteUrl` ต้องเป็น `http://` หรือ `https://` เท่านั้น, ป้องกัน `javascript:` URL!)
- ส่วน Spam/Abuse/RateLimit: เพิ่มคอลัมน์ใน `CompanyRateLimitSetting` + ขยาย `RateLimitOrchestratorService` และ `CompanyRateLimitController` ที่มีอยู่แล้วบน `saas` (ไม่ต้องสร้าง controller ใหม่!)

---

## 8. ลำดับการลงมือทำ (Phased Rollout — ปลอดภัย ไม่ชนของเดิม)

| Phase | งาน | เป้าหมาย / เกณฑ์ผ่าน |
|---|---|---|
| **Phase 1: Schema + `CompanySettingsService` (L1 + Pub/Sub)** | เพิ่ม `CompanySetting` table (+ คอลัมน์ Spam/Abuse ใน `CompanyRateLimitSetting`), สร้าง `CompanySettingsService` พร้อม L1 `BoundedLruCache` + `CacheInvalidationBus` + fallback `.env` 100% เมื่อ `IS_SAAS=false` | Unit test: cache hit 0 DB, single-flight stampede, Pub/Sub invalidation, `IS_SAAS=false` fallback ตรง `.env` เดิมทุกค่า |
| **Phase 2: Admin API + Role Guard + Validation** | สร้าง `GET/PATCH /api/admin/company-settings` + ขยาย `CompanyRateLimitController` พร้อม role guard (`dev` / `owner` / `admin`) + Zod validation (`https` URL, range bounds) | Unit test: `admin` ถูกปฏิเสธ 403, `owner` แก้ค่าปฏิบัติการได้แต่ตั้งเกิน ceiling ไม่ได้ |
| **Phase 3: เชื่อม Feature Flags & Chat Behavior (7 จุดใน §6)** | ย้าย `CommerceFeatureService`, `canRegister`, `autoMuteWhenReplySec`, `websiteUrl`, `companySettings.aiEnabled` มาอ่านจาก `CompanySettingsService` | Integration test: 2 บริษัทตั้งค่าต่างกัน (บริษัท A เปิด Product + Register, บริษัท B ปิดทั้งคู่) ทำงานแยกกัน 100% บน process เดียว |
| **Phase 4: เชื่อม Spam / Abuse / User Rate Limit** | ย้าย `SpamDetectorService`, `BanService`, `LineEventsProcessor` มาอ่านจาก `RateLimitOrchestratorService` ตาม `companyId` (capped by `.env` ceiling) | Unit + Integration test: บริษัท A ตั้ง `spamSameTextLimit=3`, บริษัท B ตั้ง `spamSameTextLimit=8` ทำงานแยกกัน และไม่มีบริษัทไหนเกิน platform ceiling |
| **Phase 5: Feature Tag Gate** | ใช้ `companySettings.tagFeatureEnabled` เป็น guard ที่ controller/service ของระบบ Tag เมื่อเริ่มทำฟีเจอร์ Tag | ปิด/เปิดแยกทีละบริษัทได้ทันทีผ่านหน้า Admin |

---

## 9. ข้อควรระวังสำคัญ & กลยุทธ์ทำบน Branch `understanding` ก่อน (Merge เข้า `saas` ง่ายสุด!)

1. **วิธีทำบน branch `understanding` ก่อนให้ merge เข้า `saas` ได้แบบแทบไม่ชน:**
   - ใช้ `companyId` จาก `CompanyService.getCompanyId()` ที่มีอยู่แล้วบน `understanding` (ไม่ใช้ `NULL` ลอยๆ) → ตอน merge เข้า `saas` แค่สลับตัวดึง `companyId` มาจาก `CompanyContextService` จุดเดียว!
   - สร้าง `CompanySettingsModule` ไว้แยกโฟลเดอร์ใหม่ (`src/modules/settings/`) พร้อม L1 `BoundedLruCache` (ใช้ interface เดียวกับ `saas:src/infra/tenancy/bounded-lru.ts`) และใช้ Redis Pub/Sub ช่อง `'keela:cache:inv'` payload `{ type: 'cfg', companyId, senderId, ts }` รูปแบบเดียวกับ `CacheInvalidationBus` บน `saas` → ตอน merge แค่เปลี่ยนมา inject `CacheInvalidationBus` ของ `saas` 2 บรรทัด!
   - สำหรับ Rate Limit / Spam / Abuse: บน `understanding` ยังไม่มีตาราง `companyRateLimitSettings` — ให้ใช้ **ชื่อตารางและชื่อคอลัมน์ตรงกับ `saas` เป๊ะ** (`companyRateLimitSettings`: `ingressPerSec`, `userBurstLimit`, `userBurstWindowSec`, `userHourlyLimit`, `aiCallsPerSec`, `aiCallsPerUserHour`, `maxConcurrentChatJobs`, `appSessionPerIpHour`, `spamProtectionEnabled` + เพิ่ม `spam*` และ `abuse*`) เพื่อไม่ให้ชน schema ตอน merge!
2. **อย่าเปลี่ยน `CommerceFeatureService` ให้เป็น async โดยไม่เช็ค caller ทั้งหมด:** บาง controller guard หรือ synchronous helper เรียก `commerceFeature.catalogEnabled` แบบ sync — ให้คง env fallback เป็น sync หรือปรับเฉพาะจุดที่เป็น request/turn (async) ให้เรียก `await commerceFeature.forCompany(companyId)` อย่างเป็นระบบ
3. **Cache Cold-Start & Error Resilience:** ถ้า Postgres ล่มชั่วคราวตอน refresh L1 cache ให้คงค่าเดิมใน L1 (หรือ fallback ค่าปลอดภัยจาก `.env`) ห้ามทำแชททั้งระบบพังเพราะอ่าน setting ไม่ได้
4. **URL Validation ของ `websiteUrl`:** บังคับ `http://` หรือ `https://` เท่านั้น เพื่อกัน `javascript:` หรือ open-redirect/phishing ในข้อความตอบกลับอัตโนมัติครับ
