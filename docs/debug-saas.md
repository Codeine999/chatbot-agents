# Debug Report — branch `saas` เทียบกับ `docs/saas.md`

> **ขอบเขต:** branch `saas` commit `d08155e..dc4714a` (Phase 0–7) ตรวจวันที่ 2026-12-07 · ตรวจรอบสอง 2026-12-08 (เพิ่ม S-38–S-50)
> **ที่มา:** รวมผลรีวิวของ Claude (C) และ Gemini (G) **ทุกข้อตรวจจากการอ่านโค้ดจริง** (ยังไม่ได้รันระบบ ข้อที่เป็นการอนุมานจะเขียนกำกับว่า "ต้องยืนยันด้วยการทดสอบ") ข้อที่ระดับความรุนแรงต่างจากรายงานต้นทางแยกไว้ใน [ภาคผนวก A](#ภาคผนวก-a--ข้อที่ปรับระดับจากรายงานต้นทาง)
> **สถานะ build:** `tsc` ผ่านใน `src/` (มี 13 error ใน spec/fixture) · jest ชุด SaaS 23/23 ผ่าน แต่ทั้งหมดเป็น mock prisma · ยังไม่ได้รัน integration test กับ DB จริง
> **สรุป:** ยังไม่พร้อม merge — ทั้งหมด 50 ข้อ ยังไม่ถูกแก้สักข้อ · P0 17 ข้อ (6 ข้อทำให้โหมด `IS_SAAS=false` เดิมพังด้วย) · P1 14 · P2 18 · P3 1

**ระดับ:** P0 = ห้าม merge · P1 = ต้องแก้ก่อนเปิดใช้ SaaS · P2 = ยังไม่ครบตามแผน / เสี่ยงตอน scale · P3 = เล็กน้อย
**โหมดที่กระทบ:** `SaaS` = `IS_SAAS=true` · `Dedicated` = `IS_SAAS=false` (ลูกค้าเดิม) · `ทั้งคู่`

---

## สารบัญ

- [สถานะปัจจุบัน (2026-12-08)](#สถานะปัจจุบัน-2026-12-08)
- [แผน `saas.md` ครอบคลุมแค่ไหน](#แผน-saasmd-ครอบคลุมแค่ไหน)
- [ต้นเหตุร่วม (แก้ 3 จุดนี้ปิดปัญหาได้ครึ่งหนึ่ง)](#ต้นเหตุร่วม)
- [ตารางสรุป](#ตารางสรุป)
- [P0 — ห้าม merge](#p0--ห้าม-merge)
- [P1 — ต้องแก้ก่อนเปิดใช้ SaaS](#p1--ต้องแก้ก่อนเปิดใช้-saas)
- [P2 — ยังไม่ครบตามแผน / เสี่ยงตอน scale](#p2--ยังไม่ครบตามแผน--เสี่ยงตอน-scale)
- [P3 — เล็กน้อย](#p3--เล็กน้อย)
- [พฤติกรรม pipeline เทียบกับของเดิม](#พฤติกรรม-pipeline-เทียบกับของเดิม)
- [Performance: Redis / Queue / DB](#performance-redis--queue--db)
- [ลำดับการแก้ (แบ่ง PR)](#ลำดับการแก้-แบ่ง-pr)
- [Checklist ยืนยันหลังแก้](#checklist-ยืนยันหลังแก้)
- [ความพร้อมหลังแก้ครบ + ความเสี่ยงที่เหลือ](#ความพร้อมหลังแก้ครบ--ความเสี่ยงที่เหลือ)
- [ภาคผนวก A — ข้อที่ปรับระดับจากรายงานต้นทาง](#ภาคผนวก-a--ข้อที่ปรับระดับจากรายงานต้นทาง)

---

## สถานะปัจจุบัน (2026-12-08)

- branch `saas` ยังอยู่ที่ `dc4714a` (commit เดิมกับรอบรีวิวแรก) → **S-01–S-37 ยังอยู่ครบทุกข้อ**
- รอบสองพบเพิ่ม 13 ข้อ: S-38–S-50 ส่วนใหญ่คือ **route หลังบ้านที่ควบคุมของทั้ง platform แต่เปิดให้ owner ของบริษัทลูกค้า**
- ทุกข้อมีแนวทางแก้แล้ว แต่ความพร้อมลงมือต่างกัน:

| กลุ่ม | ข้อ | หมายเหตุ |
|---|---|---|
| แก้ได้ทันทีตามที่เขียน | ที่เหลือทั้งหมด | มีตำแหน่งโค้ดและวิธีแก้ชัดเจน |
| ต้องตัดสินใจเชิง product ก่อน | S-06, S-12, S-14, S-21, S-40, S-50 | payment gateway หรืออนุมัติมือ · มีระบบส่ง email หรือไม่ · จำนวนวัน/เครดิต trial · เก็บรหัส member แบบถอดได้หรือไม่ · บริษัทเลือก model เองได้หรือไม่ · จะรับ business type ที่ยังไม่มี preset หรือไม่ |
| ต้องออกแบบละเอียด + ทดสอบก่อนเขียน | S-25, S-26, S-36, S-45 | ลำดับข้อความ, แยก queue, recall ของ vector, ความเป็นธรรมของคิว — แนวทางในเอกสารเป็นทิศทาง ยังไม่ใช่ design ที่พิสูจน์แล้ว |

### สิ่งที่ต้องรู้ก่อนเริ่มแก้ (แก้ผิดลำดับจะเปิดช่องโหว่)

1. **ห้าม merge S-01 ก่อน S-38–S-43** — ตอนนี้คนที่สมัครเองได้ `role = 'admin'` จึงติด 403 บน route `owner` โดยบังเอิญ พอแก้ S-01 ให้ใช้ role จาก membership ทุกคนที่สมัครและสร้างบริษัทจะเป็น `owner` แล้วเข้า route เหล่านั้นได้ทันที (route ที่เป็น `@AdminGuard()` เฉย ๆ เช่น ban และ embedding coverage เข้าได้ตั้งแต่ตอนนี้)
2. **S-17, S-33, S-34:** `CacheInvalidationBus` [ทิ้งข้อความของ instance ตัวเอง](../src/infra/tenancy/cache-invalidation.bus.ts) และไม่มี type `widget` → ต้องเพิ่ม type และ**ล้าง cache ในเครื่องตัวเองก่อน publish** เสมอ (bus เป็น best-effort ต้องมี TTL รองรับ)
3. **S-19:** มีอีกจุดที่ใช้ `AdminMember.companyId` เป็นสิทธิ์ — [admin-ai-provider-settings.service.ts:54](../src/modules/ai/ai-setting/admin-ai-provider-settings.service.ts#L54) (เปิด/ปิดสิทธิ์ AI) และค่านี้เป็นของ account ไม่ใช่ของบริษัท → owner B ปิดแล้วกระทบทุกบริษัทที่คนนั้นอยู่ ควรย้ายไปอยู่บน membership
4. **S-02 แก้แล้วยังไม่พอสำหรับ AiSetting** ดู S-44

---

## แผน `saas.md` ครอบคลุมแค่ไหน

เทียบกับ `docs/saas.md` (v2, อยู่บน branch `saas`) — **แผนยังไม่ครอบคลุมปัญหาทั้งหมด และโค้ดยังทำไม่ครบตามแผน**

**ก. แผนกำหนดไว้ แต่โค้ดไม่ได้ทำ หรือทำครึ่งเดียว** (ทำตามแผนก็ปิดได้)
S-01, S-02, S-07, S-11, S-14, S-15, S-16, S-17, S-18, S-22, S-23, S-24, S-25, S-26, S-29, S-30, S-35, S-36, S-40 (แผนกำหนด company override → platform default), S-46 (แผนกำหนด `KEELA_GLOBAL_AI_RPS`)

**ข. แผนไม่ได้พูดถึงเลย** (ทำตามแผนครบก็ยังเหลือ)

| ช่องว่างของแผน | ข้อ |
|---|---|
| ไม่มีรายการว่า route ไหนเป็นของ platform เมื่อ `IS_SAAS=true` (pause ทั้งระบบ, ราคา AI, ล้าง limit, ban, คืนเครดิต) | S-38, S-39, S-43, S-49 |
| แผนลิสต์ service ที่ต้องแก้ไม่ครบ: `CompanyService` (ระบุแค่ `getCompanyId()`), `LineChatImportService` (ระบุแค่ hook), `AdminAiUsageService`, `EmbeddingAdminService` | S-08, S-09, S-41, S-42 |
| ไม่ได้ปิด `POST /api/admin/auth/add` ใน SaaS | S-48 |
| ไม่ได้กำหนดว่า business type ที่ให้เลือกต้องมี preset | S-50 |
| ไม่ได้วางแผน lock / downtime ของ migration และการเช็คจำนวน company ก่อน deploy | S-47 |

**ค. แผนกำหนดไว้ แต่ตัว design เองมีความเสี่ยง** (ควรแก้แผนด้วย)

| เรื่อง | ความเสี่ยง | ข้อ |
|---|---|---|
| เชิญด้วย email | ไม่กำหนดว่าต้องยืนยัน email หรือใช้ token | S-12 |
| backfill `companyId` จาก `tenantId` | สมมติว่า `tenantId` = `company.id` | S-20 |
| semaphore + `moveToDelayed` บนคิวที่มี limiter | job ที่ถูกเลื่อนวนกลับมากินโควตา limiter และสลับลำดับข้อความ | S-25, S-45 |
| รหัส member เป็น AES ที่ถอดได้ | ยังไม่มี use case ที่ถอด แต่เพิ่มความเสียหายเมื่อ key รั่ว | S-21 |

**ง. เป็น bug จากการ implement** (แผนตั้งใจถูกแล้วหรือไม่ได้ลงรายละเอียดถึงจุดนั้น)
S-03, S-04, S-05, S-06, S-10, S-13, S-19, S-27, S-28, S-31, S-32, S-33, S-34, S-37, S-44

---

## ต้นเหตุร่วม

| # | ต้นเหตุ | ทำให้เกิด |
|---|---|---|
| **R1** | `AdminCompanyGuard` ใช้ `admin.companyId` (คอลัมน์บน `AdminMember`) เป็นทั้งตัวตรวจสิทธิ์และ scope — ไม่อ่าน `CompanyMembership` และไม่ fallback ไป singleton company ใน Dedicated ตามที่ `saas.md` §3.1 กำหนด | S-01, S-02, S-03, S-04, S-19 |
| **R2** | service ส่วนใหญ่ใช้ pattern `companyId ? { companyId } : {}` (ไม่มี context = อ่านทุกบริษัท) หรือยังไม่ได้แก้เลย | S-05, S-08, S-09, S-22 |
| **R3** | migration Phase 1 ไม่ได้สร้าง Partial Unique Index คู่ตาม `saas.md` §5 — unique แบบ global เดิมยังอยู่ครบ | S-07, S-11 |

ข้อเท็จจริงที่ต้องรู้ก่อนแก้: แอดมินของลูกค้า Dedicated เดิม **มี `companyId = NULL` เกือบทุกคน** — `createOwner()` ไม่ใส่ companyId ([admin-auth.service.ts:121](../src/modules/admin/auth/admin-auth.service.ts#L121)) และ `POST /api/admin/auth/add` ส่ง null ([admin-auth.service.ts:68](../src/modules/admin/auth/admin-auth.service.ts#L68)) ส่วนฝั่ง worker ได้ companyId จริงเสมอจาก `LineSignatureGuard` → `job.data.companyId` → `runForCompany()` สองฝั่งจึงอยู่คนละ scope

---

## ตารางสรุป

| ID | ระดับ | ปัญหา | โหมด | ที่มา |
|---|---|---|---|---|
| S-01 | P0 | `AdminCompanyGuard` ไม่อ่าน `CompanyMembership` (multi-company, owner role, menus ใช้ไม่ได้) | SaaS | C+G |
| S-02 | P0 | KB ที่แอดมินสร้างได้ `companyId = NULL` บอทมองไม่เห็น | Dedicated | C |
| S-03 | P0 | Redis key ของ mute/session/context ฝั่งแอดมินกับ worker ไม่ตรงกัน → บอทไม่หยุดตอบตอนแอดมินตอบ | Dedicated | C |
| S-04 | P0 | Notification realtime ส่งเข้า room ที่ไม่มีใคร join | Dedicated | C |
| S-05 | P0 | Rich menu reply/template ไม่ scope `companyId` (reply ใหม่ไม่ทำงาน + ข้ามบริษัท) | ทั้งคู่ | G (+C ขยาย) |
| S-06 | P0 | `POST /api/admin/subscription/subscribe` เปิด plan เสียเงินได้ฟรี | SaaS | C |
| S-07 | P0 | `LineMember` upsert ยึดแถวของบริษัทอื่น (`lineUserId` ยัง unique global) | SaaS | C+G |
| S-08 | P0 | `CompanyService` ยังใช้ `company.findFirst()` → แก้ข้อมูลบริษัทอื่น | SaaS | G |
| S-09 | P0 | `LineChatImportService` ไม่ scope `companyId` ทั้งไฟล์ | SaaS | G |
| S-10 | P0 | Ingress limit ลด 100/s → 15/s และ concurrency 10 → 5 | Dedicated | C |
| S-11 | P1 | unique global ที่เหลือ: follower snapshot, sysCategory, member, aiProviderSetting, richMenuReply | SaaS | C+G |
| S-12 | P1 | แย่งคำเชิญด้วย email ที่ไม่ได้ยืนยัน (ได้ role owner ได้) | SaaS | C |
| S-13 | P1 | `@AdminGuard('admin','dev')` บน channel config / rate limit — owner 403, staff แก้ได้ | ทั้งคู่ | C |
| S-14 | P1 | Subscription / entitlement / suspend ไม่ถูกบังคับใช้ + บริษัทใหม่ไม่มี TRIAL | SaaS | C+G |
| S-15 | P1 | ไม่เช็ค `AdminMember.status` + `createOwner` เปิดใน SaaS | SaaS | C+G |
| S-16 | P1 | `@RequireMenu` ไม่ถูกใช้ + `MenuPermissionGuard` ปล่อยผ่านเมื่อ `menus = null` | SaaS | C+G |
| S-17 | P1 | CORS dynamic origin ของ widget ไม่ได้ต่อใน `main.ts` | SaaS | C+G |
| S-18 | P1 | ปิดช่องทางไม่มีผลที่ ingress + App ข้าม per-channel pause | ทั้งคู่ | C+G |
| S-19 | P1 | `AdminService` list/delete ทีมจาก `AdminMember.companyId` + hard delete account | SaaS | G |
| S-20 | P1 | Migration copy `tenantId → companyId` เสี่ยง KB/AiSetting หาย | Dedicated | C |
| S-21 | P1 | F1 password plaintext ยังอยู่ + Member password เปลี่ยนเป็น AES ที่ใช้ key ร่วม | ทั้งคู่ | C+G |
| S-22 | P2 | Fail-open `companyId ? {...} : {}` + ไม่มี Prisma query guard + `ChannelHandoffHandler` ไม่ส่ง companyId | SaaS | C+G |
| S-23 | P2 | Ban / spam / burst / hourly key เป็น global และใช้ limit จาก `.env` | SaaS | C+G |
| S-24 | P2 | Two-tier rate limit ทำครึ่งเดียว (global ceiling, AI limits, 429 backpressure, semaphore) | SaaS | C+G |
| S-25 | P2 | F2 ลำดับข้อความยังเป็น in-memory Map + semaphore delay ทำให้สลับลำดับ | ทั้งคู่ | C+G |
| S-26 | P2 | ยังไม่แยก queue `chat-line` / `chat-channels` | SaaS | C+G |
| S-27 | P2 | Private deal `customPriceThb` / `bonusCredit` และ plan `includedCredit` ไม่ถูกใช้ | SaaS | C+G |
| S-28 | P2 | dev กด confirm/reject topup ได้ 400 ถ้าไม่ส่ง `X-Company-Id` | SaaS | G |
| S-29 | P2 | `ProductIndexService` ไม่ fair round-robin | SaaS | C |
| S-30 | P2 | ไม่มี `@socket.io/redis-adapter` + Presence ไม่รองรับ workspace switch | SaaS | C+G |
| S-31 | P2 | `eligible()` เทียบ `tenantId` แทน `companyId` | SaaS | G (ลดระดับ) |
| S-32 | P2 | Signup ไม่มี throttle · join code limit แค่ต่อ user · slug ชนได้ 500 | SaaS | C+G |
| S-33 | P2 | Invalidate credential ไม่ลบ cache `key:{channelKey}` | ทั้งคู่ | C |
| S-34 | P2 | Widget cache ไม่ invalidate · ไม่เช็ค session กับ `X-App-Key` บริษัทเดียวกัน | SaaS | C |
| S-35 | P2 | Test เป็น mock ทั้งหมด ไม่ครอบ §12 + spec พังจากคอลัมน์ใหม่ | — | C |
| S-36 | P2 | pgvector ไม่ได้เปิด `hnsw.iterative_scan` (recall ตกเมื่อหลายบริษัท) | SaaS | C |
| S-37 | P3 | Preview Redis key ไม่แยกบริษัท | SaaS | G (ลดระดับ) |
| S-38 | P0 | owner บริษัทใดก็ได้ pause บอทของ**ทุกบริษัท** | SaaS | C รอบ 2 |
| S-39 | P0 | owner บริษัทใดก็ได้แก้/ลบราคา AI ของ platform และเห็นต้นทุน | SaaS | C รอบ 2 |
| S-40 | P0 | owner บริษัทใดก็ได้เปลี่ยน AI provider/model ของทุกบริษัท | SaaS | C รอบ 2 |
| S-41 | P0 | หน้า AI usage แสดงรายชื่อแอดมินและยอดใช้ของทุกบริษัท | SaaS | C รอบ 2 |
| S-42 | P0 | Embedding admin เห็นรายการ KB ของทุกบริษัท และ backfill ข้ามบริษัท | SaaS | C รอบ 2 |
| S-43 | P0 | `clear-all` และ ban มีผลทั้ง platform | SaaS | C รอบ 2 |
| S-44 | P0 | AiSetting ที่สร้างใหม่ บอทไม่ใช้ | Dedicated | C รอบ 2 |
| S-45 | P1 | บริษัทเดียวทำให้คิวของทุกบริษัทช้า + ตอบช้าจนต้องใช้ PUSH | SaaS | C รอบ 2 |
| S-46 | P1 | AI budget ใช้ร่วมกันทั้ง platform → โหลดของบริษัทอื่นเปลี่ยนผลตอบ | SaaS | C รอบ 2 |
| S-47 | P1 | Deploy: migration lock ตารางใหญ่ + Dedicated ที่มี 2 company จะ boot ไม่ขึ้น | ทั้งคู่ | C รอบ 2 |
| S-48 | P2 | `POST /api/admin/auth/add` สร้าง account ลอยใน SaaS | SaaS | C รอบ 2 |
| S-49 | P2 | owner คืนเครดิต reservation `UNKNOWN` ให้ตัวเองได้ | SaaS | C รอบ 2 |
| S-50 | P2 | เลือก business type ที่ไม่มี preset ได้ | SaaS | C รอบ 2 |

---

## P0 — ห้าม merge

### S-01 · `AdminCompanyGuard` ไม่อ่าน `CompanyMembership`

**ปัญหา** — [admin-company.guard.ts:108-133](../src/infra/tenancy/guards/admin-company.guard.ts#L108) ยังเป็น stub ของ Phase 0: `if (admin.companyId !== targetCompanyId) throw 403`, `effectiveRole = admin.role`, `menus = null`

**ผลกระทบ**
- User ที่ join บริษัท B (ผ่าน join code / invite) ส่ง `X-Company-Id: B` ได้ 403 ตลอด เพราะ join ไม่ได้เปลี่ยน `AdminMember.companyId`
- คนสมัครผ่าน `/api/saas/auth/signup` ได้ `AdminMember.role = 'admin'` แล้วสร้างบริษัทได้ membership `owner` แต่ guard ใช้ `admin` → 403 ทุก route `@AdminGuard('owner','dev')` (invite, rotate join code, review request, subscribe, แก้ menus)
- สร้างบริษัทที่สองแล้วเข้าไม่ได้เลย (`AdminMember.companyId` ยังเป็นบริษัทแรก)
- `menus` เป็น null เสมอ · membership ที่ `SUSPENDED` ยังเข้าได้ · บริษัท `SUSPENDED` ยังเข้าได้

**วิธีแก้**
1. สร้าง `CompanyMembershipResolver` ใน `src/infra/tenancy/` (cache Redis `c:mem:{adminId}:{companyId}` TTL 5 นาที ตาม `saas.md` §8.2)
2. แก้ guard ฝั่ง SaaS (non-dev):
   ```ts
   const targetCompanyId = headerCompanyId ?? admin.companyId; // admin.companyId = default workspace เท่านั้น
   if (!targetCompanyId) throw new BadRequestException(...);
   const m = await this.memberships.get(admin.id, targetCompanyId);
   if (!m || m.status !== 'ACTIVE') throw new ForbiddenException(...);
   const company = await this.companies.meta(targetCompanyId); // cache L1
   if (company.status === 'SUSPENDED' || company.status === 'ARCHIVED') throw new ForbiddenException(...);
   request.companyScope = { companyId: targetCompanyId, mode: 'company', effectiveRole: m.role, menus: m.menus };
   request.admin = { ...admin, companyId: targetCompanyId, role: m.role };
   ```
3. ลบ cache `c:mem:*` ทันทีเมื่อ: แก้ menus, approve/reject, accept invite, ลบ/พัก member, เปลี่ยน role
4. `AdminMember.companyId` ใช้เป็น "workspace เริ่มต้น" เท่านั้น ห้ามใช้เป็นหลักฐานสิทธิ์อีก

**ตรวจสอบ** — `saas.md` §12 ข้อ Auth: สมัคร → สร้าง A (owner) → join B (admin) → `X-Company-Id: A` เข้า owner route ได้ · `B` ได้ 403 · `C` ได้ 403 · membership ถูกพัก → 403

---

### S-02 · Dedicated: KB ที่แอดมินสร้างได้ `companyId = NULL` บอทมองไม่เห็น

**ปัญหา** — guard ฝั่ง Dedicated ใช้ `companyId: admin.companyId` ([admin-company.guard.ts:70](../src/infra/tenancy/guards/admin-company.guard.ts#L70)) ซึ่งเป็น null สำหรับแอดมินเดิม → [admin-knowledge-pattern.service.ts:183](../src/modules/admin/knowledge/admin-knowledge-pattern.service.ts#L183) สร้างแถว `companyId = NULL` แต่ฝั่งบอทอ่าน `companyId = X` อย่างเดียว ([answer-pattern-cache.service.ts:186](../src/modules/knowledge/answer-pattern-cache.service.ts#L186), `AnswerPatternService`, vector repository) — helper `companyScopeWhere()` ที่ match ทั้ง X และ NULL มีอยู่ใน [company-scope.helper.ts](../src/infra/prisma/company-scope.helper.ts) แต่ไม่มีใครเรียก

**ผลกระทบ** — ความรู้ (AnswerPattern / MicroKnowledge) ที่สร้างหลัง deploy ไม่ถูกใช้ตอบลูกค้าเลย และ `changed(null)` ไม่ invalidate company snapshot

**วิธีแก้**
1. guard ฝั่ง Dedicated ทำตาม `saas.md` §3.1:
   ```ts
   const companyId = admin.companyId ?? (await this.deployment.singletonCompanyId());
   request.companyScope = { companyId, mode: 'company', effectiveRole: admin.role, menus: null };
   // ห้ามแก้ request.admin.companyId ใน Dedicated — AdminService.getAllAdmin(actor.companyId)
   // ใช้ค่า null เป็น legacy scope อยู่ ถ้าเปลี่ยนเป็น X แอดมินเดิมจะหายจากรายชื่อ
   ```
   `singletonCompanyId()` เก็บใน `DeploymentModeService` ตอน `onApplicationBootstrap` (ตรงนั้นนับ company อยู่แล้ว)
2. ฝั่งอ่านใน Dedicated ใช้ `companyScopeWhere(companyId, isSaas)` ทุกจุดของ knowledge (cache, BM25, vector SQL ใช้ `("companyId" = X OR "companyId" IS NULL)`) เพื่อกันแถว legacy ที่ยังเป็น NULL
3. ถ้าเคย deploy ไปแล้ว: backfill `UPDATE "answerPattern" SET "companyId" = <singleton> WHERE "companyId" IS NULL;` (และ `microKnowledge`, `*Vector`)

**ตรวจสอบ** — Dedicated: login ด้วย owner เดิม (companyId null) → สร้าง AnswerPattern → ถามคำถามนั้นทาง LINE → ได้คำตอบจาก KB (route DIRECT/RAG ใน decision log)

---

### S-03 · Dedicated: Redis key ของ mute / session / context ไม่ตรงกัน

**ปัญหา** — `UserSessionService`, `LoadContextService`, `TurnMetaStore` ใช้ `CompanyRedisService.key(legacy, { legacyKey })` ([user-session.service.ts:174](../src/modules/session/user-session.service.ts#L174)) ซึ่งคืน `c:{companyId}:...` เมื่อมี context และคืน key เดิมเมื่อไม่มี → worker เขียน/อ่าน `c:X:chat:control:{u}` แต่แอดมิน (context null) เขียน `chat:control:{u}`

**ผลกระทบ**
- แอดมินตอบลูกค้าแล้ว mute ไม่มีผล → บอทตอบแทรกแอดมิน
- `resume-bot` ลบผิด key, ล้าง context ผิด key
- ตอน deploy: session สมัครสมาชิกที่ค้างอยู่ และ mute ที่ใช้ key เดิมหายหมด

**วิธีแก้** — ใน Dedicated ไม่ต้อง prefix เลย (มีบริษัทเดียว) แก้ [company-redis.service.ts](../src/infra/tenancy/company-redis.service.ts) ให้เช็คโหมดก่อน:
```ts
key(suffix, options = {}) {
  if (!this.deployment?.isSaas && options.legacyKey) return options.legacyKey; // Dedicated = key เดิม 100%
  const companyId = options.companyId ?? this.context.getCompanyId();
  if (companyId) return `c:${companyId}:${suffix}`;
  if (this.deployment?.isSaas) throw new Error(...);
  return suffix;
}
```
ข้อนี้แก้ได้ทันทีแม้ S-02 ยังไม่เสร็จ และไม่ต้อง migrate key ตอน deploy

**ตรวจสอบ** — Dedicated: แอดมินตอบลูกค้า → ลูกค้าพิมพ์ต่อ → บอทเงียบจน mute หมดอายุ · กด resume-bot → บอทตอบอีกครั้ง

---

### S-04 · Dedicated: Notification realtime ไม่ถึงแอดมิน

**ปัญหา** — `NotificationService` ส่ง companyId จริง → [notification.gateway.ts:91](../src/modules/admin/notification/notification.gateway.ts#L91) emit เข้า room `company:{id}` แต่ตอน handshake socket join room จาก `admin.companyId` ([notification.gateway.ts:145](../src/modules/admin/notification/notification.gateway.ts#L145)) ซึ่งเป็น null สำหรับแอดมินเดิม

**ผลกระทบ** — ลูกค้าขอคุยกับแอดมิน แต่ dashboard ไม่เด้งแจ้งเตือน (แถวใน DB ยังถูกสร้าง)

**วิธีแก้**
- Dedicated: `emitAdminNotification` ใช้ `this.server.emit(...)` แบบเดิมเสมอ
- SaaS: emit เข้า room เท่านั้น และ**ห้าม** fallback เป็น global broadcast เมื่อไม่มี companyId (log warn แล้วไม่ส่ง)
- handshake ใช้ resolver เดียวกับ S-01 (`auth.companyId` → ตรวจ membership; ไม่มี → workspace เริ่มต้น)

**ตรวจสอบ** — Dedicated: ลูกค้าพิมพ์ "ติดต่อแอดมิน" → socket ของ owner เดิมได้ `ADMIN_NOTIFICATION` · SaaS: B ไม่ได้รับ event ของ A

---

### S-05 · Rich menu reply / template ไม่ scope `companyId`

**ปัญหา** — [rich-menu-tenant.ts](../src/modules/admin/richMenu/rich-menu-tenant.ts) `tenantOf()` คืน `null` ตายตัว · `RichMenuReplyService` และ `RichMenuService` (template) เขียน/อ่านด้วย `tenantId` อย่างเดียว ไม่เขียน `companyId` · `reloadBot()` ไม่ส่ง companyId · แต่ [rich-menu-reply-cache.service.ts:146](../src/modules/chatbot/menu/rich-menu-reply-cache.service.ts#L146) โหลดเฉพาะ `OR: [{ companyId: X }, { tenantId: X }]`

**ผลกระทบ**
- **Dedicated:** worker มี companyId เสมอ → อ่าน cache รายบริษัท → reply ที่สร้างใหม่ (`companyId = NULL`, `tenantId = NULL`) ไม่ถูกโหลด → ปุ่ม rich menu ที่เพิ่มหลัง deploy ไม่ทำงาน
- **SaaS:** แอดมินทุกบริษัทเห็นและแก้ reply/template ที่ `tenantId = NULL` ร่วมกัน (ข้ามบริษัท)

**วิธีแก้**
1. แทน `tenantOf()` ด้วย `companyOf(request)` ที่คืน `request.companyScope.companyId` (หลัง S-02 จะไม่เป็น null)
2. ทั้ง `RichMenuReplyService` และ `RichMenuService` รับ `companyId` · create ใส่ `companyId` · query ใช้ `companyScopeWhere(companyId, isSaas)` · `findOrThrow` ใช้ `{ id, ...scope }`
3. `reloadBot()` → `this.cache.refresh({ force: true, companyId })`
4. Template ที่ publish ขึ้น LINE ใช้ `credentials.forCompany(companyId)`
5. unique `(companyId, key)` ของ `richMenuReply` ดู S-11

**ตรวจสอบ** — Dedicated: สร้าง reply ใหม่ → กดปุ่มใน LINE → ได้คำตอบ · SaaS: B list reply ไม่เห็นของ A

---

### S-06 · Subscribe plan เสียเงินได้ฟรี

**ปัญหา** — [subscription.service.ts:135](../src/modules/saas/subscription/subscription.service.ts#L135) owner เรียก `POST /api/admin/subscription/subscribe` แล้ว subscription เป็น `ACTIVE` ทันที · `paymentRef` เป็นข้อความอะไรก็ได้ · `approvedById: actor.id` คือตัวคนกดเอง · ไม่มี payment webhook / ไม่ต้องให้ dev อนุมัติ

**ผลกระทบ** — ทุกบริษัทได้ plan สูงสุดฟรี (เมื่อ S-14 เปิดใช้ entitlement จะเสียรายได้ตรง)

**วิธีแก้**
1. **ทันที (stopgap):** route `subscribe` เปลี่ยนเป็น `@AdminGuard('dev')` + `@NoCompanyRequired()` + รับ `companyId` ใน body
2. **ถาวร:** ทำ flow เหมือน topup
   - owner: `POST /api/admin/subscription/requests { planId, billingCycle, slip }` → แถว PENDING (เพิ่ม `status` ใน `CompanySubscriptionHistory` หรือตาราง request แยก) เก็บราคาที่ quote ตอนนั้น (รวม deal)
   - dev: `POST /api/platform/subscriptions/:id/approve|reject` → tx เดียว: upsert subscription + credit `includedCredit` (ledger `idempotencyKey = sub:{requestId}`) + audit log + publish `sub`
   - plan ราคา 0 (free) อนุญาตให้ owner เปิดเองได้
   - ถ้าต่อ payment gateway: webhook ต้องตรวจ signature และ idempotent ด้วย payment id

**ตรวจสอบ** — owner เรียก subscribe ตรงได้ 403 · request + dev approve → `ACTIVE` + credit เข้าครั้งเดียวแม้กด approve ซ้ำ

---

### S-07 · `LineMember` upsert ยึดแถวของบริษัทอื่น

**ปัญหา** — `lineUserId @unique` ยังเป็น global ([schema.prisma:346](../prisma/schema.prisma#L346)) · [line-member.repository.ts:37-56](../src/modules/channels/line/line-member.repository.ts#L37) หาแบบ `findFirst({ companyId, lineUserId })` ไม่เจอ แล้ว `upsert({ where: { lineUserId }, update: { companyId } })` ไปเจอแถวของบริษัท A แล้วเขียน `companyId = B` ทับ

**ผลกระทบ** — ลูกค้า (`lineUserId` เดียวกัน — เกิดเมื่อ OA ของสองบริษัทอยู่ใต้ LINE provider เดียวกัน) ทัก B → member, conversation (`lineConversation.lineMemberId` unique) และประวัติแชทของ A ย้ายไปเป็นของ B

**วิธีแก้**
1. Migration ใหม่ (ทำตาม `.claude/rules/prisma.md`: `migrate dev --create-only` แล้ว review SQL):
   ```sql
   DROP INDEX "lineMember_lineUserId_key";
   CREATE UNIQUE INDEX "lineMember_companyId_lineUserId_key"
     ON "lineMember" ("companyId", "lineUserId") WHERE "companyId" IS NOT NULL;
   CREATE UNIQUE INDEX "lineMember_legacy_lineUserId_key"
     ON "lineMember" ("lineUserId") WHERE "companyId" IS NULL;
   ```
   ใน schema เอา `@unique` ออก แล้วใส่ comment แบบเดียวกับ `lineChatHistory.importKey` ([schema.prisma:429](../prisma/schema.prisma#L429)) ว่า partial unique อยู่ใน migration SQL — **ทุก migration ถัดไปต้องเช็คว่า Prisma ไม่ generate `DROP INDEX` ของ partial index เหล่านี้**
2. Repository: เลิกใช้ `upsert` (Prisma upsert ชี้ partial index ไม่ได้)
   ```ts
   const existing = await prisma.lineMember.findFirst({ where: { companyId, lineUserId } });
   if (existing) return existing;
   try { return await prisma.lineMember.create({ data: { companyId, lineUserId, ... } }); }
   catch (e) { if (isUniqueViolation(e)) return prisma.lineMember.findFirstOrThrow({ where: { companyId, lineUserId } }); throw e; }
   ```
   ห้ามมี `companyId` ใน update branch อีก
3. ทุกจุดที่ `findUnique({ where: { lineUserId } })` (handoff, notification, users, unanswered) ต้องเปลี่ยนเป็น `findFirst({ where: { companyId, lineUserId } })`

**ตรวจสอบ** — `saas.md` §12: `U999` ทัก A และ B → `lineMember` 2 แถว `(A, U999)` และ `(B, U999)` · ห้องและประวัติของ A ไม่เปลี่ยน

---

### S-08 · `CompanyService` ยังใช้ `company.findFirst()`

**ปัญหา** — แก้แค่ `getCompanyId()` แต่ `getBrandInfo()`, `updateCompany()`, `addCompany()`, `recordOutboundMessage()`, `getMonthlyMessageCount()` ยังเรียก `getOrCreate()` → `prisma.company.findFirst()` ([company.service.ts:284](../src/modules/admin/company/company.service.ts#L284), [:144](../src/modules/admin/company/company.service.ts#L144))

**ผลกระทบ** — SaaS: owner B แก้ชื่อ/โลโก้ → ไปแก้ของบริษัทที่สร้างก่อนสุด · ยอด `messagesSentCount` ทุกบริษัทไปรวมที่บริษัทเดียว · หน้า brand ของทุกบริษัทแสดงข้อมูลบริษัทแรก

**วิธีแก้**
```ts
private async current(): Promise<Company> {
  const id = await this.getCompanyId(); // SaaS = context (fail closed), Dedicated = singleton
  return this.prisma.company.findUniqueOrThrow({ where: { id } });
}
```
แทน `getOrCreate()` ทุกจุด · `getOrCreate()` ใช้เฉพาะ bootstrap ใน Dedicated · `addCompany()` ติด `@DedicatedOnly()` (SaaS สร้างบริษัทผ่าน `POST /api/me/companies`) · `recordOutboundMessage` ต้องรับ companyId จาก delivery row (ถูกเรียกจาก worker)

**ตรวจสอบ** — SaaS: B แก้ชื่อ → A ไม่เปลี่ยน · ส่งข้อความใน A → counter ของ B ไม่ขยับ

---

### S-09 · `LineChatImportService` ไม่ scope `companyId`

**ปัญหา** — [line-chat-import.service.ts](../src/modules/channels/line/chat-import/line-chat-import.service.ts) ไม่มีคำว่า `companyId` ทั้งไฟล์ (แก้แค่ `LineChatImportHook`) ทั้งที่ migration เพิ่มคอลัมน์ให้ `lineChatImportBatch` / `lineChatImportThread` แล้ว

**ผลกระทบ** (SaaS, เมื่อเปิด `LINE_IMPORT_ENABLED`)
- `createUpload()` ไม่บันทึก companyId · `list()` คืน batch ทุกบริษัท
- `get` / `listThreads` / `preview` / `link` / `cancel` / `remove` ไม่เช็คบริษัท → B อ่าน แก้ link หรือลบประวัติแชทที่ A import ได้
- `candidatesByName()` ([:604](../src/modules/channels/line/chat-import/line-chat-import.service.ts#L604)) ค้น `lineMember` ทั้งตาราง → link ลูกค้าข้ามบริษัท
- `start()` เช็ค `IMPORT_RUNNING` แบบ global ([:216](../src/modules/channels/line/chat-import/line-chat-import.service.ts#L216)) → A import อยู่ B เริ่มไม่ได้

**วิธีแก้**
1. ทุกเมธอดรับ companyId จาก `requireCompanyId()` · create ใส่ companyId · ทุก query เป็น `{ id, companyId }`
2. `candidatesByName` เพิ่ม `WHERE lm."companyId" = ${companyId}::uuid` และ join `lineConversation` ด้วย companyId
3. `IMPORT_RUNNING` เช็คต่อบริษัท (`where: { companyId, status: RUNNING }`)
4. Worker/runner/writer ห่อ `runForCompany(batch.companyId)` · `assertMemberFree` / link เช็คว่า lineMember เป็นของบริษัทเดียวกัน
5. Storage key ของไฟล์ import อยู่ใต้ `companies/{companyId}/`
6. Entitlement `lineImport` (S-14)

**ตรวจสอบ** — `saas.md` §12: import ของ A ที่มีชื่อ "สมชาย" → ลูกค้า "สมชาย" ทัก B → ไม่ถูก link · B เรียก `GET .../chat-imports/{batchOfA}` ได้ 404

---

### S-10 · Dedicated: ingress limit และ concurrency ลดลง

**ปัญหา** — [line-webhook.adapter.ts:135](../src/modules/channels/line/webhook/line-webhook.adapter.ts#L135) เมื่อมี companyId ใช้ limit ของบริษัท**แทน** global (Dedicated มี companyId เสมอ) → ingress จาก `LINE_GLOBAL_INGRESS_LIMIT_PER_SEC` (100) เหลือ `ingressPerSec` (15) · [chat-events.processor.ts:83](../src/modules/channels/chat-events.processor.ts#L83) semaphore ทำงานใน Dedicated ด้วย → งานพร้อมกันเหลือ `maxConcurrentChatJobs` (5) จาก 10

**ผลกระทบ** — ลูกค้า Dedicated เดิมที่มีข้อความเข้าเป็นชุดได้ 503 ที่ webhook และตอบช้าลง

**วิธีแก้**
```ts
// ingress
if (!this.deployment.isSaas || !companyId) return this.consumeGlobal(events.length); // พฤติกรรมเดิม
const global = await this.consumeGlobal(events.length);          // ชั้น Keela (keela:rl:global:ingress)
if (!global.allowed) throw busy;
const company = await this.orchestrator.consumeCompanyIngress(companyId, events.length);
if (!company.allowed) throw busy;
```
semaphore ใน `ChatEventsProcessor` ทำเฉพาะ SaaS

**ตรวจสอบ** — Dedicated: ยิง 50 events/s → ไม่มี 503 (เหมือน `main`) · SaaS: ทั้ง global และ company bucket ถูกหัก

---

### กลไกกลางสำหรับ S-38–S-43, S-48, S-49: `@PlatformInSaas()`

route ที่ควบคุมของทั้ง platform ต้องเป็น `dev` เมื่อ `IS_SAAS=true` และ**คงสิทธิ์เดิม**เมื่อ `IS_SAAS=false`
```ts
export const PlatformInSaas = () => SetMetadata(PLATFORM_IN_SAAS, true);

// ใน AdminCompanyGuard — ต้องเช็ค role ของ account (ก่อนถูกแทนด้วย role จาก membership)
if (this.deployment.isSaas && platformOnly && admin.role !== 'dev') throw new ForbiddenException();
```
ใช้คู่กับ `@NoCompanyRequired()` เมื่อ route ไม่ผูกกับบริษัท · เขียน test ที่ไล่ metadata ของ route เหล่านี้ทุกตัว

---

### S-38 · owner บริษัทใดก็ได้ pause บอทของทุกบริษัท

**ปัญหา** — [admin-chat-pipeline.controller.ts:12](../src/modules/admin/pipeline/admin-chat-pipeline.controller.ts#L12) เป็น `@AdminGuard('dev', 'owner')` แต่ [pipeline-switch.service.ts](../src/modules/conversation/message/pipeline-switch.service.ts) ใช้ Redis key เดียว `chat:pipeline:paused` ทั้งระบบ

**ผลกระทบ** — `PUT /api/admin/chat-pipeline {paused:true}` จาก owner คนเดียว = บอทของลูกค้าทุกบริษัทหยุดตอบ

**วิธีแก้** — controller ติด `@PlatformInSaas()` (เป็น kill switch ของ platform) · บริษัทหยุดบอทของตัวเองด้วย `CompanyChannelConfig.aiPaused` ที่มีอยู่แล้ว (แก้สิทธิ์ตาม S-13) · dashboard ใน SaaS เปลี่ยนปุ่ม pause ไปเรียก channel config

---

### S-39 · ราคา AI ของ platform แก้ได้โดย owner บริษัทลูกค้า

**ปัญหา** — [admin-ai-pricing.controller.ts:20](../src/modules/admin/pricing/admin-ai-pricing.controller.ts#L20) `@AdminGuard('dev', 'owner')` ทั้ง class · `AiModelPricing` เป็นตาราง platform ไม่มี `companyId`

**ผลกระทบ** — owner ตั้ง `inputCreditPerMillTokens = 0` = ทุกบริษัทใช้ AI ฟรี · ลบราคา = ทุก AI call ของทุกบริษัทถูกปฏิเสธ · `GET` เห็นต้นทุนบาทของ platform

**วิธีแก้** — ติด `@PlatformInSaas()` ทั้ง class รวม `GET` · บันทึก AuditLog ทุกการแก้

---

### S-40 · AI provider / model เป็นค่าเดียวทั้ง platform แต่ owner แก้ได้

**ปัญหา** — [ai-provider-settings.controller.ts:79](../src/modules/ai/ai-setting/ai-provider-settings.controller.ts#L79) `PATCH /api/admin/ai-providers/settings/:scope` เป็น `dev, owner` · [ai-provider-settings.service.ts:64](../src/modules/ai/ai-provider-settings.service.ts#L64) upsert ด้วย `where: { scope }` อย่างเดียว

**ผลกระทบ** — บริษัท A เปลี่ยน model → คำตอบ, ความเร็ว และค่าใช้จ่ายของบริษัท B เปลี่ยนตาม (ขัดกับ "pipeline ต้องเหมือนเดิม")

**วิธีแก้**
1. ทันที: `PATCH` ติด `@PlatformInSaas()`
2. ถ้าให้บริษัทเลือกเอง: ทำ override ตามแผน — อ่าน `(companyId, scope)` ก่อน แล้ว fallback `companyId IS NULL` · partial unique ตาม S-11 · cache key มี companyId · จำกัดให้เลือกได้เฉพาะ model ที่ platform มีราคา

---

### S-41 · หน้า AI usage แสดงข้อมูลแอดมินของทุกบริษัท

**ปัญหา** — [admin-ai-usage.service.ts:92](../src/modules/admin/ai-chat/admin-ai-usage.service.ts#L92) `listAllUsage()` ใช้ `adminMember.findMany` ไม่มี filter และ `groupBy` ของ `aiUsageEvent` / `lineChatHistory` ก็ไม่กรองบริษัท

**ผลกระทบ** — `GET /api/admin/ai-chat/usage` คืน username, ชื่อจริง, role, ยอดใช้ AI และจำนวนข้อความตอบลูกค้าของแอดมินทุกบริษัท

**วิธีแก้** — SaaS: เริ่มจาก `companyMembership.findMany({ where: { companyId } })` · ทุก `groupBy` ใส่ `companyId` · `setLimit` ตรวจว่าเป้าหมายเป็น member ของบริษัท (ตอนนี้รับ id ของบริษัทอื่นได้ แต่เขียน budget ลง wallet ของผู้เรียกเท่านั้น จึงไม่กระทบอีกฝั่ง) · Dedicated คง query เดิม

---

### S-42 · Embedding admin endpoints ไม่ scope บริษัท

**ปัญหา** ([embedding.controller.ts](../src/modules/ai/embedding/embedding.controller.ts))
- `coverage` → [answer-pattern-vector.repository.ts:105](../src/modules/ai/embedding/answer-pattern-vector.repository.ts#L105) `FROM "answerPattern"` ไม่มี `WHERE`
- `search` → [embedding-admin.service.ts:246](../src/modules/ai/embedding/embedding-admin.service.ts#L246) เรียก `vectors.search()` โดยไม่ส่ง `scope`
- `usage` → `aiUsageEvent` ทั้ง platform
- `backfill` → เลือกและ `findUnique` pattern ของทุกบริษัท

**ผลกระทบ** — แอดมินบริษัทใดก็ได้เห็น id / title ของ KB ทุกบริษัท และยอดใช้ embedding รวม · owner เรียก `search` เห็น category และ intentKey ด้วย · `backfill` ทำให้ผู้เรียกจ่ายเครดิตค่า embed ความรู้ของบริษัทอื่น

**วิธีแก้** — ทุกเมธอดใช้ `requireCompanyId()`: `coverage` และ `usage` กรอง `companyId` · `search` ส่ง `{ companyId, language }` · `backfill` เลือกเป้าหมายและ `findFirst({ id, companyId })` · `upsert` ส่ง `companyId` · Dedicated ใช้ `companyScopeWhere` (รวมแถว NULL)

---

### S-43 · `clear-all` และ ban มีผลทั้ง platform

**ปัญหา**
- `POST /api/admin/ai-chat/clear-all` (`dev, owner`) → [user-limit-reset.service.ts](../src/modules/abuse/user-limit-reset.service.ts) `SCAN + UNLINK` ทุก `ban:line:user:*`, `strikes:*`, `spam:*`, `rl:line:user:*`, `rl:ai:user:*`, `rl:app:*`
- `POST /api/abuse/bans` ([ban.controller.ts](../src/modules/abuse/ban.controller.ts)) เป็น `@AdminGuard()` → staff ของบริษัทใดก็ได้ ban ถาวร userId ใดก็ได้ โดย key ใช้ร่วมทุกบริษัท

**ผลกระทบ** — owner คนเดียวปลด ban และรีเซ็ต rate limit ของทุกบริษัท (รวมตัวกัน brute force ฝั่ง App) · บริษัทหนึ่งบล็อกลูกค้าของอีกบริษัทได้

**วิธีแก้** — ทำคู่กับ S-23: key เป็น `c:{companyId}:...` แล้ว `clearAll` ล้างเฉพาะ prefix ของบริษัทตัวเอง · ban route ใช้ companyId จาก context · key ระดับ IP / auth fail ของ App ล้างได้เฉพาะ `dev` · ก่อน S-23 เสร็จ ติด `@PlatformInSaas()` ทั้งสอง route

---

### S-44 · Dedicated: AiSetting ที่สร้างใหม่ บอทไม่ใช้

**ปัญหา** — [admin-ai-setting.service.ts:57-63](../src/modules/admin/ai-setting/admin-ai-setting.service.ts#L57) เขียน `companyId` จาก context ซึ่งเป็น null สำหรับแอดมินเดิม แต่ [answer.service.ts:335](../src/modules/chatbot/answer/answer.service.ts#L335) และ classifier อ่านด้วย `companyId = X` อย่างเดียวเมื่อ worker มี context

**ผลกระทบ** — owner บันทึก prompt / tone / skills ใหม่ แต่บอทยังใช้แถวเก่าที่ migration เติม `companyId` ให้ (หรือใช้ค่า default) โดยไม่มี error

**วิธีแก้** — แก้ guard ตาม S-02 ให้ context ได้ singleton · ฝั่งอ่านใน Dedicated ใช้ `companyScopeWhere(companyId, false)` (ทั้ง answer, classifier และหน้า admin) · backfill แถวที่ `companyId IS NULL`

**ตรวจสอบ** — Dedicated: แก้ AiSetting → ข้อความถัดไปใช้ tone ใหม่

---

## P1 — ต้องแก้ก่อนเปิดใช้ SaaS

### S-11 · Unique global ที่เหลือ (ยังไม่มี Partial Unique Index)

**ปัญหา** — migration `20261207000000_saas_phase1_foundation` ไม่ได้สร้าง partial unique สักตัว

| ตาราง.คอลัมน์ | ผลกระทบ | ไฟล์ที่ต้องแก้คู่กัน |
|---|---|---|
| `lineFollowerSnapshot.date` ([schema.prisma:193](../prisma/schema.prisma#L193)) | B เขียนทับยอด follower ของ A และ A อ่านค่าของ B ([company.service.ts:254](../src/modules/admin/company/company.service.ts#L254)) | `recordFollowerSnapshot` / `getFollowerChange` ใส่ companyId |
| `sysCategory.name` ([sysCategory.prisma:4](../prisma/models/dev/sysCategory.prisma#L4)) | B สร้าง category ชื่อเดียวกับ A ไม่ได้ (P2002) | `AdminSysCategoryService` |
| `member.username / phone / banknumber` ([member.prisma:4-12](../prisma/member.prisma#L4)) | ลูกค้าสมัคร B ไม่ได้ถ้าเคยสมัคร A แล้ว | `RegistrationService` (username generator ต้องเช็คในบริษัท) |
| `aiProviderSetting.scope` ([schema.prisma:253](../prisma/schema.prisma#L253)) | บริษัท override provider/model ของตัวเองไม่ได้ | `AiProviderSettingsService`: หา company override ก่อน แล้ว fallback platform default (`companyId IS NULL`) |
| `richMenuReply @@unique([tenantId, key])` | NULL ไม่ชนกัน → key ซ้ำได้ในบริษัทเดียวกัน | `RichMenuReplyService` (S-05) |

**วิธีแก้** — ทุกตารางทำแบบเดียวกับ S-07:
```sql
DROP INDEX "<old_unique>";
CREATE UNIQUE INDEX "<t>_companyId_<col>_key" ON "<t>" ("companyId", "<col>") WHERE "companyId" IS NOT NULL;
CREATE UNIQUE INDEX "<t>_legacy_<col>_key"    ON "<t>" ("<col>")              WHERE "companyId" IS NULL;
```
แล้วเปลี่ยน `findUnique` / `upsert` ที่อิง unique เดิมเป็น `findFirst` + `create` + จับ P2002 · ไม่ต้องทำกับ `lineChatHistory.lineMessageId`, `lineDelivery.key`, `processedLineWebhookEvent.webhookEventId` เพราะ id จาก LINE / key ที่มี conversationId ไม่ซ้ำข้ามบริษัทอยู่แล้ว

---

### S-12 · แย่งคำเชิญด้วย email ที่ไม่ได้ยืนยัน

**ปัญหา** — [workspace.service.ts:365](../src/modules/saas/workspace/workspace.service.ts#L365) `listMyInvites` และ [:382](../src/modules/saas/workspace/workspace.service.ts#L382) `respondToInvite` match ด้วย `email` แต่ signup ([saas-auth.controller.ts:45](../src/modules/saas/auth/saas-auth.controller.ts#L45)) ไม่ยืนยัน email · `tokenHash` มีในตารางแต่ไม่ถูกใช้

**ผลกระทบ** — คนที่รู้ email ของผู้ถูกเชิญ (ที่ยังไม่มี account) สมัครด้วย email นั้นก่อน แล้วกดรับคำเชิญแทน ถ้าเชิญเป็น owner ก็ได้ owner

**วิธีแก้**
1. ส่งลิงก์คำเชิญทาง email ที่มี token สุ่ม · เก็บ `tokenHash = sha256(token)` · accept ต้องส่ง token และ hash ตรงกัน
2. ถ้ายังไม่มีระบบส่ง email: ให้เชิญได้เฉพาะด้วย `username` (ผูก `adminMemberId` ตอนสร้าง) และปิดการ match ด้วย email
3. เมื่อมีการยืนยัน email (`emailVerifiedAt`): match ด้วย email ได้เฉพาะเมื่อ `emailVerifiedAt IS NOT NULL`

---

### S-13 · Role สลับกันบน channel config / rate limit

**ปัญหา** — [channel-config.controller.ts:27](../src/modules/channels/core/channel-config.controller.ts#L27) และ [company-rate-limit.controller.ts:21](../src/modules/usage/rate-limit/company-rate-limit.controller.ts#L21) ใช้ `@AdminGuard('admin', 'dev')` (สองไฟล์เดียวในโปรเจกต์ที่ใช้ชุดนี้)

**ผลกระทบ** — owner ได้ 403 · staff (`admin`) ปิดช่องทาง, pause AI, เพิ่ม rate limit ได้

**วิธีแก้** — GET: `@AdminGuard('admin', 'owner', 'dev')` · PATCH: `@AdminGuard('owner', 'dev')` · ติด `@RequireMenu('channels')` / `@RequireMenu('settings')` (S-16) · บันทึก `AuditLog` ทุกครั้งที่แก้

---

### S-14 · Subscription / entitlement / suspend ไม่ถูกบังคับใช้

**ปัญหา**
- `SubscriptionService.isSubscriptionActive()` ไม่มีใครเรียก · ไม่มี `EntitlementService` (`saas.md` §2, §10.1)
- `Company.status`, `CompanyMembership.status`, `AdminMember.status` = `SUSPENDED` ไม่ถูกเช็คที่ไหนเลย
- `createCompany()` ([workspace.service.ts:104](../src/modules/saas/workspace/workspace.service.ts#L104)) ไม่สร้าง `CompanySubscription(TRIAL)`, default `AiSetting`, default `SysCategory` ตาม `saas.md` §3.2

**ผลกระทบ** — บริษัทหมดอายุ/ถูกพักยังได้คำตอบจาก AI · plan entitlements (`productRag`, `appChannel`, `lineImport`, `maxAdmins`, `maxKnowledgeRows`, `maxProducts`) ไม่มีผล · ถ้าเปิดเช็ค subscription ตอนนี้บริษัทใหม่ทุกเจ้าจะถูกบล็อกทันที

**วิธีแก้**
1. `createCompany()` สร้าง `CompanySubscription { plan: TRIAL, status: TRIALING, expiresAt: now + N วัน }` ใน tx เดียวกัน (seed plan `TRIAL`) + default AiSetting / SysCategory
2. `CompanyGateService.isServing(companyId)` (L1 cache 30s, invalidate ด้วย bus `sub` / `cfg`): `company.status ∉ {SUSPENDED, ARCHIVED}` และ subscription active
3. `MessageProcessorService.processThread()` — SaaS เท่านั้น: `!isServing` → `markNoReply` (ข้อความยังเข้า inbox ตาม §4.1)
4. `EntitlementService.get(companyId)` = `plan.entitlements` ⊕ `entitlementOverrides` (SaaS) / `.env` (Dedicated) แล้วเสียบที่: product RAG gate, `AppClientGuard`, import controller, join/invite (`maxAdmins`), knowledge create (`maxKnowledgeRows`), product create (`maxProducts`), decision log retention
5. Guard (S-01) ตอบ 403 เมื่อบริษัทถูกพัก ยกเว้น route billing/subscription เพื่อให้ต่ออายุได้

**ตรวจสอบ** — `saas.md` §12: `expiresAt` ผ่านไป → บอทไม่ตอบ AI แต่แชทยังเข้า inbox · plan ที่ `productRag: false` → ไม่เข้า product RAG

---

### S-15 · ไม่เช็ค `AdminMember.status` + `createOwner` เปิดใน SaaS

**ปัญหา** — [admin-jwt.service.ts:64](../src/modules/admin/auth/admin-jwt.service.ts#L64) `authenticate()` และ [admin-auth.service.ts:37](../src/modules/admin/auth/admin-auth.service.ts#L37) `login()` ไม่ select/เช็ค `status` · `POST /api/admin/auth/owner` ไม่ติด `@DedicatedOnly()` (ทั้งโปรเจกต์ไม่มีใครใช้ decorator นี้) · ไม่มี Redis cache `c:auth:{adminId}` ตาม §3.1

**วิธีแก้**
- `login()` และ `authenticate()` เช็ค `status === 'ACTIVE'` (ไม่ผ่าน = 401 ข้อความเดียวกับรหัสผิด)
- `createOwner` route ติด `@DedicatedOnly()`
- (ตามแผน) cache `c:auth:{adminId}` TTL 5 นาที และ `DEL` เมื่อเปลี่ยนรหัส / role / status

---

### S-16 · `@RequireMenu` ไม่ถูกใช้ + guard ปล่อยผ่านเมื่อ `menus = null`

**ปัญหา** — ไม่มี controller ไหนติด `@RequireMenu` · [menu-permission.guard.ts](../src/infra/tenancy/guards/menu-permission.guard.ts) เช็คเฉพาะเมื่อ `scope.menus` ไม่ null แต่ค่า default ของ role `admin` คือ `team: false` ([menu-permission.service.ts](../src/modules/saas/menu/menu-permission.service.ts)) → admin ที่ `menus = null` ผ่าน route `team` ได้

**ผลกระทบ** — owner ปิดเมนู billing ให้ staff แล้ว staff ยังยิง `GET /api/admin/bill/history` ได้ (ซ่อนแค่ใน UI)

**วิธีแก้**
1. ย้าย logic คำนวณเมนูไปที่ resolver ตัวเดียว: `effective = PlanEntitlements ∩ RoleDefaults ⊕ membership.menus` ใช้ทั้งใน `GET /api/admin/me/menus` และ guard
2. guard: `if (effective[requiredMenu] !== true) throw 403` (dev/owner ผ่านเสมอ)
3. ติด `@RequireMenu('<key>')` ระดับ class ให้ทุก controller ตาม 14 key ใน `DEFAULT_MENU_KEYS` (`inbox`, `knowledge`, `categories`, `products`, `richMenu`, `channels`, `users`, `analytics`, `decisionLog`, `billing`, `aiSettings`, `team`, `settings`, `dashboard`)

**ตรวจสอบ** — `saas.md` §12: owner B ปิด billing ของ user → `GET /api/admin/me/menus` ไม่มี billing และ `GET /api/admin/bill/history` ได้ 403

---

### S-17 · CORS dynamic origin ของ widget ไม่ได้ต่อ

**ปัญหา** — [main.ts:43](../src/main.ts#L43) เรียก `createCorsDelegator(appOrigins)` ไม่ส่ง `checkAppOrigin` → origin ที่อยู่ใน `AppWidgetChannel.allowedOrigins` แต่ไม่อยู่ใน `APP_ALLOWED_ORIGINS` ติด preflight ใน browser

**วิธีแก้** — สร้าง `AppWidgetOriginService` (Set ของ origin จาก widget ที่ active ทั้งหมด, reload เมื่อได้ bus event `widget`) แล้วใน `main.ts`:
```ts
const widgetOrigins = app.get(AppWidgetOriginService);
app.enableCors({ delegator: createCorsDelegator(appOrigins, deployment.isSaas ? (o) => widgetOrigins.isAllowed(o) : undefined) });
```

**ตรวจสอบ** — `OPTIONS /api/app/...` จาก origin ของ widget พร้อม header `X-App-Key` ได้ 204

---

### S-18 · ปิดช่องทางไม่มีผลที่ ingress + App ข้าม per-channel pause

**ปัญหา**
- `ChannelConfigService.isChannelEnabled()` ไม่ถูกเรียกที่ ingress (`LineSignatureGuard` / `LineWebhookAdapter`, Facebook webhook, `AppClientGuard`) — ตอนนี้ `enabled = false` แค่หยุด AI ใน `MessageProcessorService`
- [channel-store.adapter.ts:202](../src/modules/channels/core/channel-store.adapter.ts#L202) `bypassesPipelinePause()` คืน true ให้ APP เสมอ และ [message-processor.service.ts:70](../src/modules/conversation/message/message-processor.service.ts#L70) ใช้ bypass นี้ข้ามทั้ง global switch และ per-channel pause

**ผลกระทบ** — ปิดช่องทางแล้ว webhook ยังสร้างห้องแชท · pause / ปิด App ไม่มีผล · ใน SaaS App คือ widget ของลูกค้าจริง ไม่ใช่ test chat หลังบ้าน

**วิธีแก้**
1. Ingress: LINE/FB → `enabled = false` ตอบ 200 แล้ว drop (ไม่ enqueue) · App → 404 (ตาม §7.1)
2. `processThread()`: แยกสองเงื่อนไข — bypass ใช้กับ **global switch เท่านั้น และเฉพาะ Dedicated** · per-channel `aiPaused` / `enabled` ใช้กับทุกช่องทางเสมอ

---

### S-19 · `AdminService` จัดการทีมจาก `AdminMember.companyId`

**ปัญหา** — [admin.service.ts:50](../src/modules/admin/admin.service.ts#L50) `getAllAdmin()` list ด้วย `adminMember.companyId` · [admin.service.ts:128](../src/modules/admin/admin.service.ts#L128) `deleteAdmin()` hard delete `AdminMember` · `findManageableAdmin` หาเป้าหมายด้วย `companyId: actor.companyId`

**ผลกระทบ** — SaaS: คนที่ join ผ่าน membership ไม่โผล่ในรายชื่อทีม · owner ลบ member = ลบ account ของคนนั้นทิ้งจากทุกบริษัทที่เขาอยู่

**วิธีแก้** — SaaS: list จาก `companyMembership` (include `adminMember`) · ลบ = ลบ/พัก membership + ลบ cache `c:mem:*` · เปลี่ยน role = `membership.role` · ลบ `AdminMember` ได้เฉพาะเจ้าของ account เองหรือ dev และต้องไม่มี membership เหลือ · Dedicated คงพฤติกรรมเดิม

---

### S-20 · Migration copy `tenantId → companyId` เสี่ยง KB / AiSetting หาย

**ปัญหา** — migration บรรทัด `UPDATE "answerPattern" SET "companyId" = "tenantId" ...` (รวม `microKnowledge`, `aiSettings`, `richMenu*`) — `tenantId` คือค่า `KNOWLEDGE_TENANT_ID` / `AI_SETTING_TENANT_ID` ที่ตั้งเองใน env ไม่จำเป็นต้องเท่ากับ `company.id` และ `companyId` ไม่มี FK

**ผลกระทบ** — ถ้า prod ตั้ง env เป็นค่าอื่น: แถวได้ `companyId` ที่ไม่ใช่บริษัทจริง → บอทหา KB / AiSetting ไม่เจอ · แถว `tenantId = NULL` ที่เดิมถูกซ่อน (ไม่อยู่ใน scope ของ env) จะถูกเติม default company แล้วโผล่มาตอบลูกค้า

**วิธีแก้**
1. ก่อน migrate ทุก environment ให้รัน:
   ```sql
   SELECT 'answerPattern' t, "tenantId", count(*) FROM "answerPattern" GROUP BY 2
   UNION ALL SELECT 'microKnowledge', "tenantId", count(*) FROM "microKnowledge" GROUP BY 2
   UNION ALL SELECT 'aiSettings', "tenantId", count(*) FROM "aiSettings" GROUP BY 2;
   SELECT id FROM company;
   ```
2. แก้ migration ให้ copy เฉพาะ `tenantId` ที่เป็น company จริง: `... WHERE "companyId" IS NULL AND "tenantId" IN (SELECT id FROM "company")`
3. แถวที่ `tenantId` ไม่ตรงกับ scope ที่ env ใช้อยู่: ตัดสินใจทีละ environment (ปิด `active` หรือย้ายไปบริษัทที่ถูกต้อง) **ก่อน** backfill
4. ถ้า migration นี้ยังไม่เคยรันที่ไหนนอกจาก local: แก้ไฟล์ migration เดิมได้ · ถ้ารันที่ shared DB แล้ว: เพิ่ม migration ใหม่เพื่อแก้ข้อมูล

---

### S-21 · F1 password plaintext ยังอยู่ + Member password ใช้ key ร่วม

**ปัญหา**
- F1 ยังไม่แก้: [answer-template.service.ts:189](../src/shared/templates/answer-template.service.ts#L189) และ [:201](../src/shared/templates/answer-template.service.ts#L201) ใส่ password ลงข้อความตอบ → ไปอยู่ใน `lineDelivery.text`, `lineChatHistory.text`, `lineConversation.lastMessage` ถาวร (ละเมิด invariant ข้อ 8 ใน CLAUDE.md)
- [registration.service.ts:123](../src/modules/registration/registration.service.ts#L123) เปลี่ยน `Member.password` จาก bcrypt เป็น AES โดยใช้ `CREDENTIAL_ENC_KEY_V1` (key เดียวกับ credential LINE/FB) แต่ไม่มีโค้ดไหนถอดรหัสกลับ และถ้า key ผิดรูปจะ fallback เป็น bcrypt เงียบ ๆ

**ผลกระทบ** — เข้ารหัสในตาราง member แต่ plaintext ยังอยู่ในประวัติแชท = ไม่ได้ปลอดภัยขึ้น · key รั่วตัวเดียวเปิดได้ทั้ง credential และ password

**วิธีแก้**
1. F1 (ทำก่อน): `lineDelivery` เก็บ `text` แบบ mask (`รหัสผ่าน: ••••••`) + คอลัมน์ `secretText` เข้ารหัส (secret-box) ที่ใช้ตอนส่งเท่านั้น และตั้งเป็น NULL เมื่อสถานะเป็น `ACCEPTED` / `FAILED` · history / preview / Redis context ใช้ข้อความ mask เสมอ (ทางเลือกที่ดีกว่า: ไม่ส่ง password ในแชท แต่ส่งลิงก์ตั้งรหัสครั้งเดียว)
2. Member password: ถ้าไม่มี use case ให้บริษัทดูรหัส → กลับไปใช้ bcrypt · ถ้าต้องการตาม `saas.md` §5.1 → ใช้ key แยก `MEMBER_PASSWORD_ENC_KEY_V<n>`, fail ตอน boot ถ้า key ผิดรูป (ห้าม fallback เงียบ), endpoint ถอดรหัสต้องเป็น owner + บันทึก AuditLog

---

### S-45 · บริษัทเดียวทำให้คิวของทุกบริษัทช้า

**ปัญหา**
- ทุกช่องทางทุกบริษัทใช้คิว `chat-events` เดียว · limiter `12 jobs/s` ([chat-events.queue.ts:16](../src/modules/conversation/queue/chat-events.queue.ts#L16)) เป็นของ**ทั้งคิว** เพิ่ม pod ไม่ช่วย · concurrency 10 ต่อ pod
- บริษัทที่เกิน slot ถูก `moveToDelayed(+1s)` ([chat-events.processor.ts:87-93](../src/modules/channels/chat-events.processor.ts#L87)) แล้ววนกลับมาใหม่ทุกวินาที
- ถ้าตอบไม่ทัน `timestamp + 50s` จะเปลี่ยนจาก reply token เป็น PUSH

**ผลกระทบ** — (ต้องยืนยันด้วยการทดสอบ) limiter ของ BullMQ นับทุกครั้งที่ job ถูกหยิบ job ที่ถูกเลื่อนของบริษัทที่ยิงหนักจึงกินโควตาของบริษัทอื่น · ข้อความที่ช้าเกินหน้าต่าง reply ใช้โควตาข้อความ (มีค่าใช้จ่าย) ของ LINE OA ลูกค้า

**วิธีแก้**
1. SaaS: ตั้ง `LINE_EVENTS_RATE_LIMIT_MAX` ตามผล load test หรือเอา limiter ระดับคิวออก แล้วคุมอัตราด้วย bucket ของ AI/embed (S-24, S-46)
2. delay แบบ backoff + jitter (1 → 2 → 4 → 8s) แทน 1s คงที่ และทำพร้อม room lock (S-25) เพื่อไม่ให้ลำดับสลับ
3. แยกคิวตาม S-26 · เมื่อโตเกิน Stage 1 ใช้คิวแยกตาม tier / บริษัท หรือ BullMQ Pro Groups
4. เก็บ metric ต่อบริษัท: อายุ job ตอนเริ่มทำ, จำนวนครั้งที่ถูกเลื่อน, สัดส่วน PUSH

**ตรวจสอบ** — load test ตาม Phase 7 ของแผน: 1 บริษัทยิง 50 msg/s + อีก 19 บริษัทปกติ → p95 ของ 19 บริษัทต่ำกว่า 35s

---

### S-46 · AI budget ใช้ร่วมกันทั้ง platform

**ปัญหา** — [ai-budget.service.ts:30](../src/modules/usage/rate-limit/ai-budget.service.ts#L30) `rl:ai:global` (default 30/s) ใช้ร่วมทุกบริษัท · `rl:ai:user:{userId}` ไม่มี companyId

**ผลกระทบ** — เมื่อโควตาเต็มเพราะบริษัทอื่น `tryConsume` คืน false → classifier คืน low-confidence fallback / clarify ใช้ข้อความคงที่ → **การตัดสินใจของ pipeline เปลี่ยนตามโหลดของคนอื่น** · ลูกค้าคนเดียวกันที่คุยสองบริษัทถูกนับรวม

**วิธีแก้** — SaaS: bucket 2 ชั้น `c:{companyId}:rl:ai:sec` (จาก `aiCallsPerSec`) แล้วจึง global ที่ตั้งจากเพดาน provider จริง · user key มี companyId · Dedicated คง key เดิม

---

### S-47 · ความเสี่ยงตอน deploy

**ปัญหา**
- migration `20261207000000_saas_phase1_foundation` ทำ backfill `UPDATE` ตารางใหญ่ (`lineChatHistory`, `lineDelivery`, `lineConversation`, `lineMember`) และสร้าง index จำนวนมากแบบไม่ `CONCURRENTLY` ในรอบเดียว
- `IS_SAAS=false` [ปฏิเสธการ boot เมื่อ company มากกว่า 1 แถว](../src/infra/tenancy/deployment-mode.service.ts) — ของเดิมแค่ fail closed บางฟีเจอร์แต่ยังทำงานได้

**ผลกระทบ** — เขียนข้อความเข้า DB ค้างระหว่าง migrate · ลูกค้าเดิมที่บังเอิญมี 2 แถวจะ start ไม่ขึ้นหลัง deploy

**วิธีแก้** — ก่อน deploy ทุก environment: `SELECT count(*) FROM company;` ต้อง ≤ 1 · ซ้อม migrate บนสำเนา DB จริงและจับเวลา · ถ้านานเกินรับได้: แยก backfill เป็น batch และสร้าง index `CONCURRENTLY` นอก tx · backup + แผน rollback ของโค้ด (คอลัมน์ใหม่เป็น nullable โค้ดเก่าจึงควรรันต่อได้ — ต้องทดสอบ)

---

## P2 — ยังไม่ครบตามแผน / เสี่ยงตอน scale

### S-22 · Fail-open `companyId ? {...} : {}` + ไม่มี Prisma query guard

**ปัญหา** — pattern นี้อยู่ใน `LineHandoffHandler`, `NotificationService`, `UsersService`, `AdminSysCategoryService`, `AdminKnowledgePattern/MicroService`, `ConversationHistoryService`, `LineWebhookService`, `LineImageArchiveService`, `LineChatImportHook`, `RegistrationService`, `FileStorageService.locate` — ถ้าใน SaaS context หลุด (fire-and-forget, timer, callback) จะ query/แก้ทุกบริษัท ขัดกับ §2 ที่กำหนดให้ fail closed · ไม่ได้สร้าง `prisma-company-guard.extension.ts` (§10.2) · [channel-handoff.handler.ts:64](../src/modules/channels/core/channel-handoff.handler.ts#L64) ไม่ select/ส่ง `companyId` ให้ `notifyChannelAdminRequired`

**วิธีแก้**
1. สร้าง helper กลาง:
   ```ts
   async scopeWhere() {
     const id = await this.ctx.requireCompanyId(() => this.deployment.singletonCompanyId());
     return companyScopeWhere(id, this.deployment.isSaas);
   }
   ```
   แทน pattern เดิมทุกจุด และทุก write ใส่ `companyId` จาก `requireCompanyId()` เสมอ
2. `ChannelHandoffHandler`: select `companyId` ของ conversation แล้วส่งต่อ + scope `updateMany` ด้วย companyId
3. `prisma-company-guard.extension.ts`: เปิดเฉพาะ `NODE_ENV in (development, test)` + `IS_SAAS=true` → throw เมื่อ query ตาราง tenant โดยไม่มี `companyId` ใน `where` / `data`

---

### S-23 · Abuse key เป็น global และใช้ limit จาก `.env`

**ปัญหา** — [ban.service.ts:19-20](../src/modules/abuse/ban.service.ts#L19) (`ban:line:user:{u}`, `strikes:line:user:{u}`), [spam-detector.service.ts:11-12](../src/modules/abuse/spam-detector.service.ts#L11), [line-events.processor.ts:198](../src/modules/channels/line/worker/line-events.processor.ts#L198) `passesAbuseChecks()` ใช้ `rl:line:user:{u}:burst` และค่า `LINE_USER_BURST_LIMIT` / `LINE_USER_HOURLY_LIMIT` จาก env · ไม่เช็ค `spamProtectionEnabled`

**ผลกระทบ** — ลูกค้าโดนแบนใน A ถูกบล็อกใน B ด้วย · ค่า rate limit ที่บริษัทตั้งไม่มีผล

**วิธีแก้** — key ผ่าน `CompanyRedisService.key(suffix, { companyId: job.data.companyId, legacyKey })` (Dedicated คง key เดิมตาม S-03) · limit จาก `orchestrator.getEffectiveLimits(companyId)` ใน SaaS · ข้าม spam check เมื่อ `spamProtectionEnabled = false`

---

### S-24 · Two-tier rate limit ทำครึ่งเดียว

**ปัญหา** ([rate-limit-orchestrator.service.ts](../src/modules/usage/rate-limit/rate-limit-orchestrator.service.ts))
- ใช้จริงแค่ ingress + semaphore · `aiCallsPerSec`, `aiCallsPerUserHour`, `userBurst*`, `userHourlyLimit`, `appSessionPerIpHour` เก็บไว้แต่ไม่มีใครอ่าน
- ไม่มี `KEELA_GLOBAL_AI_RPS` / `KEELA_GLOBAL_EMBED_RPS` และไม่มี 429 backpressure (`worker.rateLimit()` + `RateLimitError`) ตาม §9.1
- เพดาน `KEELA_MAX_CONCURRENT_CHAT_JOBS` (15) มากกว่า `CHAT_EVENTS_CONCURRENCY` (10 ต่อ pod) → บริษัทเดียวกิน slot หมดได้
- semaphore เป็น counter + `EXPIRE` ที่ต่ออายุทุกครั้งที่ acquire → slot ที่รั่วจาก worker ตายจะไม่หมดอายุถ้ามีงานเข้าต่อเนื่อง

**วิธีแก้**
1. `AiBudgetService.tryConsume` ใช้ `aiCallsPerSec` / `aiCallsPerUserHour` ของบริษัท (clamp ด้วยเพดาน) + global AI/embed bucket
2. จับ provider 429 ใน worker → `await worker.rateLimit(retryAfterMs); throw Worker.RateLimitError()`
3. clamp `maxConcurrentChatJobs ≤ CHAT_EVENTS_CONCURRENCY × จำนวน pod` (หรือ config แยก)
4. semaphore เป็น ZSET: `ZREMRANGEBYSCORE key -inf now` → `ZCARD` → `ZADD key now+ttl jobId` · release = `ZREM key jobId` (slot ที่รั่วหมดอายุเองรายตัว)

---

### S-25 · F2 ลำดับข้อความยังเป็น in-memory Map

**ปัญหา** — [line-events.processor.ts:62](../src/modules/channels/line/worker/line-events.processor.ts#L62) `userProcessingTails` ยังเป็น `Map` (แค่เปลี่ยน key เป็น `companyId:userId`) · คอลัมน์ `lineConversation.activeTurnId` / `activeUntil` เพิ่มแล้วแต่ไม่มีโค้ดใช้ · semaphore ที่ `moveToDelayed(+1s)` ทำให้ข้อความแรกของลูกค้าถูกเลื่อนขณะที่ข้อความถัดไปได้ทำก่อน

**วิธีแก้** — ทำ room lock แบบเดียวกับ App (`channelConversations.activeTurnId`): claim `lineConversation.activeTurnId = turnId, activeUntil = now+120s` แบบ conditional update · ก่อนประมวลผลเช็คว่าไม่มี event ของ member เดียวกันที่ timestamp เก่ากว่ายังไม่เสร็จ (ถ้ามี → delay ตัวเอง) · ปล่อย lock ใน `finally`

---

### S-26 · ยังไม่แยก queue

**ปัญหา** — [chat-events.queue.ts](../src/modules/conversation/queue/chat-events.queue.ts) ประกาศ `CHAT_LINE_QUEUE` / `CHAT_CHANNELS_QUEUE` แต่ไม่มีใครใช้ ยังวิ่ง `chat-events` queue เดียว (§9.2 Stage 1)

**วิธีแก้** — register 2 queue + processor (`chat-line`: concurrency 30, lockDuration 120s · `chat-channels`: concurrency 20) · LINE adapter enqueue ไป `chat-line`, Facebook ไป `chat-channels` · คง worker ของ `chat-events` ไว้อีก 1 release เพื่อเก็บ job ที่ค้างตอน deploy

---

### S-27 · Private deal / includedCredit ไม่ถูกใช้

**ปัญหา** — `customPriceThb`, `bonusCredit` (`CreditPackageTargetCompany`) และ `includedCredit` (`Plan`) ถูกเก็บจาก [platform-console.controller.ts](../src/modules/saas/platform/platform-console.controller.ts) แต่ `AdminBillService` ยังคิดเงินจาก `packagePrice.priceThb` และไม่มีใครเติม `includedCredit`

**วิธีแก้** — ตอน `createTopup`: หา deal ที่ยังไม่หมดอายุ → `priceThb = customPriceThb ?? priceThb`, `credit = creditAmount + (bonusCredit ?? 0)` แล้ว**เก็บค่าที่ quote ไว้บนแถว topup** (confirm ใช้ค่าที่เก็บ ไม่อ่าน deal ใหม่) · `includedCredit` เติมตอน approve subscription (S-06) ด้วย ledger idempotent

---

### S-28 · dev confirm/reject topup ได้ 400

**ปัญหา** — [admin-bill.controller.ts:62-80](../src/modules/admin/bill/admin-bill.controller.ts#L62) route `@AdminGuard('dev')` ไม่มี `@NoCompanyRequired()` → SaaS guard บังคับ `X-Company-Id` สำหรับ dev → dev ที่ดูรายการจาก `/api/platform/topups/pending` กด approve แล้วได้ 400

**วิธีแก้** — ติด `@NoCompanyRequired()` ทั้ง confirm และ reject (service ใช้ `topup.companyId` อยู่แล้ว) + บันทึก AuditLog `companyId = topup.companyId`

---

### S-29 · `ProductIndexService` ไม่ fair

**ปัญหา** — SaaS ใช้ `ORDER BY p.id LIMIT 20` ([product-index.service.ts:274](../src/modules/products/search/product-index.service.ts#L274)) และ job `orderBy createdAt take 10` ข้ามทุกบริษัท → บริษัทที่สินค้าเยอะแย่งคิว index ของบริษัทอื่น (§9.2 ต้องการ fair round-robin)

**วิธีแก้** — เลือกแบบแบ่งต่อบริษัท:
```sql
SELECT id, "companyId" FROM (
  SELECT p.id, p."companyId", row_number() OVER (PARTITION BY p."companyId" ORDER BY p.id) rn
  FROM products p WHERE p.status = 'ACTIVE' AND NOT EXISTS (...)
) x WHERE rn <= 5 LIMIT 20;
```
ทำแบบเดียวกันกับ job queue · ข้ามบริษัทที่ entitlement `productRag = false`

---

### S-30 · WebSocket หลาย instance + workspace switch

**ปัญหา** — ไม่มี `@socket.io/redis-adapter` (§7.2) → มีมากกว่า 1 instance แล้ว emit ไม่ข้ามเครื่อง · `PresenceGateway.ensureScope()` ([presence.gateway.ts:276](../src/modules/admin/presence/presence.gateway.ts#L276)) ผูก scope จาก `admin.companyId` ครั้งเดียว ไม่รองรับ `handshake.auth.companyId` / `workspace:switch` (§1 ข้อ 6)

**วิธีแก้** — ตั้ง `RedisIoAdapter` ใน `main.ts` · Presence ใช้ resolver เดียวกับ S-01 และรองรับ `workspace:switch` (leave room เก่า, join room ใหม่, reset `scopeP`)

---

### S-31 · `eligible()` เทียบ `tenantId`

**ปัญหา** — [knowledge-retrieval.service.ts:401](../src/modules/knowledge/knowledge-retrieval.service.ts#L401) เทียบ `item.metadata?.tenantId === this.scope.tenantId` · [semantic-search.service.ts:108](../src/modules/knowledge/semantic-search.service.ts#L108) ไม่ส่ง `companyId` ใน metadata

**ผลกระทบ** — ไม่ใช่การรั่วข้ามบริษัท (query ด้านบนกรอง companyId แล้ว) แต่แถวที่ `tenantId` ไม่ตรงกับ env จะถูกตัดทิ้งเงียบ ๆ แม้เป็นของบริษัทนั้น

**วิธีแก้** — ใส่ `companyId` ใน metadata ทุก source (pattern / micro / vector) · `eligible()`: มี company scope → เทียบ `companyId` · ไม่มี → เทียบ `tenantId` แบบเดิม · ต้องรัน retrieval test ภาษาไทยตาม `.claude/rules/rag-ai.md`

---

### S-32 · Signup / join code / slug

**ปัญหา** — [saas-auth.controller.ts:45](../src/modules/saas/auth/saas-auth.controller.ts#L45) signup ไม่มี rate limit · [workspace.service.ts:227](../src/modules/saas/workspace/workspace.service.ts#L227) join code จำกัด 10/ชม. ต่อ user เท่านั้น (§3.2 กำหนด 5/15 นาที ต่อ user **และ IP**) · `createCompany()` ไม่จับ P2002 ของ `slug` → 500 · user ทั่วไปสร้างบริษัทได้ไม่จำกัด (แต่ละบริษัทได้ wallet + trial)

**วิธีแก้** — signup: `rl:saas:signup:{ipHash}` (เช่น 5/ชม.) · join code: นับทั้ง `{adminId}` และ `{ipHash}` 5/15 นาที · slug ชน → 409 (หรือสุ่ม suffix ใหม่เมื่อ slug ถูกสร้างอัตโนมัติ) · จำกัดจำนวนบริษัทต่อ user ที่ไม่ใช่ dev ด้วย config

---

### S-33 · Invalidate credential ไม่ลบ cache `key:{channelKey}`

**ปัญหา** — [line-credential.service.ts:96](../src/modules/channels/line/connection/line-credential.service.ts#L96) `invalidate(companyId)` ลบแค่ `company:{id}` แต่ `LineSignatureGuard` ใช้ `forChannelKey()` ที่ cache ไว้ใต้ `key:{channelKey}` → หลังเปลี่ยน secret ยังตรวจ signature ด้วย secret เก่าได้ถึง 60 วินาที

**วิธีแก้** — เก็บ map `channelKey → companyId` ใน cache แล้วลบทั้งสอง entry หรือ `cache.clear()` ทุกครั้งที่ credential เปลี่ยน (เกิดไม่บ่อย) · event `cred` บน bus ให้ทุก instance ทำแบบเดียวกัน

---

### S-34 · Widget cache / session ไม่ตรงบริษัท / origin validation

**ปัญหา** — [app-client.guard.ts](../src/modules/channels/app/guards/app-client.guard.ts) cache widget 60s ไม่มี bus invalidate (ปิด widget แล้วยังใช้ได้ 60s) · `AppSessionGuard` ไม่เช็คว่า `guest.companyId === appCaller.companyId` · [app-widget.controller.ts](../src/modules/saas/widget/app-widget.controller.ts) รับ origin ด้วย `z.string().url()` (รับ path / scheme อื่นได้ ซึ่งไม่มีวัน match `Origin` header)

**วิธีแก้** — publish `widget` เมื่อ update/delete และลบ cache ใน guard ทุก instance · `AppSessionGuard`: มี `appCaller.companyId` แล้วไม่ตรง → 401 (SaaS บังคับ) · validate origin: `new URL(o).origin === o` และ `https:` เท่านั้น (ยกเว้น localhost ใน dev)

---

### S-35 · Test ไม่ครอบ §12

**ปัญหา** — [saas-isolation.spec.ts](../src/modules/saas/test/saas-isolation.spec.ts) และ guard spec ใช้ mock prisma ทั้งหมด (เช่น test "B subscribe plan ของ A ไม่ได้" mock `findFirst` ให้คืน null เอง) · ไม่มี test ของ membership guard order, LINE same customer, handoff/notification, chat import, worker recovery, product multi-business, member, rate limit, Dedicated regression บน DB จริง · `admin-ai-setting.service.spec.ts` พังเพราะ `AiSetting.companyId` ใหม่

**วิธีแก้** — แก้ spec ที่พัง · เพิ่ม integration suite รันกับ test DB (`IS_SAAS=true` และ `false`) ตาม checklist ด้านล่าง · ทุก bug ในไฟล์นี้ต้องมี test ที่ fail ก่อนแก้

---

### S-36 · pgvector ไม่ได้เปิด iterative scan

**ปัญหา** — ไม่มี `hnsw.iterative_scan` ในโค้ด (§10.2) · query vector กรอง `companyId` หลัง HNSW scan → เมื่อมีหลายบริษัท ผลอาจได้น้อยกว่า `LIMIT` และ recall ตก

**วิธีแก้** — ใน vector query (answer pattern, micro, product) ใช้ `SET LOCAL hnsw.iterative_scan = 'relaxed_order'` ภายใน tx สั้น ๆ (ไม่มี network call ใน tx) แล้วห่อด้วย `WITH candidates AS MATERIALIZED (...) ORDER BY score DESC` · วัด recall ใหม่ด้วย Thai retrieval test

---

### S-48 · `POST /api/admin/auth/add` สร้าง account ลอยใน SaaS

**ปัญหา** — [admin-auth.service.ts:68](../src/modules/admin/auth/admin-auth.service.ts#L68) สร้าง `AdminMember` ที่ `companyId = null` และไม่สร้าง `CompanyMembership` · รับ `role: 'owner'` ได้

**ผลกระทบ** — account ที่สร้างเข้าบริษัทไหนไม่ได้ แต่จอง username / email / phone ซึ่ง unique ทั้ง platform

**วิธีแก้** — ติด `@DedicatedOnly()` · SaaS ใช้ invitation (หลังแก้ S-12)

---

### S-49 · owner คืนเครดิต reservation `UNKNOWN` ให้ตัวเองได้

**ปัญหา** — [credit.controller.ts:20](../src/modules/usage/credit-point/credit.controller.ts#L20) `release` เป็น `dev, owner` (scope บริษัทถูกต้องแล้ว) แต่ `UNKNOWN` แปลว่า provider อาจคิดเงิน platform ไปแล้ว

**ผลกระทบ** — ลูกค้าตัดสินใจคืนเครดิตที่ platform อาจต้องจ่ายจริง

**วิธีแก้** — `@PlatformInSaas()` บน `release` · owner ยังดูรายการได้

---

### S-50 · เลือก business type ที่ไม่มี preset ได้

**ปัญหา** — [workspace.controller.ts](../src/modules/saas/workspace/workspace.controller.ts) รับ `APPOINTMENT` และ `GENERAL` แต่ [presets/index.ts](../src/modules/products/attributes/presets/index.ts) มีแค่ `ECOMMERCE`, `TRANSPORT`, `EDUCATION`

**ผลกระทบ** — บริษัทเหล่านั้นได้ catalog 0 field → เขียน meta ไม่ได้ และ product planner ล้ม

**วิธีแก้** — สร้าง enum ของ request จาก registry `BUSINESS_PRESETS` โดยตรง · ถ้าต้องการ `GENERAL` ให้เพิ่ม preset + prompt ก่อน

---

## P3 — เล็กน้อย

### S-37 · Preview Redis key ไม่แยกบริษัท

**ปัญหา** — `admin-userview.service.ts` ใช้ `preview:session:{adminId}:{sessionId}` ฯลฯ ไม่มี companyId — ผลกระทบจริงเกิดเฉพาะเมื่อคนเดียวสลับบริษัทแล้วใช้ `sessionId` เดิม

**วิธีแก้** — scope เฉพาะ key ของ session/lock/request ผ่าน `CompanyRedisService` · **ห้ามเปลี่ยนรูปแบบ userId `preview:{adminId}:{sessionId}`** เพราะ [commerce-owner.ts:36](../src/modules/products/rag/commerce-owner.ts#L36) parse ด้วย regex นี้

---

## พฤติกรรม pipeline เทียบกับของเดิม

เป้าหมาย: ลำดับ decision → action เหมือนเดิมทุกขั้น ต่างแค่ "อ่านข้อมูลของบริษัทไหน"

**โครงสร้างหลักยังเหมือนเดิม:** router, rule intent, ลำดับ gate, grounded answer, product token renderer และ outbox ไม่ถูกแทนที่ · context ของบริษัทถูกส่งต่อเข้า `MessageProcessorService` ด้วย `runForCompany(thread.companyId)` · entity marker cache และ KB snapshot แยกตามบริษัทแล้ว · LINE / Facebook credential แยกตามบริษัท · wallet หักตามบริษัท

**จุดที่พฤติกรรมต่างจากเดิมในโค้ดปัจจุบัน**

| ขั้นตอน | ต่างอย่างไร | โหมด | ข้อ |
|---|---|---|---|
| Webhook ingress | limit ลดเหลือ 15/s | Dedicated | S-10 |
| Worker | semaphore เลื่อน job → ช้าลงและสลับลำดับได้ | ทั้งคู่ | S-10, S-25, S-45 |
| Abuse check | ban / limit ใช้ร่วมข้ามบริษัท | SaaS | S-23, S-43 |
| Mute / session / context | อ่านคนละ key กับแอดมิน | Dedicated | S-03 |
| Pause | switch กลางถูกแก้โดย owner ได้ · ปิดช่องทางไม่มีผลกับ App | SaaS / ทั้งคู่ | S-38, S-18 |
| Rich menu | reply ใหม่ไม่ถูกโหลด | ทั้งคู่ | S-05 |
| Retrieval | KB ใหม่มองไม่เห็น · แถวที่ `tenantId` ไม่ตรง env ถูกตัด → route เปลี่ยนจาก DIRECT/RAG เป็น LOW_CONFIDENCE → handoff | ทั้งคู่ | S-02, S-20, S-31, S-36 |
| Prompt / tone | AiSetting ใหม่ไม่ถูกใช้ | Dedicated | S-44 |
| Model / provider | เปลี่ยนตามบริษัทอื่นได้ | SaaS | S-40 |
| LLM call | โดนปัดตกเพราะโหลดของบริษัทอื่น | SaaS | S-46 |
| Handoff / notification | ไม่ถึงแอดมิน / ไม่ส่ง companyId | Dedicated / SaaS | S-04, S-22 |
| Delivery | ตอบช้าจนใช้ PUSH | SaaS | S-45 |
| บริษัทใหม่ | wallet = 0 ([workspace.service.ts](../src/modules/saas/workspace/workspace.service.ts) `createCompany`) → ทุก turn ที่ต้องใช้ AI **เงียบ** ตามกติกา `withoutCredit` · ไม่มี AiSetting / category เริ่มต้น | SaaS | S-14 |

ข้อสุดท้ายไม่ใช่ bug ของ pipeline แต่ลูกค้าใหม่จะเห็นเป็น "บอทไม่ตอบ" → ตอนสร้างบริษัทควรให้เครดิต trial (ledger แบบ idempotent) หรือแสดงสถานะ "เครดิตหมด" ใน dashboard

**วิธีพิสูจน์ว่า "เหมือนเดิม"** — เตรียมชุดคำถามภาษาไทย (FAQ ตรง, RAG, ความมั่นใจต่ำ, general, สินค้า, ขอแอดมิน, rich menu, ติดตามต่อเนื่อง) รันบน `main` แล้วเก็บ `decisionLogs.answerMode / fallbackReason / route` เป็น baseline → รันซ้ำบน branch ที่แก้แล้วทั้ง `IS_SAAS=false` และ `true` (ข้อมูลเดียวกันในบริษัท A) → ต้องตรงกันทุกแถว การเทียบนี้ยังไม่เคยทำ

---

## Performance: Redis / Queue / DB

| เรื่อง | สภาพตอนนี้ | สิ่งที่ต้องทำ |
|---|---|---|
| Queue | คิวเดียว · limiter 12/s ทั้งคิว · concurrency 10/pod | S-26, S-45 |
| ความจุโดยประมาณ | สมมติ turn ที่เรียก AI ใช้เฉลี่ย 3s (ตัวเลขสมมติ ยังไม่ได้วัด): 1 pod ≈ 3 turn/s และ backlog เกิน ~150 job จะเริ่มหลุดหน้าต่าง reply 50s | วัด latency จริงจาก decision log แล้วคำนวณจำนวน pod |
| ลำดับข้อความหลาย pod | `Map` ในเครื่อง | S-25 — **ต้องเสร็จก่อน scale เกิน 1 pod** |
| Redis | 1 instance ใช้ทั้ง BullMQ, session, rate limit, pub/sub · แผนกำหนด `noeviction` | ตั้ง alert หน่วยความจำ (เต็มแล้ว enqueue จะ error = webhook รับข้อความไม่ได้) · ทุก key ใหม่ต้องมี TTL · แยก 2 instance ตาม Stage 2 |
| Redis `SCAN` | `clearAll` scan ทั้ง keyspace | จำกัด prefix ต่อบริษัท (S-43) |
| Postgres pool | default 20 connection / instance (`DEFAULT_POOL_MAX`) | คำนวณ pod × pool ≤ `max_connections` หรือใช้ PgBouncer |
| pgvector | กรอง `companyId` หลัง HNSW | S-36 |
| Cache KB ในเครื่อง | LRU 200 บริษัท, ≤ 500 แถว/ตาราง/บริษัท | ดู RSS ตอน load test |
| Product index | ไม่แบ่งคิวต่อบริษัท | S-29 |
| AI call ต่อ turn | จำนวนเท่าเดิม · F10 (นับต่อ call ไม่ใช่ต่อข้อความ) ยังอยู่ | S-46 |
| Socket.IO | ไม่มี redis adapter | S-30 — ต้องเสร็จก่อนมี API มากกว่า 1 instance |

---

## ลำดับการแก้ (แบ่ง PR)

| PR | เนื้อหา | ID |
|---|---|---|
| **1. Dedicated กลับมาเหมือนเดิม** | guard fallback singleton, Redis key, notification, rich menu, ingress/semaphore เฉพาะ SaaS, AiSetting | S-02, S-03, S-04, S-05, S-10, S-44 |
| **2. ปิด route ระดับ platform** | `@PlatformInSaas()`, pause, ราคา, provider, clear-all/ban, auth, role, คืนเครดิต | S-13, S-15, S-38, S-39, S-40, S-43, S-48, S-49 |
| **3. Guard + data isolation** (หลัง PR 2) | membership resolver, CompanyService, chat import, AdminService, AI usage, embedding, `scopeWhere()` + Prisma guard | S-01, S-08, S-09, S-19, S-22, S-41, S-42 |
| **4. Schema + deploy** | partial unique, เลิก upsert, migration tenantId, ซ้อม migrate | S-07, S-11, S-20, S-47 |
| **5. Billing** | subscribe ต้องอนุมัติ, TRIAL + เครดิตเริ่มต้น, gate/entitlement, deal pricing, dev topup | S-06, S-14, S-27, S-28 |
| **6. Security** | invite token, RequireMenu, CORS, channel enable, F1 + member password, signup/join throttle, widget | S-12, S-16, S-17, S-18, S-21, S-32, S-34 |
| **7. Scale** | abuse keys, rate limit, room lock, queue, fair indexer, redis-adapter, credential cache, iterative scan, preview key, business type | S-23–S-26, S-29–S-31, S-33, S-36, S-37, S-45, S-46, S-50 |
| **8. Tests** | integration suite + baseline decision log (เขียนคู่กับทุก PR) | S-35 |

กฎที่ต้องทำตามระหว่างแก้: schema → `.claude/rules/prisma.md` (ห้าม `db push`, review SQL, วางแผน backfill) · retrieval / threshold → Thai retrieval test (`.claude/rules/rag-ai.md`) · ทุก LLM/embedding ผ่าน billing wrapper · ไม่มี network call ใน DB tx

---

## Checklist ยืนยันหลังแก้

**Dedicated (`IS_SAAS=false`) — ต้องเหมือน `main` 100%**
- [ ] owner เดิม (`companyId = NULL`) สร้าง AnswerPattern → บอทตอบได้ (S-02)
- [ ] แอดมินตอบลูกค้า → บอทเงียบ · resume-bot → บอทกลับมา (S-03)
- [ ] ลูกค้าขอแอดมิน → socket ของ owner เดิมได้ notification (S-04)
- [ ] สร้าง rich menu reply ใหม่ → กดใน LINE ได้คำตอบ (S-05)
- [ ] 50 events/s ไม่มี 503 (S-10)
- [ ] Redis key ทุกตัวเหมือน `main` (ไม่มี `c:` prefix) (S-03)
- [ ] DB ที่มี 2 company → refuse to boot · bare `/api/line/webhooks` ใช้ได้ · App ไม่ส่ง `X-App-Key` ใช้ได้ · `POST /api/admin/auth/owner` ใช้ได้
- [ ] jest ชุดเดิมผลเท่ากับ baseline ของ `main`
- [ ] แก้ AiSetting → บอทใช้ค่าใหม่ (S-44)
- [ ] owner เดิมยัง pause pipeline, แก้ราคา AI, เปลี่ยน model, clear-all ได้เหมือนเดิม (S-38–S-40, S-43)
- [ ] ชุดคำถาม baseline ได้ `answerMode` / `fallbackReason` ตรงกับ `main`
- [ ] ซ้อม migrate บนสำเนา DB จริง + `count(company) ≤ 1` (S-47)

**SaaS (`IS_SAAS=true`) — ตาม `saas.md` §12**
- [ ] สมัคร → สร้าง A (owner) → join B (admin) → สิทธิ์ตาม membership · C = 403 (S-01)
- [ ] owner B ปิด billing ของ user → API 403 (S-16)
- [ ] B แก้ชื่อบริษัท / category / rich menu / import → A ไม่กระทบ (S-05, S-08, S-09, S-11)
- [ ] `U999` ทัก A และ B → 2 แถว · ขอแอดมินใน A → B ไม่ถูกเปลี่ยนและไม่ได้ socket (S-07, S-22)
- [ ] Worker ตายกลางคัน → recovery ใช้ token ของบริษัทเจ้าของงาน
- [ ] Pause LINE ของ A → FB ของ A และ LINE ของ B ยังตอบ · ปิด App ของ A → 404 (S-18)
- [ ] owner subscribe ตรงไม่ได้ · dev approve แล้ว credit เข้าครั้งเดียว · หมดอายุ → AI หยุด (S-06, S-14)
- [ ] Private deal ของ A: B ไม่เห็น ซื้อด้วย UUID ไม่ได้ · A ได้ราคา/bonus ของ deal (S-27)
- [ ] สมัครด้วย email ของผู้ถูกเชิญ → รับคำเชิญไม่ได้ (S-12)
- [ ] A ตั้ง limit เกินเพดาน → ถูก cap · A ยิงหนัก → B ยังตอบไว (S-24)
- [ ] Widget origin ใหม่ผ่าน CORS preflight (S-17)
- [ ] owner ของ B เรียก pause pipeline / ai-pricing / provider settings / reservation release → 403 (S-38–S-40, S-49)
- [ ] B เรียก AI usage และ embedding coverage/search/usage ไม่เห็นข้อมูลของ A (S-41, S-42)
- [ ] B clear-all / ban ไม่กระทบ key ของ A (S-43)
- [ ] Load test noisy neighbor: p95 ของบริษัทอื่น < 35s และไม่เกิด fallback จาก budget (S-45, S-46)
- [ ] ทุก route ใน `src/` ถูกจัดประเภทเป็น company / platform / public และมี test กวาดอัตโนมัติ (กัน route ใหม่หลุด)

---

## ความพร้อมหลังแก้ครบ + ความเสี่ยงที่เหลือ

> ตัวเลขเป็น**การประเมินจากการอ่านโค้ด ไม่ได้วัด** ใช้จัดลำดับความสำคัญเท่านั้น · สมมติว่าแก้ครบทุกข้อพร้อม test ผ่าน

| เป้าหมายการเปิดใช้ | ความพร้อมโดยประมาณ | เงื่อนไข |
|---|---|---|
| อัปเกรดลูกค้า Dedicated เดิม | ~90% | PR 1–4 + เทียบ baseline + ซ้อม migrate |
| SaaS แบบ pilot (2–5 บริษัทที่เชิญเอง, dev อนุมัติการเงินด้วยมือ, 1 instance) | ~80% | PR 1–6 |
| Full SaaS เปิดสมัครเอง | ~65% | PR 1–8 แล้วก็ยังขาดหัวข้อด้านล่าง |

| มิติ (กรณี full SaaS) | หลังแก้ | ที่ยังไม่มั่นใจ |
|---|---|---|
| เห็น/แก้เฉพาะข้อมูลตัวเอง | ~80% | การ scope ทำรายจุดใน service ไม่มีชั้นบังคับใน DB (ไม่มี RLS) · รอบสองยังเจอ P0 ข้ามบริษัทใหม่อีก 6 ข้อ จึงน่าจะยังมีที่ตกหล่น |
| Pipeline เหมือนเดิม | ~85% | ยังไม่เคยเทียบ baseline · ลำดับข้อความภายใต้โหลด |
| Billing / subscription | ~65% | ไม่มี payment gateway, ใบเสร็จ, การต่ออายุ/dunning, reconcile ยอดกับ provider |
| Performance / scale | ~60% | ไม่เคย load test · คิวและ Redis ยังใช้ร่วมกัน |
| Operation / compliance | ~40% | ดูรายการด้านล่าง |

**สิ่งที่ยังไม่อยู่ใน S-01–S-50 (ต้องมีก่อนเปิดสมัครสาธารณะ)**
- ยืนยัน email, ลืมรหัสผ่าน, CAPTCHA / กัน account ปลอมที่สร้างบริษัทเพื่อกินเครดิต trial
- ปิดบริษัท / export / ลบข้อมูลตาม PDPA รวมถึง storage และ vector · ข้อตกลงการประมวลผลข้อมูล
- Monitoring และ alert ต่อบริษัท: อายุคิว, `lineDelivery = UNKNOWN` (F9), เครดิตใกล้หมด, token ของ channel หมดอายุ
- Backup / restore และวิธีกู้ข้อมูลของบริษัทเดียว
- การหมุน `CREDENTIAL_ENC_KEY` เมื่อเก็บ token ของลูกค้าหลายราย
- ปัญหา core เดิมที่ความเสียหายใหญ่ขึ้นเมื่อมีหลายบริษัท: F4 (ตัวเลขใน FAQ ไม่ถูกตรวจ), F6 (evidence อยู่ใน system instruction), F7 (รูปสลิปถูกส่งให้ provider), F8 (PII ไม่มี retention)
- เพิ่มช่องทาง / feature หลังจากนี้ต้องมีกติกาบังคับว่า route และ query ใหม่ต้องระบุ company

**เรื่องที่น่ากังวลที่สุด เรียงตามลำดับ**
1. **การแยกข้อมูลพึ่งวินัยของโค้ดล้วน ๆ** — pattern `companyId ? {...} : {}` พลาดแล้วอ่านทุกบริษัทโดยไม่มี error ควรเปลี่ยนเป็น fail closed + Prisma guard (S-22) และพิจารณา Postgres RLS สำหรับตารางที่มี PII
2. **การแก้ S-01 เปิดสิทธิ์ owner ให้ทุกคนที่สมัคร** — route ที่หลุดการจัดประเภทแม้ตัวเดียวคือช่องโหว่สาธารณะ
3. **Dedicated กับ SaaS ใช้โค้ดชุดเดียวแต่คนละเส้นทาง** — ต้องรัน test ทั้งสองโหมดทุกครั้ง ไม่เช่นนั้นลูกค้าเดิมพังเงียบแบบ S-02 / S-03 / S-44 (ไม่มี error ใน log ที่ชี้ชัด)
4. **คิวและโควตาใช้ร่วมกัน** — บริษัทเดียวทำให้ทุกบริษัทช้าหรือได้คำตอบต่างไป
5. **การเงิน** — ราคา, subscribe, คืนเครดิต ต้องผ่านการทดสอบแบบกดซ้ำ / พร้อมกัน
6. **Merge กับ branch อื่น** — โค้ด core ยังเปลี่ยนอยู่ (เช่นงาน clarify / turn understanding) service ใหม่ที่ merge เข้ามาจะยังไม่มี scope บริษัท

**คำแนะนำ:** ออกเป็นลำดับ Dedicated (soak บนลูกค้าจริง) → SaaS pilot แบบเชิญ → load test + security test โดยคนนอกทีม → เปิดสมัครสาธารณะ · ก่อนเปิดสาธารณะควรรีวิวรอบที่สามแบบกวาดทุก route และทุก query หลังแก้เสร็จ

---

## ภาคผนวก A — ข้อที่ปรับระดับจากรายงานต้นทาง

| ข้อ | รายงานต้นทาง | หลังตรวจ | เหตุผล |
|---|---|---|---|
| `eligible()` เทียบ `tenantId` (S-31) | G: P1 | P2 | query ทุก source กรอง `companyId` ก่อนถึง `eligible()` จึงไม่รั่วข้ามบริษัท ผลคือตัดแถวที่ควรใช้ทิ้งเมื่อ `tenantId` ไม่ตรง env |
| Preview Redis key (S-37) | G: P1 | P3 | key มี `adminId` ซึ่งไม่ซ้ำกันอยู่แล้ว กระทบเฉพาะคนเดียวสลับบริษัทแล้วใช้ `sessionId` เดิม |
| Rich menu (S-05) | G: P0 เฉพาะ SaaS | P0 ทั้งสองโหมด | Dedicated ก็พังเพราะ worker อ่าน cache รายบริษัท แต่ service เขียน `companyId = NULL` · template (`RichMenuService`) มีปัญหาเดียวกันด้วย |
| Unique constraint (S-07, S-11) | G: P0 ทั้งกลุ่ม | S-07 = P0 · ที่เหลือ = P1 | `lineMember` ทำให้ข้อมูลย้ายบริษัท ส่วนตารางอื่นทำให้สร้างไม่ได้ (P2002) หรือสถิติปน ไม่ได้ย้ายความเป็นเจ้าของข้อมูล |
