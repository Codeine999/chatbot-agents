# Full Multi-Tenant SaaS Architecture & Migration Plan (`saas.md`)

> **เป้าหมาย:** แปลง `chatbot-agents` จากระบบ Single-Company Deployment ให้เป็น **Full Multi-Tenant SaaS 100%** ที่แยกข้อมูลทุกเจ้าด้วย `companyId` อย่างเด็ดขาด ประสิทธิภาพสูง โครงสร้างโค้ดและตารางสะอาด scalable พร้อม **รองรับโหมดเดิมแบบเจ้าละแอพ (Dedicated) ผ่าน env/license `IS_SAAS=false`** โดยลูกค้าเดิมใช้งานต่อได้ 100% ไม่กระทบของเดิม และออกแบบให้พัฒนาแยก branch คู่กับ Chat Core Pipeline ได้โดยไม่ชนกัน

---

## สารบัญ

1. [Executive Summary — สถานะปัจจุบันของทุกฟีเจอร์](#1-executive-summary--สถานะปัจจุบันของทุกฟีเจอร์)
2. [Dual-Mode Architecture: `IS_SAAS` & License Control](#2-dual-mode-architecture-is_saas--license-control)
3. [Role & Access Model: `dev` (Multi-Company / Platform) vs `owner` / `admin`](#3-role--access-model-dev-multi-company--platform-vs-owner--admin)
4. [Full Database Schema Audit — ตรวจทุก Table / Column / Relation](#4-full-database-schema-audit--ตรวจทุก-table--column--relation)
5. [ตารางและโครงสร้างใหม่ที่ต้องเพิ่มเพื่อ Full SaaS](#5-ตารางและโครงสร้างใหม่ที่ต้องเพิ่มเพื่อ-full-saas)
6. [Deep-Dive คำตอบเฉพาะระบบ (Cache/Redis, Queue, Facebook, DecisionLog, Product, Messaging, Billing)](#6-deep-dive-คำตอบเฉพาะระบบ)
7. [Clean Scalable Project Structure & Best Practices](#7-clean-scalable-project-structure--best-practices)
8. [Step-by-Step Implementation Roadmap (Phase 0 – Phase 7)](#8-step-by-step-implementation-roadmap-phase-0--phase-7)
9. [Zero-Downtime Migration & Backward Compatibility (`IS_SAAS=false`)](#9-zero-downtime-migration--backward-compatibility-is_saasfalse)
10. [SaaS Verification & Cross-Tenant Isolation Test Checklist](#10-saas-verification--cross-tenant-isolation-test-checklist)

---

## 1. Executive Summary — สถานะปัจจุบันของทุกฟีเจอร์

จากการตรวจสอบโค้ดจริงและ Prisma Schema ทั้งหมด **17 ไฟล์ / 34 โมเดล** พบว่าโครงสร้าง Multi-Tenant ถูกปูพื้นไว้แล้ว ~45% แต่ Runtime ยังถูกตรึงไว้กับ Single-Company (`CompanyService.getCompanyId()`, `CommerceScopeService.forLineDeployment()`, env `KNOWLEDGE_TENANT_ID`, `AI_SETTING_TENANT_ID`)

| ระบบ / ฟีเจอร์ | สถานะ SaaS ปัจจุบัน | สรุปจุดที่ยังขาด / รั่วข้ามบริษัท |
|---|---|---|
| **Company & Admin Auth** | ❌ Single-Company | `CompanyService.addCompany()` อัปเดตทับแถวแรกเสมอ (`findFirst`) · `POST /api/admin/auth/add` ไม่ส่ง `companyId` (ได้ `null` ทุกคน) · `createOwner` ล็อก 1 ครั้งทั้งระบบด้วย `AdminBootstrap` |
| **Knowledge (AnswerPattern / MicroKnowledge / Vectors)** | ❌ ไม่แยกจริง | `AdminKnowledgePatternService.list()/count()/update()` **ไม่มี filter `tenantId` เลย** · `AdminKnowledgeMicroService`, `AnswerPatternCacheService`, `SemanticSearchService`, `KnowledgeRetrievalService` อ่าน `KNOWLEDGE_TENANT_ID` จาก env ตอน boot · ตาราง `*Vector` ไม่มี `companyId` |
| **AI Setting & AI Provider Setting** | ❌ Single-Tenant | `AiSetting` อ่าน `AI_SETTING_TENANT_ID` จาก env ตอน boot · `AiProviderSetting` เป็น `scope @unique` global · `AdminAiProviderSettingsService.updateEnabled` ไม่เช็ค `companyId` (IDOR) |
| **LINE Channel (Webhook / Inbox / History / Delivery / Import)** | ❌ 0% Scoped | ตาราง `LineMember`, `LineConversation`, `LineChatHistory`, `LineDelivery`, `ProcessedLineWebhookEvent`, `LineFollowerSnapshot`, `LineChatImportBatch` **ไม่มี `companyId` เลย** · `LineMember.lineUserId` เป็น `@unique` global · `LineController` / `LineWebhookService` ไม่รับ `companyId` · ฝั่งส่งออกเรียก `credentials.forDeployment()` |
| **Facebook Channel (Setting / Webhook / Inbox / History)** | 🟡 พร้อม ~80% | `FacebookChannel`, `ChannelContact`, `ChannelConversation`, `ChannelMessage`, `ChannelInboxService` **แยก `companyId` แล้ว** · เหลือ: ลบ env fallback ตอน `IS_SAAS=true`, pub/sub invalidate credential ข้ามเครื่อง, ส่ง `companyId` เข้า Chat Core (`TenantContext`), แก้ `AdminAnalyticsRepository.chatActivity` ที่ลืม filter `companyId`, และตัดสินใจ 1:1 vs 1:N pages |
| **App Channel (Guest Chat / Inbox / History)** | 🟡 พร้อม ~75% | DB (`Channel*`, `AppGuestSession`) และ `ChannelInboxService` แยก `companyId` แล้ว · เหลือ: `AppSessionService.create()` ยังใช้ `company.getCompanyId()` ต้องเปลี่ยนมาระบุบริษัทผ่าน `widgetKey`/`appPublicKey` + per-company `allowedOrigins` |
| **Unified Inbox (`InboxService`)** | 🟡 ครึ่งเดียว | ฝั่ง Facebook filter `companyId` แล้ว แต่ฝั่ง LINE ใน `InboxService` ไม่ได้ filter `companyId` |
| **Billing / CreditWallet / Topup / Usage** | 🟡 DB พร้อม, Runtime ยัง | Schema (`CreditWallet`, `CreditLedger`, `CreditBudget`, `CreditReservation`, `CreditTopupHistory`, `AiUsageEvent`) มี `companyId` ครบและออกแบบดีมาก · แต่ `CreditService`, `AdminBillService`, `AdminWalletService`, `AdminUsageService` ทุกจุดเรียก `companyService.getCompanyId()` (singleton) |
| **Decision Log & Unanswered Questions** | 🟡 DB พร้อม, Runtime ยัง | Schema `DecisionLog` มี `companyId` + `@@unique([companyId, eventId])` แล้ว · แต่ `DecisionLogService`, `DecisionLogQueryService`, `UnansweredQuestionService` เรียก `companies.getCompanyId()` (singleton) และ `purgeExpired()` ลบแบบ global |
| **Product Multi-Business (`ECOMMERCE` / `TRANSPORT` / `EDUCATION`)** | 🟢 พร้อม ~85% | Schema + Admin CRUD + `ProductAttributeService` + `ProductSlot` + `ProductSearchService` + `ProductVectorRepository` แยก `companyId` พร้อม composite FK และมี Preset 3 ธุรกิจแล้ว · ติดแค่ 4 จุด: `ProductRetrievalService` & `ProductIndexService` & `KnowledgeRetrievalService` เรียก `forLineDeployment()` (พังเมื่อมี >1 บริษัท), `cachedEntityMarkers` ไม่แยกบริษัท, และ `PRODUCT_ENABLED` เป็น global env |
| **Rich Menu** | 🟡 Service พร้อม, Runtime ปิดไว้ | Schema & `RichMenuService` รับ `tenantId` ครบ แต่ `lineChannelTenantId()` hardcode `return null` และ `RichMenuReplyCacheService` เก็บแค่ tenant เดียว + `line-rich-menu.client.ts` เรียก `forDeployment()` |
| **Notification & WebSocket** | ❌ รั่วข้ามบริษัท | `AdminNotification` ไม่มี `companyId` · `NotificationGateway` ใช้ `this.server.emit()` broadcast ไปทุก admin ทุกบริษัท |
| **Analytics / Users / Admin AI Chat** | ❌ รั่วข้ามบริษัท | `AdminAnalyticsRepository.chatActivity/followers/revenue` ไม่ filter `companyId` · `UsersService` (`Member`, `LineMember`) ไม่ filter `companyId` · `AdminChatService.listAllRooms/listAllMessages` เห็นของทุกบริษัท |
| **Cache / Redis / Queue** | ❌ Single-Tenant | Redis keys (`chat:session:*`, `chat:control:*`, `chat:context:*`, `rl:ai:global`, `chat:pipeline:paused`) ไม่มี `companyId` · In-memory caches ไม่ใช่ per-company LRU · BullMQ ใช้ 1 queue รวมทุกงานไม่มี per-tenant fairness · LINE ordering ใช้ in-memory `Map` (F2) |

---

## 2. Dual-Mode Architecture: `IS_SAAS` & License Control

### กฎเหล็กการออกแบบ: **“ข้างในเป็น Multi-Tenant 100% เสมอ — `Dedicated = SaaS ที่มี 1 Tenant`”**

ห้ามกระจาย `if (isSaas)` เข้าไปใน `ChatbotService`, `CreditService`, `KnowledgeRetrievalService`, `ProductService` หรือ query ต่าง ๆ เด็ดขาด เพราะจะทำให้โค้ดพันกันและต้องดูแล 2 ระบบแยกกัน ให้ใช้ **`IS_SAAS` / License คุมเฉพาะที่ขอบระบบ (Boundary Layer)** เท่านั้น:

```text
                       ┌─────────────────────────────────────────────┐
                       │         EDGE / BOUNDARY LAYER               │
                       │  DeploymentModeService (IS_SAAS / License)  │
                       │  TenantContextService  (AsyncLocalStorage)  │
                       │  EntitlementService    (Plan vs Env/License)│
                       └─────────────────────┬───────────────────────┘
                                             │ companyId (ALWAYS PRESENT)
                                             ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                    UNIFIED MULTI-TENANT CORE (1 Codebase)                  │
│  • DB: ทุก tenant table มี companyId + Composite FK + Postgres RLS         │
│  • Chat Core: ChatbotService / Router / RAG / Product RAG (ไม่แตะ signature)│
│  • Redis: t:{companyId}:*  |  L1 Cache: Per-Company LRU + Pub/Sub          │
│  • Socket: room company:{companyId}  |  Storage: tenants/{companyId}/...   │
└────────────────────────────────────────────────────────────────────────────┘
```

### พฤติกรรมที่ต่างกันระหว่าง `IS_SAAS=false` กับ `IS_SAAS=true`

| จุดควบคุม (Boundary) | `IS_SAAS=false` (Dedicated / เจ้าละแอพ — Default) | `IS_SAAS=true` (Full SaaS) |
|---|---|---|
| **Tenant Resolution** | ยอมให้ fallback ไป singleton company เดิมได้ (เช่น legacy admin `companyId=null`, bare webhook `/api/line/webhooks`, App session ไม่มี `widgetKey`, env `LINE_CHANNEL_*`/`FACEBOOK_*` fallback) | **Strict Fail-Closed**: ห้าม fallback เด็ดขาด! ไม่มี `companyId` จาก JWT / `:channelKey` / `widgetKey` = `401/403` ทันที และปิด bare webhook + env credential fallback |
| **Boot-Time Safety Guard** | ถ้า DB มี `Company` > 1 แถว → **Refuse to boot (fail fast)** กันเผลอเอา config Dedicated ไปชี้ DB ของ SaaS | ถ้า env มี `KNOWLEDGE_TENANT_ID` / `AI_SETTING_TENANT_ID` / `LINE_CHANNEL_SECRET` ค้างอยู่ → log error/refuse boot กัน config ปน |
| **Auth & Onboarding Routes** | เปิด `POST /api/admin/auth/owner` (`AdminBootstrap`) · ปิด `/api/saas/*` และ `/api/super-admin/*` (`404`) | ปิด `AdminBootstrap` (`404`) · เปิด Public Signup, Email Verify, Invite, Workspace Switch, และ Super Admin APIs |
| **Feature Flags & Quotas** | `EntitlementService` อ่านจาก License Token หรือ env เดิม (`PRODUCT_ENABLED`, `REGISTRATION`, `APP_MESSAGE_ENABLED` ฯลฯ) | `EntitlementService` อ่านจาก `CompanySubscription` → `Plan` + `CompanyFeatureOverride` ของ `companyId` นั้น |
| **Billing Mode** | รองรับเติมสลิปเดิม (หรือปิด credit check ได้ด้วย `BILLING_MODE=license` กรณีขายเหมาจ่ายรายปี) | บังคับ `CreditWallet` ต่อ `companyId` + Payment Gateway webhook + สถานะ `TRIAL/ACTIVE/PAST_DUE/SUSPENDED` |
| **Pipeline Kill Switch** | `chat:pipeline:paused` หยุดบอทของเครื่องนั้น | แยก `global:pipeline:paused` (Super Admin) และ `t:{companyId}:pipeline:paused` (Owner หยุดบอทเฉพาะร้านตัวเอง) |

### การทำ License Env ให้ปลอดภัย (รองรับทั้ง Self-Hosted และ Cloud ของคุณเอง)
- **Env หลัก:**
  - `IS_SAAS=false` (default เพื่อไม่ให้ deployment เก่าพังเมื่ออัปเกรดโค้ด)
  - `LICENSE_KEY=<optional Ed25519 signed token>` — แนะนำใช้เมื่อส่งไป deploy บนเครื่องลูกค้า (On-Prem) เพื่อไม่ให้ลูกค้าแก้ `IS_SAAS=true` หรือเปิดฟีเจอร์ที่ไม่ได้ซื้อเองได้ ภายใน payload เก็บ `{ mode: 'dedicated' | 'saas', maxCompanies: 1, features: [...], expiresAt }` และตรวจลายเซ็นด้วย public key ที่ฝังในโค้ด
  - ถ้าไม่ได้ตั้ง `LICENSE_KEY` (โฮสต์บน cloud ของคุณเอง) ให้ใช้ `IS_SAAS` + feature env ได้ตามปกติ

---

## 3. Role & Access Model: `dev` (Multi-Company / Platform) vs `owner` / `admin`

ตอบโจทย์เรื่อง **`dev` ดูได้หมด / สร้างได้มากกว่า 1 บริษัท** แต่ **`owner` / `admin` เห็นเฉพาะบริษัทตัวเอง และ Knowledge / ข้อมูลแต่ละบริษัทห้ามปนกันเด็ดขาด**

### 3.1 การแบ่งระดับสิทธิ์ (Platform Role vs Tenant Role)

| Role | สังกัดบริษัท | สิทธิ์การมองเห็น & การทำงาน |
|---|---|---|
| **`dev` (Platform Super Admin)** | `companyId = null` (ระดับ Platform) หรือเข้าถึงได้ทุกบริษัท | • สร้างบริษัทใหม่ได้ไม่จำกัด (`POST /api/admin/company/add` หรือ `POST /api/super-admin/companies`)<br>• ดูรายการทุกบริษัท (`GET /api/super-admin/companies`), ดูภาพรวมบิล/อนุมัติสลิปของทุกบริษัท, จัดการ `AiModelPricing`, `CreditExchangeRate`, `CreditPackagePrice`, `Plan`, `SysCategory`<br>• **การทำงานในบริบทของบริษัทใดบริษัทหนึ่ง** (เช่น เข้าไปดู/แก้ Knowledge, Product, Inbox, Decision Log, Rich Menu, AI Setting ของบริษัท A): **ต้องส่ง header `X-Company-Id: <uuid>`** (หรือเลือก active company ใน UI) → ระบบจะสร้าง `TenantContext` เฉพาะ `<uuid>` นั้น ทำให้ **ข้อมูลของบริษัท A ไม่มีทางปนกับบริษัท B แม้ในมือของ `dev` เอง**<br>• เฉพาะ endpoint ระดับ Platform เท่านั้นที่เรียกโดยไม่ส่ง `X-Company-Id` ได้ (เช่น list companies, pending topups all companies, platform health) |
| **`owner` (Tenant Owner)** | **บังคับ `companyId` (`NOT NULL`)** — (หรือผูกหลายบริษัทผ่าน `CompanyMembership` ถ้าต้องการให้ 1 อีเมลมีหลายร้าน) | • เห็นและจัดการเฉพาะข้อมูลของ `companyId` ตัวเองเท่านั้น (ห้ามส่ง `X-Company-Id` ข้ามบริษัท — guard จะเพิกเฉยหรือ reject `403`)<br>• จัดการ `admin` ภายในบริษัทตัวเอง (`POST /api/admin/auth/add` ผูก `companyId = actor.companyId` อัตโนมัติ)<br>• เชื่อม LINE / Facebook / App Widget, ตั้งค่า `AiSetting` (ยกเว้น `systemPrompt`), เปิด/เลือก `productBusinessType`, จัดการ Knowledge, Product, Rich Menu, ดูบิล & เติมเงินเข้า `CreditWallet` ของบริษัทตัวเอง |
| **`admin` (Tenant Staff / Agent)** | **บังคับ `companyId` (`NOT NULL`)** | • เห็นเฉพาะ Inbox, Messages, Unanswered Questions, Knowledge, Product (ตามสิทธิ์ที่ `owner` อนุญาต) และ Admin AI Chat ของ `companyId` ตัวเอง<br>• ไม่เห็นข้อมูลหรือห้องแชทของบริษัทอื่นเด็ดขาด |

### 3.2 กลไก Context Resolution ใน `AdminTenantGuard` (HTTP Middleware/Guard)

```typescript
// ลำดับการตัดสินใจใน AdminTenantInterceptor (รันหลัง AdminJwtAuthGuard)
1. ถ้า admin.role === 'dev':
   - อ่าน header `X-Company-Id` (ต้องเป็น UUID และต้องมีอยู่ในตาราง `company`)
   - ถ้า endpoint เป็น `@PlatformRoute()` (เช่น list companies, confirm topup, edit pricing):
       - ถ้ามี `X-Company-Id` → run ใน scope ของบริษัทนั้น
       - ถ้าไม่มี → run ในโหมด `platform` (เฉพาะ read/approve ระดับ platform, ห้ามเขียน tenant data เช่น Knowledge/Product โดยไม่มี companyId!)
   - ถ้า endpoint เป็น Tenant Route (Knowledge, Products, Inbox, AI Setting, DecisionLog, Bill, Wallet):
       - IS_SAAS=true  → **บังคับต้องมี `X-Company-Id`** (ไม่มี = `400 BadRequest: X-Company-Id header is required for dev`)
       - IS_SAAS=false → ถ้าไม่ส่ง `X-Company-Id` ให้ fallback ไป singleton company ได้เหมือนเดิม
2. ถ้า admin.role === 'owner' | 'admin':
   - IS_SAAS=true  → ใช้ `admin.companyId` จาก JWT (หรือ verify membership ใน `CompanyMembership`) เท่านั้น! ถ้า `admin.companyId === null` = `403 Forbidden` · ถ้าแอบส่ง `X-Company-Id` ไม่ตรงกับบริษัทตัวเอง = `403 Forbidden`
   - IS_SAAS=false → ใช้ `admin.companyId ?? singletonCompanyId`
```

> **ข้อดีสำคัญ:** ด้วยกฎข้อนี้ `dev` จะสามารถ **เพิ่มบริษัทได้มากกว่า 1 บริษัท**, **สลับดู/จัดการทุกบริษัทได้จากบัญชีเดียว**, และ **ไม่มีวันเกิดเหตุสร้าง Knowledge/Product ของบริษัท A แล้วหลุดไปโผล่บริษัท B** เพราะทุก tenant write บังคับ `companyId` ที่ชัดเจน (ไม่มี `tenantId = null` ในโหมด SaaS อีกต่อไป)

---

## 4. Full Database Schema Audit — ตรวจทุก Table / Column / Relation

ตรวจครบทุกโมเดลทั้ง **34 ตาราง** จากไฟล์ Prisma ทั้ง 17 ไฟล์ แบ่งเป็น 5 กลุ่มชัดเจน:

### กลุ่ม 1: ตารางระดับ Platform / Global (ไม่ต้องใส่ `companyId`)

| Model (`@@map`) | ไฟล์ | สถานะ | หมายเหตุ |
|---|---|---|---|
| `AiModelPricing` (`aiModelPricing`) | [usage.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/admin/usage.prisma) | ✅ ถูกต้อง | ราคากลางของแพลตฟอร์ม (จัดการโดย `dev`) |
| `CreditExchangeRate` (`creditExchangeRates`) | [exchangeRate.schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/dev/exchangeRate.schema.prisma) | ✅ ถูกต้อง | อัตราแลกเปลี่ยนเครดิตกลางของแพลตฟอร์ม |
| `CreditPackagePrice` (`packagePrice`) | [package.schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/dev/package.schema.prisma) | ✅ ถูกต้อง | แพ็กเกจเติมเครดิตกลางของแพลตฟอร์ม |
| `SysCategory` (`sysCategories`) | [sysCategory.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/dev/sysCategory.prisma) | ✅ ถูกต้อง | หมวดหมู่ระบบกลาง (ถ้าต้องการ custom category ต่อบริษัท ค่อยเพิ่ม `companyId String?`) |
| `AdminBootstrap` (`adminBootstrap`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma) | ✅ คงไว้ | ใช้เฉพาะ `IS_SAAS=false` เท่านั้น |

---

### กลุ่ม 2: ตารางหลัก `Company` และ `AdminMember` (ต้องปรับคอลัมน์ & ความสัมพันธ์)

| Model | คอลัมน์ / Constraint ปัจจุบัน | สิ่งที่ต้องเพิ่ม / แก้ไข | เหตุผล |
|---|---|---|---|
| **`Company`** (`company`) | `id`, `name`, `companyType`, `productBusinessType`, `productPresetCategories`, `image`, `messagesSentPeriod`, `messagesSentCount` | • เพิ่ม `slug String? @unique @db.VarChar(80)`<br>• เพิ่ม `status CompanyStatus @default(ACTIVE)` (`TRIAL`, `ACTIVE`, `PAST_DUE`, `SUSPENDED`, `ARCHIVED`)<br>• เพิ่ม `defaultLanguage String @default("th") @db.VarChar(10)`<br>• เพิ่ม `timezone String @default("Asia/Bangkok") @db.VarChar(64)`<br>• เพิ่ม `createdByAdminId String? @db.Uuid` (เก็บว่า `dev` คนไหนสร้าง หรือ owner ที่ signup)<br>• เพิ่ม `relations` ไปตารางฝั่ง LINE, Knowledge, AiSetting, Notification, Subscription, AppChannel | รองรับ Multi-company lifecycle, หยุดบอทอัตโนมัติเมื่อ `SUSPENDED`, แยกภาษา/timezone รายร้าน และสร้างได้มากกว่า 1 แถว |
| **`AdminMember`** (`adminMember`) | `username @unique`, `email @unique`, `phone @unique`, `role`, `companyId String?` | • เพิ่ม `status AdminStatus @default(ACTIVE)` (`ACTIVE`, `INVITED`, `SUSPENDED`)<br>• เพิ่ม `emailVerifiedAt DateTime?`, `lastLoginAt DateTime?`<br>• คง `companyId` ไว้สำหรับ backward compat + เพิ่มตาราง `CompanyMembership` (ดูหัวข้อ 5) ถ้ารองรับ 1 อีเมลหลายบริษัท<br>• เพิ่ม DB CHECK (เฉพาะ SaaS หรือระดับ service): `role = 'dev' OR companyId IS NOT NULL`<br>• เพิ่ม `@@unique([id, companyId])` เพื่อทำ composite FK | ป้องกันไม่ให้สร้าง `owner`/`admin` ที่ไม่มี `companyId` หลุดเข้ามา และรองรับ invite/suspend |

---

### กลุ่ม 3: ตารางที่ **ขาด `companyId` โดยสิ้นเชิง** (ต้องเพิ่มคอลัมน์ + Backfill + แก้ Unique + Composite FK)

| Model (`@@map`) | ไฟล์ | ปัญหาปัจจุบัน | คอลัมน์ / Constraint / Index ที่ต้องแก้ |
|---|---|---|---|
| **`LineMember`** (`lineMember`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L298) | ไม่มี `companyId` · **`lineUserId @unique` global** (ถ้าคนเดียวกันทัก 2 ร้าน บึ้มทันที! จริง ๆ LINE userId ต่างกันตาม LINE Provider แต่ถ้าหลาย OA อยู่ใต้ Provider เดียวกันจะชน 100%) | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)` (`onDelete: Restrict`)<br>• เพิ่ม `lineChannelId String? @db.Uuid` + FK → `LineChannel(id)` (รองรับ 1 บริษัทหลาย OA ในอนาคต)<br>• **ลบ `@unique` บน `lineUserId`** → เปลี่ยนเป็น `@@unique([companyId, lineUserId])` (หรือ `[lineChannelId, lineUserId]`)<br>• เพิ่ม `@@unique([id, companyId])`<br>• เปลี่ยน FK `customer`: composite `(customerId, companyId) -> Customer(id, companyId)`<br>• เพิ่ม `@@index([companyId, lastActiveAt])` |
| **`LineConversation`** (`lineConversation`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L335) | ไม่มี `companyId` · ไม่มี per-room distributed lock แบบ `ChannelConversation` | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เปลี่ยน FK `lineMember` เป็น composite `(lineMemberId, companyId) -> LineMember(id, companyId)`<br>• เพิ่ม `@@unique([id, companyId])`<br>• **เพิ่ม `activeTurnId String? @db.Uuid` และ `activeUntil DateTime?`** (แก้ F2: แทน in-memory `Map` ordering ให้รองรับ multi-instance!)<br>• เพิ่ม `@@index([companyId, status, lastMessageAt])`, `@@index([companyId, lastMessageAt])` |
| **`LineChatHistory`** (`lineChatHistory`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L356) | ไม่มี `companyId` · `lineMessageId @unique` global | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เปลี่ยน FK `conversation` → composite `(conversationId, companyId)` และ `lineMember` → composite `(lineMemberId, companyId)`<br>• เปลี่ยน `lineMessageId @unique` → `@@unique([companyId, lineMessageId])`<br>• เพิ่ม `@@index([companyId, createdAt])`, `@@index([companyId, conversationId, createdAt])`, `@@index([companyId, sender, createdAt])` (สำคัญมากสำหรับ Analytics!) |
| **`LineDelivery`** (`lineDelivery`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L449) | ไม่มี `companyId` · `key @unique` global | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เพิ่ม `lineChannelId String? @db.Uuid` (รู้ว่าต้องใช้ accessToken ของ OA ไหนส่งกลับ)<br>• เปลี่ยน `key @unique` → `@@unique([companyId, key])`<br>• เพิ่ม `@@index([companyId, status, nextAttemptAt])` |
| **`ProcessedLineWebhookEvent`** (`processedLineWebhookEvent`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L432) | ไม่มี `companyId` · `webhookEventId @unique` global | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เพิ่ม `lineChannelId String? @db.Uuid`<br>• เปลี่ยน `webhookEventId @unique` → `@@unique([companyId, webhookEventId])`<br>• เพิ่ม `@@index([companyId, status, leaseUntil])` |
| **`LineFollowerSnapshot`** (`lineFollowerSnapshots`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L167) | ไม่มี `companyId` · **`date @unique` global** (เก็บได้แค่วันละ 1 แถวทั้งแพลตฟอร์ม!) | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เพิ่ม `lineChannelId String? @db.Uuid`<br>• **ลบ `date @unique`** → เปลี่ยนเป็น `@@unique([companyId, date])` (หรือ `[lineChannelId, date]`) |
| **`LineChatImportBatch`** (`lineChatImportBatch`) | [chatImport.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/line/chatImport.prisma#L33) | ไม่มี `companyId` · staging threads ไม่มี `companyId` | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)` + `@@unique([id, companyId])`<br>• เพิ่ม `@@index([companyId, status])`<br>• เพิ่ม `companyId` ใน `LineChatImportThread` + composite FK `(batchId, companyId)` |
| **`AdminNotification`** (`adminNotifications`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L178) | ไม่มี `companyId` (Notification ของทุกบริษัทปนกันหมด) | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`<br>• เพิ่ม `conversationId String? @db.Uuid` (ดึงออกจาก JSON `metadata` มาเป็นคอลัมน์จริงเพื่อ index ได้เร็วแทน JSON path scan!)<br>• เพิ่ม `@@index([companyId, isRead, createdAt])`, `@@index([companyId, conversationId, isRead])` |
| **`AiProviderSetting`** (`aiProviderSettings`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L219) | `scope @unique` global (เปลี่ยน model ทีเดียวโดนทั้งระบบ) | • เพิ่ม `companyId String? @db.Uuid` + FK → `Company(id)` (`null` = Platform Default, มีค่า = Tenant Override)<br>• ลบ `scope @unique` → ใช้ `@@unique([companyId, scope])` + partial unique index `WHERE "companyId" IS NULL` สำหรับ default row |
| **`AnswerPatternVector`** (`answerPatternVector`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L398) | ไม่มี `companyId` (ต้อง JOIN `answerPattern` ทุกครั้ง ทำให้ pgvector HNSW filter ช้าและ recall ตก!) | • เพิ่ม `companyId String @db.Uuid`<br>• เปลี่ยน FK เป็น composite `(answerPatternId, companyId) -> AnswerPattern(id, companyId)`<br>• เพิ่ม `@@index([companyId, embeddingModel, active])` + HNSW index + `hnsw.iterative_scan` |
| **`MicroKnowledgeVector`** (`microKnowledgeVector`) | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L415) | เหมือน `AnswerPatternVector` | • เพิ่ม `companyId String @db.Uuid`<br>• เปลี่ยน FK เป็น composite `(microKnowledgeId, companyId) -> MicroKnowledge(id, companyId)`<br>• เพิ่ม `@@index([companyId, embeddingModel, active])` |
| **`AdminChatRoom`** / `AdminChatMessage` / `AdminChatRequest` | [schema.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/schema.prisma#L68) | ไม่มี `companyId` โดยตรง (ผูกแค่ `adminMemberId` → `listAllRooms()` ดึงทุกบริษัท!) | • เพิ่ม `companyId String? @db.Uuid` (nullable เฉพาะห้องส่วนตัวของ `dev`) + FK → `Company(id)`<br>• เพิ่ม `@@index([companyId, lastMessageAt])` |
| **`Member`** & **`UserPayment`** | [member.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/member.prisma), [payment.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/payment.prisma) | ไม่มี `companyId` · `username/phone/banknumber @unique` global | • เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)` ทั้งคู่<br>• เปลี่ยน unique ใน `Member` เป็น `@@unique([companyId, username])`, `@@unique([companyId, phone])`, `@@unique([companyId, banknumber])`, `@@unique([uuid, companyId])`<br>• เปลี่ยน FK ใน `UserPayment` เป็น `memberId` + `companyId` (composite FK แทนการอ้าง `username` อย่างเดียว!) |

---

### กลุ่ม 4: ตารางที่มี `tenantId` (Nullable / แยกชื่อจาก `companyId`) — ต้องยุบรวมเป็น `companyId` เดียวกัน!

> **ปัญหาโครงสร้างเดิม:** บางตารางใช้ `companyId` (NOT NULL + FK ไป `company`), บางตารางใช้ `tenantId` (nullable ไม่มี FK!), และบางตาราง (`Customer`, `CommerceTurn`, `ProductCatalogCommand`) มี **ทั้ง `companyId` และ `tenantId` ซ้ำซ้อนกัน!**
> **Best Practice SaaS:** ใช้ **ชื่อเดียวมาตรฐานเดียวทั้งระบบคือ `companyId` (`NOT NULL`, `@db.Uuid`, มี FK ไป `company.id`)** จะทำให้ RLS, Prisma Extension, และ Composite FK สะอาดและไม่มีวันสับสน

| Model | ปัญหาปัจจุบัน | การปรับให้ Clean |
|---|---|---|
| **`AiSetting`** (`aiSettings`) | มี `tenantId String?` ไม่มี FK ไป `Company` | เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)` (backfill จาก `tenantId` หรือ singleton company), ทำ `@@index([companyId, active, updatedAt])`, deprecate/drop `tenantId` |
| **`AnswerPattern`** (`answerPattern`) | มี `tenantId String?` ไม่มี FK, ไม่มี index บน `tenantId`! | เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`, `@@unique([id, companyId])`, `@@index([companyId, active, language, priority])`, deprecate/drop `tenantId` |
| **`MicroKnowledge`** (`microKnowledge`) | มี `tenantId String?` ไม่มี FK, ไม่มี index บน `tenantId`! | เพิ่ม `companyId String @db.Uuid` + FK → `Company(id)`, `@@unique([id, companyId])`, `@@index([companyId, active, language, priority])`, deprecate/drop `tenantId` |
| **`RichMenuTemplate`** (`richMenuTemplate`) | มี `tenantId String?` (มี FK ไป `Company` แล้ว แต่ nullable) | Rename/migrate `tenantId` → `companyId` (`NOT NULL`), `@@index([companyId, status, updatedAt])` |
| **`RichMenuReply`** (`richMenuReply`) | มี `tenantId String?` + `@@unique([tenantId, key])` | Rename/migrate `tenantId` → `companyId` (`NOT NULL`), `@@unique([companyId, key])` |
| **`Customer`**, **`CommerceTurn`**, **`ProductCatalogCommand`** | มี `companyId` อยู่แล้วแต่มีคอลัมน์ `tenantId String?` ซ้ำซ้อน (ไม่ได้ใช้) | คง `companyId` เป็นหลัก และลบ `tenantId` ที่ไม่ใช้ทิ้งใน phase cleanup เพื่อไม่ให้ schema พันกัน |

---

### กลุ่ม 5: ตารางที่มี `companyId` พร้อมใช้งานแล้ว (ตรวจความแข็งแรง & จุดปรับแต่งเพิ่ม)

| Model | สถานะปัจจุบัน | จุดปรับแต่งเพื่อ Scalability & 100% Isolation |
|---|---|---|
| **`LineChannel`** / **`FacebookChannel`** | มี `companyId @unique` (1:1), `channelKey @unique`, encrypted secrets | • **ตัดสินใจ 1:1 หรือ 1:N:** ถ้า SaaS ให้ 1 บริษัทต่อได้หลาย LINE OA / หลาย FB Page ให้ **ลบ `@unique` บน `companyId`** เปลี่ยนเป็น `@@index([companyId])` + เพิ่ม `name`/`active` และ `@@unique([id, companyId])` |
| **`ChannelContact`** / **`ChannelConversation`** / **`ChannelMessage`** / **`AppGuestSession`** | ✅ ออกแบบดีมาก มี `companyId` ทุกตาราง | • เพิ่ม `@@unique([id, companyId])` บน `ChannelContact` และ `ChannelConversation` แล้วเปลี่ยน FK ระหว่างกันเป็น **Composite FK `(contactId, companyId)` / `(conversationId, companyId)`** กัน cross-tenant relation ในระดับ DB<br>• เพิ่ม `@@index([companyId, channel, createdAt])` บน `ChannelMessage` (เร่งความเร็ว Analytics!) |
| **`CreditWallet`** / **`CreditBudget`** / **`CreditReservation`** / **`CreditLedger`** / **`CreditTopupHistory`** / **`AiUsageEvent`** | ✅ ออกแบบดีมาก! `CreditWallet` มี `@@unique([id, companyId])` เตรียมไว้แล้วด้วย | • เพิ่ม `companyId` บน `CreditBudget` และ `CreditLedger` + composite FK ไป `CreditWallet(id, companyId)` (เพื่อให้เปิด PostgreSQL RLS บนทุกตารางเงินได้โดยไม่ต้อง JOIN!)<br>• เปลี่ยน `CreditReservation.operationKey @unique` → `@@unique([companyId, operationKey])` และ `CreditLedger.idempotencyKey @unique` → `@@unique([companyId, idempotencyKey])` |
| **`Product`** / **`ProductVariant`** / **`ProductSlot`** / **`InventoryBalance`** / **`InventoryMovement`** / **`ProductCatalogCommand`** / **`ProductVector`** / **`ProductIndexJob`** | ✅ **ตัวอย่างทองคำของทั้งโปรเจกต์!** มี `companyId` + Composite FK ครบทุกตารางแล้ว | • เพิ่ม `@@index([companyId, state, retryAt, leaseUntil])` บน `ProductIndexJob` เพื่อให้ poller/worker วนทำแบบ fair per company<br>• เปลี่ยน `InventoryMovement.operationKey @unique` → `@@unique([companyId, operationKey])` |
| **`DecisionLog`** (`decisionLogs`) | ✅ มี `companyId` + `@@unique([companyId, eventId])` + indexes ครบ | • เพิ่ม `@@index([companyId, isFallback, reviewStatus, createdAt])` สำหรับหน้า Unanswered Questions ที่จะโตเร็วเมื่อมีหลายร้อยบริษัท |
| **`Customer`** / **`ChannelIdentity`** / **`AccountLinkChallenge`** | ✅ มี `companyId` + Composite FK ครบ | • ลบ `tenantId` ที่ไม่ใช้ทิ้ง |

---

## 5. ตารางและโครงสร้างใหม่ที่ต้องเพิ่มเพื่อ Full SaaS

เพื่อให้เป็น SaaS 100% (ไม่ใช่แค่ multi-tenant database) ต้องเพิ่มตารางใหม่ 6 ตาราง (ทั้งหมดแยกไฟล์ใน `prisma/models/saas/`):

```prisma
// prisma/models/saas/saas.prisma

enum CompanyStatus {
  TRIAL
  ACTIVE
  PAST_DUE
  SUSPENDED
  ARCHIVED
}

enum SubscriptionStatus {
  TRIALING
  ACTIVE
  PAST_DUE
  CANCELLED
  EXPIRED
}

/// 1. แผนบริการและโควตา (Managed by dev / Super Admin)
model Plan {
  id                  String   @id @default(uuid()) @db.Uuid
  code                String   @unique @db.VarChar(50) // free | starter | pro | enterprise
  name                String   @db.VarChar(100)
  monthlyPriceThb     Decimal  @default(0) @db.Decimal(12, 2)
  includedCredit      Decimal  @default(0) @db.Decimal(20, 6)
  /// Feature flags + numeric limits (validated by Zod schema):
  /// { productRag: bool, registration: bool, appChannel: bool, lineImport: bool,
  ///   maxLineChannels: int, maxFbChannels: int, maxAdmins: int,
  ///   maxKnowledgeRows: int, maxProducts: int, decisionLogRetentionDays: int,
  ///   aiRpsLimit: int, queueTier: 'standard' | 'priority' | 'dedicated' }
  entitlements        Json
  active              Boolean  @default(true)
  sortOrder           Int      @default(0)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  subscriptions       CompanySubscription[]
  @@map("plans")
}

/// 2. การสมัครแพ็กเกจของแต่ละบริษัท (1 active subscription per company)
model CompanySubscription {
  id                  String             @id @default(uuid()) @db.Uuid
  companyId           String             @unique @db.Uuid
  company             Company            @relation(fields: [companyId], references: [id], onDelete: Restrict)
  planId              String             @db.Uuid
  plan                Plan               @relation(fields: [planId], references: [id], onDelete: Restrict)
  status              SubscriptionStatus @default(TRIALING)
  /// Override เฉพาะรายบริษัท (เช่น dev เปิดเบต้าฟีเจอร์ให้ลูกค้าบางเจ้า)
  entitlementOverrides Json?
  currentPeriodStart  DateTime
  currentPeriodEnd    DateTime
  trialEndsAt         DateTime?
  cancelledAt         DateTime?
  /// External gateway refs (Stripe / Omise customer & subscription id)
  billingProvider     String?            @db.VarChar(30)
  externalCustomerId  String?            @db.VarChar(120)
  externalSubId       String?            @db.VarChar(120)
  createdAt           DateTime           @default(now())
  updatedAt           DateTime           @updatedAt

  @@index([status, currentPeriodEnd])
  @@map("companySubscriptions")
}

/// 3. App/Web Chat Widget Key รายบริษัท (แก้ปัญหา AppSessionService หา companyId ไม่เจอ)
model AppWidgetChannel {
  id             String   @id @default(uuid()) @db.Uuid
  companyId      String   @db.Uuid
  company        Company  @relation(fields: [companyId], references: [id], onDelete: Restrict)
  /// Public key ที่ฝั่งเว็บ/แอปลูกค้าส่งมาใน header `X-App-Key` ตอนสร้าง guest session
  publicKey      String   @unique @db.VarChar(64)
  name           String   @default("Default Widget") @db.VarChar(100)
  allowedOrigins String[] @default([])
  active         Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  @@unique([id, companyId])
  @@index([companyId, active])
  @@map("appWidgetChannels")
}

/// 4. Multi-Workspace Membership (ให้ 1 บัญชี owner/agency ดูแลหลายบริษัทได้ + แยก role ต่อบริษัท)
model CompanyMembership {
  id            String      @id @default(uuid()) @db.Uuid
  companyId     String      @db.Uuid
  company       Company     @relation(fields: [companyId], references: [id], onDelete: Cascade)
  adminMemberId String      @db.Uuid
  adminMember   AdminMember @relation(fields: [adminMemberId], references: [id], onDelete: Cascade)
  role          AdminRole   // owner | admin (ไม่เก็บ dev ที่นี่)
  isDefault     Boolean     @default(false)
  createdAt     DateTime    @default(now())

  @@unique([companyId, adminMemberId])
  @@index([adminMemberId])
  @@map("companyMemberships")
}

/// 5. คำเชิญเข้าบริษัท (Self-service team invite)
model AdminInvitation {
  id          String    @id @default(uuid()) @db.Uuid
  companyId   String    @db.Uuid
  company     Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
  email       String    @db.VarChar(255)
  role        AdminRole // owner | admin
  tokenHash   String    @unique @db.VarChar(64)
  invitedById String    @db.Uuid
  expiresAt   DateTime
  acceptedAt  DateTime?
  createdAt   DateTime  @default(now())

  @@index([companyId, email])
  @@index([expiresAt])
  @@map("adminInvitations")
}

/// 6. Audit Log ระดับ SaaS (บันทึกการกระทำสำคัญ + การที่ dev สลับเข้าดูบริษัทลูกค้า)
model TenantAuditLog {
  id           String   @id @default(uuid()) @db.Uuid
  companyId    String?  @db.Uuid
  actorAdminId String   @db.Uuid
  actorRole    AdminRole
  action       String   @db.VarChar(80) // COMPANY_CREATED, CHANNEL_CONNECTED, TOPUP_APPROVED, DEV_IMPERSONATED...
  resourceType String?  @db.VarChar(50)
  resourceId   String?  @db.VarChar(100)
  metadata     Json?
  ipHash       String?  @db.VarChar(64)
  createdAt    DateTime @default(now())

  @@index([companyId, createdAt])
  @@index([actorAdminId, createdAt])
  @@map("tenantAuditLogs")
}
```

---

## 6. Deep-Dive คำตอบเฉพาะระบบ

### 6.1 การเก็บ Cache & Redis — แยก Redis เจ้าละอัน หรือใช้รวมกัน?

**คำตอบตาม SaaS Best Practice:**
- **ใช้ Redis ชุดเดียวกัน (Shared Redis / Redis Cluster) แล้วแยก Namespace ด้วย Key Prefix `t:{companyId}:...` + L1 In-Memory LRU ต่อบริษัท**
- **ห้ามตั้ง Redis แยกเจ้าละ instance ในโหมด Shared SaaS** เพราะต้นทุนและ overhead จะพุ่งทันทีเมื่อเกิน 30–50 บริษัท (แยก Redis เฉพาะลูกค้าที่ซื้อ **Dedicated `IS_SAAS=false`** หรือ Enterprise Silo เท่านั้น)

#### กฎเหล็ก 5 ข้อสำหรับ Redis & Cache ที่ต้องทำ:
1. **สร้าง `TenantRedisService` wrapper** — ห้ามให้โค้ดประกอบ key string เอง เพราะลืมใส่ prefix แค่จุดเดียว = ข้อมูลข้ามร้าน! Wrapper จะอ่าน `companyId` จาก `TenantContextService` และเติม `t:{companyId}:` อัตโนมัติ:
   - `t:{companyId}:chat:session:{userId}` (TTL 30m)
   - `t:{companyId}:chat:control:{userId}` (mute/pause)
   - `t:{companyId}:chat:context:{conversationId}` (TTL 30m)
   - `t:{companyId}:turn:meta:{conversationId}`
   - `t:{companyId}:pipeline:paused`
   - `t:{companyId}:rl:ai:sec` / `t:{companyId}:rl:ai:user:{userId}`
   - `t:{companyId}:rl:ingress` / `t:{companyId}:strikes:{userId}` / `t:{companyId}:ban:{userId}`
   - `t:{companyId}:presence:{room}`
2. **ทุก key ของ tenant ต้องมี TTL (`EX`/`PX`) เสมอ** เพื่อป้องกันปัญหา global `allkeys-lru` ใน Shared Redis ดีด key สำคัญของลูกค้าอีกรายทิ้ง และ **ห้ามใช้ `KEYS *`** เด็ดขาด (ใช้ `SCAN` + `UNLINK` หรือ key versioning `t:{companyId}:v{n}:...`)
3. **เปลี่ยน In-Memory Cache ทุกตัวเป็น Bounded Per-Company LRU Cache (`lru-cache` max ~500 active companies, lazy-load เมื่อมีทราฟฟิก)** — ห้าม preload ทุกบริษัทตอน boot ไม่งั้น RAM แตกตอนมี 1,000 ร้าน!
   - [answer-pattern-cache.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/answer-pattern-cache.service.ts): `Map/LRU<companyId, KnowledgeSnapshot>` (TTL 240s, max 500 patterns + 500 micro ต่อบริษัท)
   - [rich-menu-reply-cache.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/menu/rich-menu-reply-cache.service.ts): `LRU<companyId, RichMenuSnapshot>`
   - `cachedEntityMarkers` ใน [knowledge-retrieval.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L78-L81): `LRU<companyId, readonly string[]>`
   - [line-credential.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/line/connection/line-credential.service.ts) & [facebook-credential.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/facebook/facebook-credential.service.ts): `LRU` keyed by `companyId` / `channelKey` / `pageId`
4. **Redis Pub/Sub Backplane: ใช้ 1 Shared Channel ต่อประเภทข้อมูล (ห้ามเปิด Pub/Sub แยกเจ้าละ Channel!)**
   - เช่น `cache:invalidate:knowledge`, `cache:invalidate:richmenu`, `cache:invalidate:credentials`
   - Payload เป็น JSON: `{ "companyId": "...", "instanceId": "...", "ts": ... }`
   - ทุก instance ที่รับ event จะ evict/reload **เฉพาะ `companyId` นั้นใน LRU ของตัวเอง** (ไม่กระทบ cache ของบริษัทอื่น และไม่เกิด subscription leak)
5. **แยก Redis Logical Role เมื่อสเกลใหญ่:** แยก Redis สำหรับ **BullMQ (`noeviction`)** ออกจาก Redis สำหรับ **Cache/Session/RateLimit (`allkeys-lru` หรือ `volatile-lru`)** — สำคัญมากใน production เพราะถ้า Cache เต็มแล้ว Redis เริ่ม evict key ของ BullMQ คิวจะพังทันที!

---

### 6.2 BullMQ Queue — แยกแต่ละ Channel หรือรวมทุกเจ้า?

**สถานะปัจจุบัน:** [chat-events.processor.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/chat-events.processor.ts) ใช้ 1 queue เดียว (`chat-events`) รันทั้ง LINE + Facebook รวมกัน

**คำตอบตาม SaaS Best Practice:**
- **ห้ามสร้าง 1 Queue ต่อ 1 บริษัท** (ถ้ามี 1,000 บริษัท Redis metadata จะบวมและ Worker subscribe ไม่ไหว)
- **ควรแยก Queue ตาม “SLA / ประเภทงาน” (Workload Isolation)** ดังนี้:

| Queue Name | งานที่วิ่ง | เหตุผลที่ควรแยก |
|---|---|---|
| **`chat-line`** | LINE webhook events + retry | LINE มี `replyToken` หมดอายุใน **50 วินาที** (หมดแล้วต้องเสียโควตา PUSH) — ห้ามให้ Facebook burst หรือ Graph API ช้ามาดึงคิว LINE |
| **`chat-channels`** | Facebook Messenger (และ IG / TikTok / Shopee ในอนาคต) | Messaging window ยาว 24 ชม. แยก concurrency/limiter อิสระจาก LINE |
| **`chat-priority`** *(Optional เมื่อมี Plan Pro/Enterprise)* | งานแชทของลูกค้า Tier สูง | Tiered Queue Pattern: กันลูกค้า Free/Starter ไม่ให้เบียด SLA ของลูกค้าจ่ายแพง |
| **`bg-catalog-index`** | แทน `ProductIndexService.tick()` poller เมื่อมีหลายบริษัท + Bulk KB Reindex | งาน Embedding กินเวลานาน ห้ามมาแย่ง worker ของแชทสด |
| **`bg-import`** | LINE OA Chat History Import (`LineChatImportBatch`) | ไฟล์ใหญ่/กิน I/O สูง แยก worker เฉพาะทาง |
| **`bg-maintenance`** | Retention purge (DecisionLog, App rooms, CommerceTurns, RawEvents) | งาน cron batch รายวัน |

#### การกัน Noisy Neighbor ภายใน Queue รวม:
1. **Per-Tenant Ingress Limit (ก่อน enqueue):** จำกัด RPS ของแต่ละ `companyId` ที่ webhook ingress (`t:{companyId}:rl:ingress`) ตาม Plan
2. **Per-Tenant Concurrency Cap (ตอน Worker ดึงงาน):** ใช้ Redis counter/semaphore `t:{companyId}:worker:inflight` (เช่น max 5 concurrent jobs ต่อบริษัทใน Standard tier) ถ้าบริษัท A กำลังรันเต็ม 5 slot อยู่ ให้ delay/requeue สั้น ๆ (`moveToDelayed`) เพื่อให้ worker ไปหยิบงานของบริษัท B มาทำก่อน!
3. **แก้ปัญหา F2 (Per-User Ordering ข้าม Instance):** เปลี่ยนจาก `userProcessingTails` in-memory `Map` ใน [line-events.processor.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/line/worker/line-events.processor.ts#L59) มาใช้ **DB room lock** (`LineConversation.activeTurnId` + `activeUntil`) แบบเดียวกับที่ `ChannelConversation` ใช้กับ App/Facebook อยู่แล้ว (ซึ่งข้าม instance ได้จริง 100%)
4. **Silo Override สำหรับ Enterprise ยักษ์ใหญ่:** เมื่อมีลูกค้ารายใหญ่สุด ๆ ค่อย route เข้า Dedicated Queue `chat-silo-{companyId}` พร้อม worker แยก

---

### 6.3 Facebook Channel Setting — ตอนนี้แยก Company ได้หรือยัง?

**คำตอบ: ตัว Setting & Inbox แยก `companyId` แล้วเกือบสมบูรณ์ (~80%) แต่ตอนบอทตอบแชทยังไม่แยก!**

สิ่งที่ **ทำดีแล้ว** ในโค้ดปัจจุบัน:
- ตาราง `FacebookChannel` มี `companyId`, `channelKey`, `pageId` และเก็บ secret แบบ AES-GCM ciphertext
- [facebook-channel-admin.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/facebook/admin/facebook-channel-admin.service.ts): `status`, `connect`, `disconnect` ใช้ `this.scopes.forAdmin(admin)` แยกตาม `companyId` แล้ว
- [facebook.connector.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/facebook/facebook.connector.ts): ตรวจ signature จาก `:channelKey` และ `resolveCompany(pageId)` คืน `companyId` ของเพจนั้นถูกต้อง
- [channel-inbound.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/channel-inbound.service.ts) & [channel-inbox.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/inbox/channel-inbox.service.ts): สร้าง contact/conversation/message และอ่าน/ส่งข้อความใน inbox ผูก `companyId` ถูกต้องทุก query

**5 จุดที่ต้องแก้เพิ่มเพื่อให้ Facebook เป็น SaaS 100%:**
1. **ส่ง `companyId` เข้า `TenantContextService.run(companyId, ...)`** ที่หัวของ [channel-events.processor.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/channel-events.processor.ts) (ตอนรับ inbound) ก่อนเข้า `MessageProcessorService` — ปัจจุบันพอเข้า `ChatbotService` ปุ๊บ Knowledge / AI Setting / Product RAG / Billing / DecisionLog / Notification หลุดไปใช้บริษัทเดียว (singleton/env) หมด!
2. **ปิด `FACEBOOK_*` env fallback เมื่อ `IS_SAAS=true`** ใน [facebook-credential.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/facebook/facebook-credential.service.ts) และใน `FacebookChannelAdminService.view()` (ปัจจุบันถ้าบริษัท B ยังไม่เชื่อมเพจ แต่ env มีค่า fallback มันจะโชว์ว่า `connected: true, source: 'env'` ซึ่งเป็นเพจของคนอื่น!)
3. **Cache invalidation ข้าม instance:** `FacebookCredentialService.invalidate()` ตอนนี้ลบแค่ `Map` ในเครื่องเดียว → ต้อง publish `cache:invalidate:credentials` ผ่าน Redis pub/sub
4. **ถ้าจะให้ 1 บริษัทเชื่อมหลาย Facebook Page:** ลบ `@unique` บน `FacebookChannel.companyId`, เปลี่ยน API เป็น `GET/POST/DELETE /api/admin/channels/facebook/pages/:channelId`
5. **Analytics & Followers:** แก้ `AdminAnalyticsRepository.chatActivity` ให้ filter `c."companyId" = ${companyId}::uuid` และแก้ `ChannelFollowersService` ไม่ให้เรียก `company.getCompanyId()`

---

### 6.4 Decision Log — แยก Company หรือยัง?

**คำตอบ: ตาราง DB แยกแล้ว แต่โค้ดทุก Service ยังไม่แยก (Hardcoded Singleton)!**

- **Schema ([decision-log.prisma](file:///home/codeine/document/mine/chatbot-agents/prisma/models/decision-log/decision-log.prisma)):** ✅ มี `companyId` + `@@unique([companyId, eventId])` + indexes ครบแล้ว
- **จุดที่ต้องแก้:**
  1. [decision-log.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/decision-log/decision-log.service.ts#L64): `save()` เรียก `this.companies.getCompanyId()` → เปลี่ยนเป็นอ่าน `companyId` จาก `TenantContextService.requireCompanyId()` (หรือส่งมาใน `DecisionTraceMeta.companyId`)
  2. [decision-log-query.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/decision-log/decision-log-query.service.ts): `list()`, `report()`, `summary()`, `get()` เรียก `this.companies.getCompanyId()` ทั้งหมด → เปลี่ยนเป็นรับ `companyId` จาก `TenantContext` (เจ้าของร้านเห็นเฉพาะบริษัทตัวเอง, `dev` ส่ง `X-Company-Id` เลือกบริษัทได้)
  3. [unanswered-question.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/decision-log/review/unanswered-question.service.ts): ใช้ทั้ง `this.companies.getCompanyId()` และ `this.microTenantId = knowledgeScope(config).tenantId` → เปลี่ยนทั้งคู่เป็น `TenantContext` เพื่อให้การกด "สร้าง Knowledge จากคำถามที่ตอบไม่ได้" ไปลง Knowledge ของบริษัทนั้นจริง ๆ
  4. `purgeExpired()`: ปรับให้ลบตาม `decisionLogRetentionDays` ของ Plan แต่ละบริษัท (หรือ default 90 วัน)

---

### 6.5 Feature Product Multi-Business Reuse (ขนส่ง vs E-Commerce vs การศึกษา)

**คำตอบ: โครงสร้าง Schema + Admin CRUD พร้อมแล้ว ~85%! รองรับหลายธุรกิจต่อบริษัทอยู่แล้ว แต่ฝั่ง RAG & Background Indexing ติดตัวล็อก Single-Company แค่ 4 จุด**

สิ่งที่ **มีพร้อมใช้งานแล้ว** ในโค้ดปัจจุบัน:
- [presets/index.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/attributes/presets/index.ts): มี `BUSINESS_PRESETS` ถึง **3 ธุรกิจแล้ว** คือ `ECOMMERCE`, `TRANSPORT` (ขนส่ง/รถทัวร์ + ตาราง `ProductSlot` รอบเดินทาง/ที่นั่ง/ช่วงราคา!), และ `EDUCATION` (คอร์ส/รอบเรียน)
- **Schema ต่อบริษัท:** `Company.productBusinessType` + `Company.productPresetCategories` เก็บว่าบริษัทไหนเลือกธุรกิจอะไร · ลูกค้า A เรียก `POST /api/admin/products/attributes/presets/TRANSPORT` และลูกค้า B เรียก `.../presets/ECOMMERCE` แยกอิสระต่อกันได้แล้วใน [product-attribute.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/attributes/product-attribute.service.ts)!
- **การแยกสินค้าใน Admin & Search:** [admin-product.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/product/admin-product.controller.ts), `ProductCommandService`, `ProductSearchService`, `ProductVectorRepository`, `ProductSlotService` **ทุกตัว filter ด้วย `scope.companyId` + มี Composite FK `(id, companyId)` อยู่แล้ว** — ลูกค้า A เพิ่ม/เห็นเฉพาะสินค้าของ A, ลูกค้า B เห็นเฉพาะของ B!

**5 จุดที่ต้องปลดล็อกเพื่อให้ Product Multi-Business ทำงานได้จริงใน SaaS:**
1. **[product-retrieval.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/rag/product-retrieval.service.ts#L122):** เปลี่ยน `this.scopes.forLineDeployment()` (ซึ่งพังทันทีเมื่อมี >1 บริษัท) → `this.scopes.forCurrentTenant()` (อ่านจาก `TenantContextService`)
2. **[product-index.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/products/search/product-index.service.ts#L260):** `tick()` และ `process()` เรียก `forLineDeployment()` → เปลี่ยนเป็น query pending jobs แบบ **round-robin ข้ามทุกบริษัทที่ active** แล้วห่อแต่ละ job ด้วย `TenantContextService.run(job.companyId, ...)` เพื่อให้ค่า Embedding ไปหักจาก `CreditWallet` ของบริษัทเจ้าของสินค้านั้น! (และระยะยาวค่อยย้ายจาก `setInterval` 5s ไปคิว BullMQ `bg-catalog-index`)
3. **[knowledge-retrieval.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/knowledge-retrieval.service.ts#L78-L81):** เปลี่ยน `this.scopes.forLineDeployment()` เป็น `forCurrentTenant()` และเปลี่ยน `cachedEntityMarkers` จากตัวแปรเดียวเป็น `LRU<companyId, readonly string[]>` (ไม่งั้นคำศัพท์สินค้าของร้านขนส่งจะไปปนกับร้าน E-Commerce!)
4. **Feature Gating per Company:** แทนที่ `CommerceFeatureService` ที่อ่าน global env `PRODUCT_ENABLED` / `PRODUCT_RAG_ENABLED` / `PRODUCT_SEMANTIC_ENABLED` ด้วย `EntitlementService.canUse(companyId, 'PRODUCT_RAG')` เพื่อให้เปิด/ปิดระบบสินค้าได้รายบริษัทตามแพ็กเกจ (และ fallback ไป env เมื่อ `IS_SAAS=false`)
5. **Custom Business Presets (Scalability ระยะยาว):** ปัจจุบัน preset อยู่ในโค้ด (`BUSINESS_PRESETS`) ซึ่งดีมากสำหรับ performance และความแม่นยำของ LLM prompt (เพราะมี lexicon + prompt เฉพาะทาง) · ถ้าในอนาคตอยากให้บริษัทเพิ่ม custom field ย่อยเองได้ ค่อยเพิ่มตาราง `CompanyCatalogField` เสริมบน base preset โดยยังคง gateway เดียวคือ `loadCatalogFields(prisma, scope)`

---

### 6.6 API Messaging (Get / Read / Send / Room History / Message History) ทุกช่องทาง

| ช่องทาง | Endpoints หลัก | แยก `companyId` แล้วหรือยัง? | สิ่งที่ต้องแก้ |
|---|---|---|---|
| **LINE** | `GET/POST /api/line/conversations/*`, `/api/conversations/*` ([line.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/line/inbox/line.controller.ts)) | ❌ **ยังไม่แยกเลย** (`LineConversation`, `LineChatHistory`, `LineMember`, `LineDelivery` ไม่มี `companyId`; Controller ไม่ส่ง `admin`) | 1. เพิ่ม `companyId` ทุกตาราง LINE + backfill<br>2. ทุก method ใน `LineWebhookService` อ่าน `companyId` จาก `TenantContext` และใส่ `where: { companyId, ... }` ทุก query (list, get messages, mark read, send text/image, pause/resume/hold, stats, deliveries, failed webhooks)<br>3. `LineWebhookAdapter` แนบ `{ companyId, lineChannelId }` เข้า BullMQ job จาก `LineSignatureGuard`<br>4. `LineDeliveryService` / `LineReplyService` / `LineAdminService` ดึง token ด้วย `credentials.forCompany(companyId)` / `forChannel(lineChannelId)` แทน `forDeployment()` |
| **Facebook** | `GET/POST /api/admin/channels/facebook/conversations/*` ([channel-inbox.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/core/inbox/channel-inbox.controller.ts)) | 🟢 **Inbox แยกแล้ว** (`ChannelInboxService` ใช้ `scopes.forAdmin(admin)` ทุก method) | 1. ห่อ inbound worker ด้วย `TenantContext.run(companyId)`<br>2. ใส่ prefix `t:{companyId}:` ให้ Redis mute/session/context/turnMeta<br>3. เปลี่ยน FK ใน `Channel*` เป็น composite FK |
| **App (Web/Mobile Widget)** | `POST /api/app/v1/sessions`, `GET/POST /api/app/v1/messages` ([app-message.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/app/app-message.controller.ts)) + Admin Inbox | 🟡 **DB & Read/Send แยกตาม `guest.companyId` แล้ว แต่ตอนสร้าง Session ยังไม่แยก** | 1. `AppSessionService.create()` รับ `X-App-Key` (lookup จาก `AppWidgetChannel`) เพื่อระบุ `companyId` + ตรวจ `Origin` กับ `allowedOrigins` ของบริษัทนั้น (fallback ไป singleton เฉพาะ `IS_SAAS=false`)<br>2. ห่อ `AppMessageService.send()` ด้วย `TenantContext.run(guest.companyId, ...)` |
| **Unified Inbox** | `GET /api/admin/inbox/conversations[/counts\|/:id]` ([inbox.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/inbox/inbox.service.ts)) | 🟡 **Facebook แยกแล้ว, LINE ยังไม่แยก** | ส่ง `companyId` เข้า `line.findInboxRooms(companyId, ...)`, `line.countInboxRooms(companyId)`, `line.findInboxRoom(companyId, id)` |
| **Admin AI Chat** | `/api/admin/ai-chat/*` ([admin-chat.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/ai-chat/admin-chat.service.ts)) | 🟡 **ห้องส่วนตัวแยกตาม `adminMemberId` แต่ `listAllRooms/Messages` ไม่แยก** | เพิ่ม `companyId` ใน `AdminChatRoom` · `owner` ดูได้เฉพาะห้องของบริษัทตัวเอง (`where: { companyId }`) · `dev` ดูตาม `X-Company-Id` หรือดูได้ทั้งหมด |

---

### 6.7 Billing, Wallet & Topup Isolation

- **Schema พร้อมเกือบ 100%:** `CreditWallet`, `CreditTopupHistory`, `CreditReservation`, `AiUsageEvent` มี `companyId` อยู่แล้ว (เพิ่ม `companyId` บน `CreditBudget` และ `CreditLedger` เพื่อเปิด RLS)
- **สิ่งที่ต้องแก้ในโค้ด:**
  1. [credit.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/usage/credit-point/credit.service.ts): แทนทุกจุด `this.companyService.getCompanyId()` (6 จุด!) ด้วย `this.tenantContext.requireCompanyId()` (หรือรับ `companyId` ตรง ๆ)
  2. [admin-bill.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/bill/admin-bill.service.ts):
     - `createTopup`: ใช้ `companyId` ของ admin ผู้ขอเติม → บันทึกสลิปลงโฟลเดอร์ `tenants/{companyId}/bill-slips/...`
     - `getHistory`: กรองด้วย `companyId` ของบริษัทตัวเองเท่านั้น (ส่วน `dev` ที่ไม่ได้ส่ง `X-Company-Id` บน endpoint platform สามารถดูคำขอ `PENDING` ของทุกบริษัทเพื่อกดอนุมัติได้!)
     - `confirmTopup` / `rejectTopup`: **ตรวจสอบแล้ว!** ใช้ `topup.companyId` เพื่อเติมเข้า `CreditWallet` ของบริษัทเจ้าของสลิป (ตรวจให้แน่ใจว่า `ensureWallet(topup.companyId)` ใช้ `topup.companyId` เสมอ ไม่ใช่ singleton) + บันทึก `TenantAuditLog`
  3. [admin-wallet.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/wallet/admin-wallet.service.ts) & [admin-usage.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/usage/admin-usage.service.ts): แทน `companyService.getCompanyId()` ด้วย `TenantContext` และตรวจสอบ `getUsageAllAdmin` / `getReplyLog` ให้ filter เฉพาะ `companyId` ตัวเอง
  4. **Self-Service Payment (Phase 6):** เพิ่ม Payment Gateway Webhook (Omise PromptPay / Stripe) ที่ verify signature + idempotency key `topup:gw:{chargeId}` → auto-credit เข้า `CreditWallet` ของ `companyId` โดยไม่ต้องรอ `dev` กดอนุมัติ

---

## 7. Clean Scalable Project Structure & Best Practices

### 7.1 โครงสร้างโฟลเดอร์ใหม่ (Clean, ไม่พันกัน, Zero Circular Dependency)

```text
src/
├── infra/
│   ├── tenancy/                          # [NEW] Global Module — หัวใจของ Dual-Mode SaaS
│   │   ├── tenancy.module.ts
│   │   ├── deployment-mode.service.ts    # อ่าน IS_SAAS + LICENSE_KEY + Boot Safety Guard
│   │   ├── tenant-context.service.ts     # AsyncLocalStorage<{ companyId, actorRole, mode }>
│   │   ├── tenant-redis.service.ts       # Auto-prefix Redis wrapper (t:{companyId}:*)
│   │   ├── cache-invalidation.bus.ts     # Shared Redis pub/sub backplane สำหรับ LRU
│   │   ├── entitlement.service.ts        # Plan/Subscription (SaaS) vs Env/License (Dedicated)
│   │   └── guards/
│   │       ├── saas-mode.guard.ts        # @SaasOnly() / @DedicatedOnly()
│   │       └── tenant-context.interceptor.ts # ผูก HTTP Admin request → TenantContext (รวม X-Company-Id ของ dev)
│   ├── prisma/
│   │   ├── prisma.service.ts
│   │   └── prisma-rls.extension.ts       # [NEW] SET LOCAL app.current_company_id (PgBouncer-safe)
│   └── storage/                          # prefix tenants/{companyId}/...
│
├── modules/
│   ├── saas/                             # [NEW] Mount/Enable เฉพาะเมื่อ IS_SAAS=true
│   │   ├── onboarding/                   # Public signup, verify email, create workspace
│   │   ├── invitations/                  # Invite team members
│   │   ├── plans/                        # Plan & Subscription management
│   │   ├── payment-gateway/              # Omise / Stripe webhook auto-topup
│   │   └── super-admin/                  # Platform Console สำหรับ dev (companies, all topups, health)
│   │
│   ├── chatbot/                          # [UNTOUCHED SIGNATURE] Chat Core Pipeline ไม่ต้องแก้พารามิเตอร์!
│   ├── knowledge/                        # อ่าน companyId จาก TenantContext + Per-Company LRU
│   ├── products/                         # ใช้ CommerceScope จาก TenantContext + Multi-company indexer
│   ├── channels/                         # LINE / FB / App แนบ companyId ตั้งแต่ ingress -> worker -> TenantContext
│   ├── decision-log/                     # อ่าน companyId จาก TenantContext
│   ├── usage/                            # CreditService / AiBilling อ่าน companyId จาก TenantContext
│   └── admin/                            # ทุก controller/service scope ผ่าน TenantContext
```

### 7.2 PostgreSQL Defense-in-Depth (RLS + PgBouncer + pgvector 0.8+)

อ้างอิง Production Best Practices สำหรับ NestJS + Prisma + PostgreSQL + PgBouncer (Transaction Mode):

1. **Composite Foreign Keys `(id, companyId)` ทุกตารางลูก:** ป้องกันระดับ Database ไม่ให้แถวของบริษัท A ชี้ FK ไปหาแถวของบริษัท B ได้แม้ในบั๊กของโค้ด (ใช้ pattern เดียวกับที่ `Product` และ `Customer` ทำอยู่แล้ว)
2. **PostgreSQL Row-Level Security (RLS) เป็นด่านกันพลาดชั้นที่ 2:**
   - แยก DB role: `app_user` (ไม่มีสิทธิ์ superuser/owner) สำหรับรันแอพ และ `db_owner` (Direct URL ไม่ผ่าน PgBouncer) สำหรับรัน `prisma migrate` เท่านั้น
   - เปิด `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` บนทุก tenant table ด้วย policy:
     ```sql
     CREATE POLICY tenant_isolation ON "answerPattern"
       AS RESTRICTIVE FOR ALL TO app_user
       USING (
         current_setting('app.bypass_rls', true) = 'on'
         OR "companyId" = nullif(current_setting('app.current_company_id', true), '')::uuid
       )
       WITH CHECK (
         current_setting('app.bypass_rls', true) = 'on'
         OR "companyId" = nullif(current_setting('app.current_company_id', true), '')::uuid
       );
     ```
   - **PgBouncer Transaction-Mode Safety:** ห้ามใช้ session-level `SET` เด็ดขาด! ต้องใช้ **`SELECT set_config('app.current_company_id', $1, true)`** (`is_local = true`) ภายใน transaction เดียวกับ query เท่านั้น เพื่อไม่ให้ context ค้างไปติด connection ของลูกค้าคนถัดไป
3. **pgvector Multi-Tenant Performance (แก้ปัญหา Recall Collapse):**
   - ใส่ `companyId` ลงในตาราง `answerPatternVector`, `microKnowledgeVector`, `productVectors` โดยตรง
   - ใน query ค้นหา vector (pgvector >= 0.8.0) ใช้ **Iterative Scan** + re-sort ใน CTE:
     ```sql
     SET LOCAL hnsw.iterative_scan = 'relaxed_order';
     WITH candidates AS MATERIALIZED (
       SELECT v."answerPatternId", (1 - (v.embedding <=> $1::vector))::float8 AS score
       FROM "answerPatternVector" v
       WHERE v."companyId" = $2::uuid AND v."active" = true AND v."embeddingModel" = $3
       ORDER BY v.embedding <=> $1::vector
       LIMIT 20
     )
     SELECT ... FROM candidates ORDER BY score DESC;
     ```
   - **Scale Path (>1M vectors):** เมื่อจำนวน vector โตมาก ใช้ **Hash Partitioning 16–32 buckets ตาม `companyId`** + local HNSW index ต่อ partition + iterative scan (ไม่ต้องสร้าง partition ใหม่ทุกครั้งที่มีลูกค้าสมัคร!)

---

## 8. Step-by-Step Implementation Roadmap (Phase 0 – Phase 7)

> **กลยุทธ์ไม่ชนกับ Branch Chat Core Pipeline:** แตกเป็น PR เล็ก ๆ เรียงตาม Phase · **Phase 0** merge เข้า base branch ร่วมก่อน เพื่อวาง `TenantContextService` (`AsyncLocalStorage`) — หลังจากนั้น Phase 1–7 จะแทบไม่ต้องแตะไฟล์ใน `src/modules/chatbot/**` เลย!

### Phase 0: Foundation — Tenancy Kernel & Dual-Mode Guard (PR แรก, Zero Breaking Change)
- [ ] สร้าง `src/infra/tenancy/`:
  - `DeploymentModeService` (`IS_SAAS`, optional `LICENSE_KEY`, Boot-time Guard ตรวจ `company.count() > 1` เมื่อ `IS_SAAS=false`)
  - `TenantContextService` (`AsyncLocalStorage<{ companyId: string; mode: 'tenant' | 'platform'; actorRole?: AdminRole }>`)
  - `TenantRedisService` (wrapper auto-prefix `t:{companyId}:` — เมื่อ `IS_SAAS=false` สามารถเลือกใช้ prefix ใหม่พร้อม fallback หรือใช้ prefix เดียวกันไปเลยหลัง deploy)
  - `CacheInvalidationBus` (shared Redis pub/sub channel แนบ `{ companyId, instanceId }`)
  - `@SaasOnly()` / `@DedicatedOnly()` + `SaasModeGuard`
  - `TenantContextInterceptor` (ผูก `AdminRequest` → `TenantContext`, รองรับ `X-Company-Id` สำหรับ `dev`)
- [ ] แก้ `CompanyService.getCompanyId()` ให้คืนค่าจาก `TenantContextService.getCompanyId()` ก่อน ถ้าไม่มีและ `IS_SAAS=false` ค่อย fallback ไป singleton เดิม (ถ้า `IS_SAAS=true` ให้ throw!)
  - *จุดนี้จุดเดียวทำให้ service เดิมที่เรียก `getCompanyId()` เริ่มแยกบริษัทอัตโนมัติทันทีที่อยู่ใต้ `TenantContext`!*
- [ ] แก้ `CommerceScopeService.forLineDeployment()` → เปลี่ยนชื่อ/เพิ่ม `forCurrentTenant()` อ่านจาก `TenantContextService` (fallback ไป single-company เฉพาะ `IS_SAAS=false`)
- [ ] ห่อจุดเข้าของ Chat Pipeline แค่ 1 จุดใน [message-processor.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/conversation/message/message-processor.service.ts) (รับ `companyId` จาก `ConversationThread.companyId`)

### Phase 1: Database Schema Migration & Composite FKs (Zero-Downtime Backfill)
- [ ] สร้าง Migration ชุดที่ 1 (Additive — ปลอดภัยกับข้อมูลเดิม 100%):
  1. เพิ่มคอลัมน์ใหม่บน `Company` (`slug`, `status`, `defaultLanguage`, `timezone`, `createdByAdminId`) และ `AdminMember` (`status`, `emailVerifiedAt`, `lastLoginAt`, `@@unique([id, companyId])`)
  2. เพิ่ม `companyId` (nullable ชั่วคราว) + `lineChannelId` (nullable) บน `LineMember`, `LineConversation`, `LineChatHistory`, `LineDelivery`, `ProcessedLineWebhookEvent`, `LineFollowerSnapshot`, `LineChatImportBatch`, `LineChatImportThread`, `AdminNotification`, `AiProviderSetting`, `AnswerPatternVector`, `MicroKnowledgeVector`, `AdminChatRoom`, `Member`, `UserPayment`, `CreditBudget`, `CreditLedger`
  3. เพิ่ม `companyId` บน `AiSetting`, `AnswerPattern`, `MicroKnowledge`, `RichMenuTemplate`, `RichMenuReply` (copy จาก `tenantId` ถ้ามี ไม่งั้น backfill จาก `SELECT id FROM company LIMIT 1`)
  4. เพิ่ม `LineConversation.activeTurnId` และ `LineConversation.activeUntil` (สำหรับแก้ F2)
  5. สร้างตารางใหม่: `Plan`, `CompanySubscription`, `AppWidgetChannel`, `CompanyMembership`, `AdminInvitation`, `TenantAuditLog`
- [ ] รัน SQL Backfill script ใน migration เดียวกัน (เติม `companyId` จาก company แรกสำหรับข้อมูลเก่าทุกแถว)
- [ ] สร้าง Migration ชุดที่ 2 (Constraints & Indexes):
  1. ตั้ง `companyId NOT NULL` (ยกเว้น `AiProviderSetting`, `AdminChatRoom`, `TenantAuditLog`, `AdminMember` ที่ `dev` เป็น null ได้)
  2. เปลี่ยน global `@unique` ที่ชนกันทั้งหมด (`LineMember.lineUserId`, `LineFollowerSnapshot.date`, `LineChatHistory.lineMessageId`, `LineDelivery.key`, `ProcessedLineWebhookEvent.webhookEventId`, `AiProviderSetting.scope`, `CreditReservation.operationKey`, `CreditLedger.idempotencyKey`, `Member.*`) ให้เป็น composite unique กับ `companyId`
  3. เพิ่ม Composite FKs `(id, companyId)` และ composite indexes ตามตารางในหัวข้อ 4

### Phase 2: Knowledge, AI Settings, Rich Menu & Cache Isolation
- [ ] **Knowledge:**
  - แก้ [admin-knowledge-pattern.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/knowledge/admin-knowledge-pattern.service.ts) (`list`, `count`, `create`, `update`, `remove`) ให้บังคับ `where: { companyId }` ทุกจุด!
  - แก้ [admin-knowledge-micro.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/knowledge/admin-knowledge-micro.service.ts), `AnswerPatternService`, `MicroKnowledgeService`, `SemanticSearchService`, `AnswerPatternVectorRepository`, `MicroKnowledgeVectorRepository` ให้รับ `companyId` จาก `TenantContext` + บันทึก `companyId` ลงตาราง `*Vector` + เปิด `hnsw.iterative_scan`
  - Refactor [answer-pattern-cache.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/knowledge/answer-pattern-cache.service.ts) เป็น Per-Company LRU + `CacheInvalidationBus` (`companyId`)
- [ ] **AI Settings & Provider:**
  - แก้ [admin-ai-setting.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/ai-setting/admin-ai-setting.service.ts) & AI setting reader ให้ query ด้วย `companyId` จาก `TenantContext`
  - แก้ `AiProviderSettingsService` ให้ lookup แบบ `tenant override -> platform default (companyId=null) -> env`
  - อุด IDOR ใน [admin-ai-provider-settings.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/ai/ai-setting/admin-ai-provider-settings.service.ts) (`updateEnabled` ต้องเช็ค `target.companyId === actor.companyId`)
- [ ] **Rich Menu:**
  - แทนที่ `lineChannelTenantId()` ด้วย `TenantContext`
  - Refactor [rich-menu-reply-cache.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/chatbot/menu/rich-menu-reply-cache.service.ts) เป็น Per-Company LRU + `CacheInvalidationBus`
  - แก้ `line-rich-menu.client.ts` ให้เรียก `credentials.forCompany(companyId)` แทน `forDeployment()`

### Phase 3: Channels (LINE, Facebook, App), Messaging APIs & Real-Time WebSocket
- [ ] **LINE End-to-End Multi-Tenant:**
  - `LineSignatureGuard` แนบ `lineChannel: { id, companyId, botUserId }` ไว้บน request → `LineWebhookAdapter` ส่ง `{ companyId, lineChannelId, event }` ลง queue
  - `LineEventsProcessor` ห่อ execution ด้วย `TenantContextService.run(companyId, ...)` + เปลี่ยนจาก in-memory `Map` (F2) เป็น DB lock (`LineConversation.activeTurnId/activeUntil`)
  - แก้ `LineChannelAdapter`, `LineMemberRepository`, `LineWebhookService`, `LineDeliveryService`, `LineReplyService`, `LineAdminService`, `LineWebhookHealthService`, `LineChatImport*` ให้ scope `companyId` ทุก query และใช้ `credentials.forCompany(companyId)` / `forChannel(lineChannelId)`
  - ปิด bare route `POST /api/line/webhooks` เมื่อ `IS_SAAS=true`
- [ ] **Facebook End-to-End Polish:**
  - `ChannelEventsProcessor` ห่อ execution ด้วย `TenantContextService.run(companyId, ...)`
  - ปิด `FACEBOOK_*` env fallback เมื่อ `IS_SAAS=true` + เพิ่ม Redis pub/sub invalidate ใน `FacebookCredentialService` (และ `LineCredentialService`)
- [ ] **App Widget Multi-Tenant:**
  - เพิ่ม Admin CRUD สำหรับ `AppWidgetChannel` (`publicKey`, `allowedOrigins`)
  - `AppSessionService.create()` resolve `companyId` จาก header `X-App-Key` (fallback ไป singleton เฉพาะ `IS_SAAS=false`) + `AppClientGuard` ตรวจ CORS/Origin ตาม `allowedOrigins` ของบริษัทนั้น
  - `AppMessageService.send()` ห่อด้วย `TenantContextService.run(guest.companyId, ...)`
- [ ] **Unified Inbox, Notifications & WebSockets:**
  - [inbox.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/channels/inbox/inbox.service.ts): ส่ง `companyId` ให้ฝั่ง LINE ด้วย
  - [notification.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/notification/notification.service.ts): บันทึกและ query `AdminNotification` ด้วย `companyId` + `conversationId`
  - [notification.gateway.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/notification/notification.gateway.ts): จับ admin join room `company:{companyId}` และ `server.to(room).emit(...)` แทน global `server.emit()` + ติดตั้ง `@socket.io/redis-adapter`
- [ ] **Redis Keys Scoping:**
  - เปลี่ยน `UserSessionService`, `LoadContextService`, `TurnMetaStore`, `PipelineSwitchService`, `AiBudgetService`, `RateLimitService`, `BanService`, `SpamDetectorService` มาใช้ `TenantRedisService`

### Phase 4: Product Multi-Business, Decision Log, Billing, Analytics & Admin APIs
- [ ] **Product Multi-Business Unlock:**
  - แก้ `ProductRetrievalService`, `ProductIndexService` (loop per company + `TenantContext.run`), `KnowledgeRetrievalService` (`cachedEntityMarkers` LRU per company)
  - ผูก `CommerceFeatureService` กับ `EntitlementService`
- [ ] **Decision Log & Unanswered Questions:**
  - แก้ `DecisionLogService`, `DecisionLogQueryService`, `UnansweredQuestionService` ให้ใช้ `TenantContext` + retention per plan
- [ ] **Billing, Wallet & Usage:**
  - แก้ `CreditService`, `AdminBillService`, `AdminWalletService`, `AdminUsageService` ให้ scope ด้วย `TenantContext`
  - เพิ่ม platform view สำหรับ `dev` ดู pending topups ทุกบริษัท + กด approve/reject พร้อม `TenantAuditLog`
- [ ] **Analytics, Users, Admin AI Chat & Storage:**
  - แก้ SQL ทุกตัวใน [admin-analytics.repository.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/analytics/admin-analytics.repository.ts) (`chatActivity`, `followers`, `followerBaseline`, `revenue`) ให้ filter `companyId`
  - แก้ [users.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/users/users.service.ts) (`Member`, `LineMember`) ให้ filter `companyId`
  - แก้ [admin-chat.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/ai-chat/admin-chat.service.ts) ให้ `listAllRooms`/`listAllMessages` filter `companyId`
  - แก้ `FileStorageService` callers ให้ prefix `tenants/{companyId}/...` ทุกการอัปโหลด

### Phase 5: Queue Isolation, Fair Scheduling & PostgreSQL RLS
- [ ] แยก BullMQ queues: `chat-line` (SLA 50s), `chat-channels` (FB/other), `bg-catalog-index`, `bg-import`, `bg-maintenance`
- [ ] เพิ่ม Per-Tenant Ingress Rate Limit + Per-Tenant In-Flight Concurrency Cap ใน worker
- [ ] เปิด PostgreSQL RLS (`ENABLE` + `FORCE`) บนทุก tenant table + `PrismaRlsExtension` (`set_config(..., true)`) + แยก DB role `app_user` vs `db_owner`
- [ ] แยก Redis BullMQ (`noeviction`) ออกจาก Redis Cache (`allkeys-lru`)

### Phase 6: Full SaaS Product Features (`src/modules/saas/` — Active เมื่อ `IS_SAAS=true`)
- [ ] **Company & Role Management:**
  - แก้ [company.service.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/company/company.service.ts) & [company.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/company/company.controller.ts): เมื่อ `IS_SAAS=true` ให้ `dev` เรียก `POST /api/admin/company/add` สร้างบริษัทใหม่ได้ไม่จำกัด (ไม่ทับบริษัทเดิม!) + list บริษัททั้งหมด + ล็อก `owner` ให้แก้ได้เฉพาะบริษัทตัวเอง
  - แก้ [admin-auth.controller.ts](file:///home/codeine/document/mine/chatbot-agents/src/modules/admin/auth/admin-auth.controller.ts): `POST /api/admin/auth/add` ส่ง `companyId` ของผู้สร้าง (หรือ `body.companyId` กรณี `dev` สร้าง owner/admin ให้บริษัทใดบริษัทหนึ่ง!)
- [ ] **Self-Service Signup & Onboarding (`@SaasOnly()`):**
  - `POST /api/saas/signup`: สร้าง `Company` + `AdminMember (owner)` + `CompanyMembership` + `CreditWallet` (trial credit) + `CompanySubscription (TRIALING)` + default `AiSetting` ใน 1 transaction
  - Email Verification + Forgot/Reset Password + Refresh Token/Logout + Team Invitations (`AdminInvitation`) + Switch Workspace (ถ้า 1 อีเมลมีหลายบริษัท)
- [ ] **Plans, Entitlements & Automated Billing (`@SaasOnly()`):**
  - CRUD `Plan` / `CompanySubscription` (สำหรับ `dev`)
  - Payment Gateway Webhook (Omise PromptPay / Stripe) + auto-credit + Receipt/Tax Invoice + Low-Balance Alert
  - Tenant Status Guard: บล็อก/พักการตอบบอทอัตโนมัติเมื่อ `Company.status` เป็น `SUSPENDED` หรือ `CompanySubscription.status` เป็น `EXPIRED`
- [ ] **Compliance & Operations:**
  - Structured logging + metrics แนบ `companyId` ทุก log line
  - Tenant Offboarding / Data Export / Hard-Delete job (ลบ DB + R2 `tenants/{companyId}/` + Redis keys)
  - ปิดช่องโหว่เดิมที่กระทบ SaaS: F1 (ห้ามเก็บ password plaintext ใน `lineChatHistory`), F8 (retention `rawEvent`), F9 (alert `lineDelivery` status `UNKNOWN`)

### Phase 7: Hardening & Parallel Merge Hygiene
- [ ] รันชุดเทสต์ Cross-Tenant Isolation E2E ทั้งโหมด `IS_SAAS=true` และ Regression Suite โหมด `IS_SAAS=false`
- [ ] Load test จำลอง Noisy Neighbor (บริษัท A ยิง 50 msg/s พร้อมบริษัท B ยิง 1 msg/s — ตรวจว่า latency ของบริษัท B ไม่พุ่งและ LINE replyToken ไม่หมดอายุ)

---

## 9. Zero-Downtime Migration & Backward Compatibility (`IS_SAAS=false`)

การันตีว่าลูกค้าเดิมแบบเจ้าละแอพ **อัปเดตโค้ดใหม่ได้โดยไม่พัง**:

1. **Default Env:** `IS_SAAS` ถ้าไม่ตั้งค่า = `false` (Dedicated Mode)
2. **Database Backward Compatibility:**
   - ทุกแถวเก่าถูก backfill `companyId = (SELECT id FROM company ORDER BY "createdAt" ASC LIMIT 1)` ใน migration
   - แอพของลูกค้าเก่าที่มี 1 `Company` จะผ่าน Boot-Time Guard และทุก query จะ scope ไปที่บริษัทเดียวนั้นอัตโนมัติ
3. **API Backward Compatibility (เฉพาะ `IS_SAAS=false`):**
   - `POST /api/line/webhooks` (bare route ไม่มี `:channelKey`) ยังทำงานได้ปกติ
   - `POST /api/app/v1/sessions` (ไม่ต้องส่ง `X-App-Key`) ยังทำงานได้ปกติ
   - `AdminMember` เก่าที่ `companyId = null` และ `dev` ที่ไม่ส่ง `X-Company-Id` ยังทำงานได้เหมือนเดิมผ่าน singleton fallback
   - `POST /api/admin/auth/owner` (`AdminBootstrap`) และ env `PRODUCT_ENABLED`, `REGISTRATION`, `LINE_CHANNEL_*` ยังทำงานเหมือนเดิมทุกประการ
4. **Upgrade Path (ลูกค้า Dedicated อยากย้ายเข้า SaaS กลางในอนาคต):**
   - เพราะทุกตารางใช้โครงสร้าง `companyId` + composite unique แบบเดียวกันหมด สามารถ dump ข้อมูลของ `companyId` นั้นแล้ว import เข้า SaaS database ได้เลยโดยไม่ชน PK/Unique key!

---

## 10. SaaS Verification & Cross-Tenant Isolation Test Checklist

ก่อนเปิดใช้งาน `IS_SAAS=true` บน Production ต้องผ่านเทสต์อัตโนมัติทุกข้อต่อไปนี้ (สร้าง 2 บริษัท: **Company A [TRANSPORT]** และ **Company B [ECOMMERCE]** ใน DB เดียวกัน):

- [ ] **Auth & RBAC Isolation:**
  - `owner A` / `admin A` ส่ง `X-Company-Id: B` → ได้ `403 Forbidden` ทุก endpoint
  - `owner A` สร้าง admin ใหม่ → ได้ `companyId = A` อัตโนมัติ, ไม่สามารถสร้าง `dev` หรือระบุ `companyId = B` ได้
  - `dev` สร้าง Company A และ Company B ได้ทั้งคู่ · สลับ `X-Company-Id` ไปมาแล้วเห็น/แก้ได้ตรงบริษัท · ยิง tenant endpoint โดยไม่ส่ง `X-Company-Id` ตอน `IS_SAAS=true` → ได้ `400`
- [ ] **Knowledge & AI Setting Isolation:**
  - สร้าง `AnswerPattern`, `MicroKnowledge`, `AiSetting` ใน A → B ลิสต์ไม่เห็น, ยิงแชทใน B (ทั้ง exact, BM25, และ pgvector) **ต้องไม่เจอคำตอบของ A**
  - แก้ Knowledge ใน A → Redis pub/sub invalidate เฉพาะ cache ของ A, cache ของ B ยัง hit ปกติ
- [ ] **Product Multi-Business Isolation:**
  - A เปิด `TRANSPORT` + เพิ่มรอบรถ (`ProductSlot`), B เปิด `ECOMMERCE` + เพิ่มเสื้อผ้า (`color/size`)
  - ลูกค้าทักแชท A ถามรอบรถ → Product RAG ตอบด้วย `TRANSPORT` preset และเห็นเฉพาะสินค้าของ A
  - ลูกค้าทักแชท B ถามราคาเสื้อ → Product RAG ตอบด้วย `ECOMMERCE` preset และเห็นเฉพาะสินค้าของ B
  - `ProductIndexService` index สินค้าของ A → หักเครดิตจาก `CreditWallet` ของ A เท่านั้น (B ไม่ลด!)
- [ ] **Channels & Messaging Isolation (LINE / Facebook / App / Inbox):**
  - LINE webhook ของ A ใช้ secret/token ของ A · ส่งข้อความ/อ่านแชท/มาร์คอ่านใน Inbox ของ A ไม่สามารถเข้าถึง `conversationId` ของ B ได้ (`404`)
  - Facebook webhook ของ A ใช้เพจ A, App widget key ของ A สร้าง session ใน A · ยิง `POST /api/line/webhooks` (bare) ตอน `IS_SAAS=true` → `401/404`
  - Notification ของแชท A ส่ง WebSocket ไปเฉพาะ admin ใน room `company:A` เท่านั้น (socket ของ `admin B` ไม่ได้รับ event!)
- [ ] **Billing, Decision Log & Analytics Isolation:**
  - แชทใน A หักเครดิต A และเขียน `DecisionLog` / `AiUsageEvent` ของ A · B ดู Bill History, Wallet, Usage, Analytics, Decision Log, Unanswered Questions เห็นเฉพาะของ B เท่านั้น
  - A เติมสลิป → `dev` กด confirm → เครดิตเข้า wallet A เท่านั้น
- [ ] **PostgreSQL RLS Proof:**
  - ยิง raw query ผ่าน `app_user` ใน context ของ A ไปขอ `SELECT * FROM "answerPattern" WHERE id = '<id ของ B>'` → Postgres คืน `0 rows`
- [ ] **Dedicated Mode Regression (`IS_SAAS=false`):**
  - รัน unit/integration test เดิมทั้งหมด + bare LINE webhook + App chat ไม่มี `X-App-Key` + `AdminBootstrap` → ผ่าน 100%
  - ทดสอบเปิด `IS_SAAS=false` กับ DB ที่มี 2 companies → แอพ refuse to boot ทันที
