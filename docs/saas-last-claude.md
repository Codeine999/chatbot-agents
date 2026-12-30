# แผนทำระบบ SaaS หลายบริษัท (saas-last-claude)

> **วันที่:** 31 ธันวาคม 2026 · **ฐานโค้ด:** branch `smart-fallback` commit `16a8271`
>
> **สถานะ:** เป็นแผนเท่านั้น ยังไม่ได้แก้โค้ดหรือฐานข้อมูลใดๆ ในโปรเจกต์
>
> **ที่ตรวจแล้ว:** Prisma ทั้ง 56 model, ตารางจริงหลังรัน 67 migrations (58 ตาราง), DTO/zod ประมาณ 45 ไฟล์, REST endpoint 227 เส้นใน 47 ไฟล์ และ socket event 5 ตัว, Redis key, queue, timer และ cache ทุกตัวที่พบ
>
> **ที่ทดสอบแล้ว:** SQL ในภาคผนวก ก และ ข รันจริงบน Postgres 16 ชั่วคราวที่สร้างแยกไว้ ทั้งแบบฐานเปล่าและแบบมีข้อมูลจำลอง **ยังไม่ได้ลองกับข้อมูล production** รายการที่ยังไม่ได้ตรวจอยู่ในหัวข้อ 20

## สารบัญ

1. [คำตอบสั้นของคำถามที่ถามมา](#1-คำตอบสั้นของคำถามที่ถามมา)
2. [สภาพวันนี้ และทำไมไม่ใช้ branch `saas` ต่อ](#2-สภาพวันนี้-และทำไมไม่ใช้-branch-saas-ต่อ)
3. [กฎ 10 ข้อที่ห้ามผิด](#3-กฎ-10-ข้อที่ห้ามผิด)
4. [บัญชี สมาชิกภาพ และสิทธิ์](#4-บัญชี-สมาชิกภาพ-และสิทธิ์)
5. [ฐานข้อมูลทุกตาราง](#5-ฐานข้อมูลทุกตาราง)
6. [Endpoint ทุกเส้น](#6-endpoint-ทุกเส้น)
7. [DTO และ zod](#7-dto-และ-zod)
8. [ลูกค้าทักบริษัทไหน และต้องตอบในนามใคร](#8-ลูกค้าทักบริษัทไหน-และต้องตอบในนามใคร)
9. [Pipeline และคิว](#9-pipeline-และคิว)
10. [Redis](#10-redis)
11. [Cache และค่าตั้งต่อบริษัท](#11-cache-และค่าตั้งต่อบริษัท)
12. [AI และการค้นคลังความรู้](#12-ai-และการค้นคลังความรู้)
13. [เงิน เครดิต และแพ็กเกจ](#13-เงิน-เครดิต-และแพ็กเกจ)
14. [แจ้งเตือน ไฟล์ และงานตามเวลา](#14-แจ้งเตือน-ไฟล์-และงานตามเวลา)
15. [ความปลอดภัยและข้อมูลส่วนบุคคล](#15-ความปลอดภัยและข้อมูลส่วนบุคคล)
16. [การเฝ้าระวัง](#16-การเฝ้าระวัง)
17. [ลำดับงาน 8 เฟส](#17-ลำดับงาน-8-เฟส)
18. [ชุดทดสอบก่อนเปิดบริษัทที่สอง](#18-ชุดทดสอบก่อนเปิดบริษัทที่สอง)
19. [เรื่องที่ต้องให้เจ้าของระบบตัดสินใจ](#19-เรื่องที่ต้องให้เจ้าของระบบตัดสินใจ)
20. [สิ่งที่ยังไม่ได้ตรวจ และแหล่งอ้างอิง](#20-สิ่งที่ยังไม่ได้ตรวจ-และแหล่งอ้างอิง)

ภาคผนวก: [ก. SQL ของ migration](#ภาคผนวก-ก-sql-ของ-migration) · [ข. SQL ของตัวจ่ายงาน](#ภาคผนวก-ข-sql-ของตัวจ่ายงาน) · [ค. ปัญหา S-01 ถึง S-50 ปิดที่ไหน](#ภาคผนวก-ค-ปัญหา-s-01-ถึง-s-50-ปิดที่ไหน)

---

## 1. คำตอบสั้นของคำถามที่ถามมา

**ทุกบริษัทใช้ Redis และ queue อันเดียวกันไหม**
ใช้ Redis ตัวเดียวกันได้ และใช้คิวกลางชุดเดียวกัน ไม่ต้องเปิดแยกต่อบริษัท แต่ต้องทำ 3 อย่าง คือ key ทุกตัวที่เป็นของบริษัทขึ้นต้นด้วย `c:<companyId>:`, โควตาแยกต่อบริษัท และคิวแชทต้องแบ่งงานให้ทุกบริษัทเท่ากัน ไม่ใช่ใครมาก่อนได้ก่อน

**ถ้าข้อความเข้ามาเยอะ บางบริษัทจะไม่ได้ตอบลูกค้าไหม**
ถ้าใช้คิวแบบวันนี้ จะเกิดขึ้นจริง ผมจำลองด้วยเวลาตอบจริง 500 ข้อความที่วัดไว้เมื่อ 27 ธันวาคม (เฉลี่ย 5.8 วินาทีต่อข้อความ) โดยให้บริษัท A มีข้อความเข้า 600 ข้อความใน 1 นาที และอีก 20 บริษัทมีข้อความปกติ บริษัทละ 2 ข้อความต่อนาที

| วิธีจ่ายงาน | บริษัทอื่นรอคิว (95% รอไม่เกิน) | ข้อความของบริษัทอื่นที่ตอบช้ากว่า 50 วินาที | บริษัท A รอคิว (ค่ากลาง) |
|---|---|---|---|
| วันนี้: ใครมาก่อนได้ก่อน, 10 ช่อง | 294 วินาที | 80.5% | 154 วินาที |
| แบบใหม่: แบ่งเท่ากัน, 10 ช่อง | 1.1 วินาที | 0% | 335 วินาที |
| แบบใหม่: แบ่งเท่ากัน, 20 ช่อง | น้อยกว่า 0.1 วินาที | 0% | 108 วินาที |
| แบบใหม่: แบ่งเท่ากัน, 40 ช่อง | น้อยกว่า 0.1 วินาที | 0% | 26 วินาที |

แบบใหม่ทำให้บริษัทอื่นไม่เดือดร้อน ส่วนบริษัทที่ข้อความท่วมจะช้าเฉพาะตัวเอง และแก้ได้ด้วยการเพิ่มช่อง ตัวเลข 50 วินาทีคือเส้นที่ระบบเลิกใช้ LINE reply (ฟรี) แล้วเปลี่ยนไปใช้ push ซึ่งกินโควตาของบริษัท การจำลองนี้ไม่รวมเพดานของผู้ให้บริการ AI

นอกจากช้า วันนี้ข้อความยัง **หายได้** ด้วย เพราะ webhook ตอบ LINE ว่ารับแล้ว ทั้งที่ข้อความอยู่ใน Redis ที่เดียว ถ้างานใน Redis หายก่อนถูกหยิบไปทำ ข้อความนั้นก็หายไปเลย แผนนี้จึงให้เขียนลง Postgres ก่อนตอบรับทุกครั้ง (หัวข้อ 9)

**รู้ได้อย่างไรว่าลูกค้าทักบริษัทไหน**
ดูจาก URL ของ webhook ทุกบริษัทมี URL ของตัวเอง เช่น `/api/line/webhooks/<channelKey>` ระบบใช้ `channelKey` หา channel แล้วตรวจลายเซ็นด้วย secret ของบริษัทนั้น และตรวจว่า id ของ OA หรือเพจตรงกัน จากนั้นบันทึก `companyId` และ `channelId` ติดไปกับข้อความ

**แล้วจะตอบถูกบริษัทได้อย่างไร**
ห้องแชททุกห้องผูกกับ channel ที่ลูกค้าทักเข้ามา ตอนตอบจะหยิบ token จาก channel ของห้องนั้นเสมอ ห้ามถามว่า "OA ของระบบคืออะไร" ซึ่งเป็นวิธีที่โค้ดฝั่ง LINE ทำอยู่วันนี้ (`forDeployment()`)

**1 แอดมินอยู่หลายบริษัทได้ไหม**
ได้ โดยแยก "บัญชี" ออกจาก "สมาชิกภาพ" คนเดียวมีบัญชีเดียว แต่เป็น owner ในบริษัท A และเป็นคนตอบแชทในบริษัท B ได้พร้อมกัน สิทธิ์ดูจากสมาชิกภาพของบริษัทที่เลือกอยู่เท่านั้น

---

## 2. สภาพวันนี้ และทำไมไม่ใช้ branch `saas` ต่อ

### ส่วนที่พร้อมแล้ว

- สินค้า, สต็อก, wallet, decision log, ห้องแชท App และ Facebook มี `companyId` แบบห้ามว่างแล้ว
- ตารางสินค้าใช้ foreign key แบบคู่ `(id, companyId)` ฐานข้อมูลจึงปฏิเสธข้อมูลข้ามบริษัทเอง แผนนี้ใช้วิธีเดียวกันกับทุกตาราง
- LINE และ Facebook มี `channelKey` ต่อบริษัท และเข้ารหัส token ในฐานข้อมูลแล้ว
- การรวมข้อความที่ลูกค้าพิมพ์รัว (`chatTurnMessages`) เรียงลำดับข้ามเครื่องได้แล้วด้วย lock ของ Postgres

### ส่วนที่ยังเป็นระบบบริษัทเดียว

| จุด | สิ่งที่เกิดเมื่อมีบริษัทที่สอง |
|---|---|
| `CompanyService.getCompanyId()` หยิบบริษัทแรกในตาราง ใช้ใน 12 ไฟล์ | เงินทุกบริษัทตัดจาก wallet เดียว, decision log ปนกัน |
| `forDeployment()` หา OA ของระบบ ใช้กับการส่งออกของ LINE ทุกจุด | ตอบลูกค้าของบริษัท B ด้วย OA ของบริษัท A หรือส่งไม่ออก |
| คลังความรู้และ AI setting กรองด้วยค่า env | บอทของทุกบริษัทตอบจากคลังเดียวกัน |
| ห้องแชท LINE, แจ้งเตือน, รายชื่อลูกค้า, นำเข้าแชท ไม่มีบริษัทเลย | แอดมินทุกบริษัทเห็นลูกค้าของกันและกัน |
| `lineUserId` ห้ามซ้ำทั้งระบบ | ลูกค้าคนเดียวกันที่ทัก 2 บริษัทจะถูกยึดไปอยู่บริษัทเดียว |
| ราคา AI, รุ่น AI, สวิตช์หยุดบอท เปิดให้ owner แก้ | owner ของบริษัทเดียวเปลี่ยนของทุกบริษัทได้ |

### ทำไมไม่ merge branch `saas`

Branch `saas` (7 ธันวาคม) ทำไว้ 7 เฟสแล้ว แต่เอกสาร [debug-saas.md](debug-saas.md) ตรวจพบ 50 ปัญหา เป็นระดับ P0 ถึง 17 ข้อ และยังไม่มีข้อใดถูกแก้ หลังจากแยกออกไป `smart-fallback` เดินหน้าไปอีก 32 commits แก้ 166 ไฟล์

ต้นเหตุของปัญหาส่วนใหญ่มี 3 เรื่อง

1. **มีสองโหมด** (`IS_SAAS=true/false`) และยอมให้ `companyId` ว่างได้ ทุก query จึงมีสองทางและพลาดได้ทั้งสองทาง
2. **ถ้าไม่รู้บริษัทก็ค้นทั้งระบบ** (`companyId ? { companyId } : {}`) ความผิดพลาดเล็กๆ จึงกลายเป็นข้อมูลรั่ว
3. **สิทธิ์อ่านจากบัญชี ไม่ได้อ่านจากสมาชิกภาพ** ทำให้ตารางสมาชิกภาพที่สร้างไว้ไม่มีผล

**ข้อเสนอ:** เริ่มใหม่บนโค้ดปัจจุบันตามแผนนี้ และหยิบจาก branch เดิมเฉพาะชิ้นที่ใช้ได้ คือโครงตาราง, cache แบบจำกัดขนาด และการแจ้งล้าง cache ข้ามเครื่อง ภาคผนวก ค บอกว่าแต่ละข้อใน 50 ข้อปิดตรงไหน

### ระบบที่ติดตั้งแยกให้ลูกค้าอยู่แล้ว

ใน [cors-policy.ts](../src/infra/http/cors-policy.ts) มีโดเมน dashboard หลายชื่อ เช่น `keela-grad` และ `keela-elegance` จึงน่าจะมีลูกค้าที่ใช้ระบบติดตั้งแยกอยู่แล้ว ผมไม่ได้ตรวจเครื่องเหล่านั้น แผนนี้รองรับสองทาง

- **อยู่แยกต่อไป:** ใช้โค้ดชุดเดียวกัน เท่ากับเป็น SaaS ที่มีบริษัทเดียว ไม่มีโหมดพิเศษ
- **ย้ายเข้ามารวม:** ทำได้หลังเฟส 6 เพราะตอนนั้นทุกแถวมี `companyId` แล้ว ขั้นตอนอยู่ท้ายหัวข้อ 17

---

## 3. กฎ 10 ข้อที่ห้ามผิด

1. **ไม่รู้บริษัท = error** ห้ามค้นทั้งระบบแทน และห้ามเดาบริษัทแรก
2. **ไม่มีสองโหมด** ลูกค้าที่ติดตั้งแยกคือ SaaS ที่มีบริษัทเดียว
3. **`companyId` ไม่มาจาก body หรือ query** มาจาก 3 ที่เท่านั้น: header ที่ตรวจสมาชิกภาพแล้ว, channel ที่ตรวจลายเซ็นแล้ว หรือแถวในฐานข้อมูลที่กำลังทำงานอยู่
4. **id จากภายนอกต้องคู่กับ channel เสมอ** เจ้าของบริษัทรู้ secret ของตัวเอง จึงสร้าง webhook ปลอมที่ลายเซ็นถูกต้องและใส่ `lineUserId` ของใครก็ได้ การค้นด้วย `lineUserId` อย่างเดียวจึงเปิดทางให้แตะลูกค้าบริษัทอื่น
5. **ตอบด้วย channel ของห้อง** ไม่มี "OA ของระบบ"
6. **บันทึกลง Postgres ก่อนตอบ 200** Redis หายทั้งก้อน ข้อความต้องไม่หาย
7. **ทุกคำถามของลูกค้าต้องจบด้วยหนึ่งใน 3 แบบ:** บอทตอบ, ส่งต่อเจ้าหน้าที่ หรือถูกข้ามโดยมีเหตุผลบันทึกไว้ ห้ามเงียบ
8. **เงินตัดจาก wallet ของบริษัทเจ้าของข้อความ** และเงินใช้ `Decimal` เท่านั้น
9. **ของที่ทุกบริษัทใช้ร่วมกัน แก้ได้เฉพาะ platform** เช่น ราคา AI, รุ่น AI, การยืนยันเติมเงิน, สวิตช์หยุดทั้งระบบ
10. **ห้ามสร้างบริษัทที่สองใน production ก่อนผ่านชุดทดสอบในหัวข้อ 18** ระหว่างเฟส 1–5 คอลัมน์ `companyId` มีค่า default เป็นบริษัทเดิม ถ้ามีบริษัทที่สองเร็วเกินไป ข้อมูลจะเข้าผิดบริษัทโดยไม่มี error

---

## 4. บัญชี สมาชิกภาพ และสิทธิ์

### โครงสร้าง

```mermaid
erDiagram
  adminMember ||--o{ companyMemberships : "เข้าร่วม"
  company ||--o{ companyMemberships : "มีสมาชิก"
  company ||--o{ companyInvitations : "ส่งคำเชิญ"
  company ||--o{ lineChannels : "เชื่อม OA"
  company ||--o{ facebookChannels : "เชื่อมเพจ"
  company ||--|| creditWallets : "มีกระเป๋าเงิน"
  adminMember {
    uuid id
    string username
    string platformRole "dev หรือว่าง"
    string accountStatus
    int tokenVersion
  }
  companyMemberships {
    uuid companyId
    uuid adminMemberId
    string role "owner admin agent viewer"
    text[] grants
    text[] revokes
    boolean aiEnabled
    string status
  }
```

- **บัญชี** (`adminMember`) เป็นของตัวบุคคล เก็บ username, รหัสผ่าน, อีเมล เจ้าของบัญชีแก้ได้คนเดียว
- **สมาชิกภาพ** (`companyMemberships`) เป็นของบริษัท เก็บ role, สิทธิ์เสริม, การเปิดใช้ AI และสถานะ owner แก้ได้
- `role`, `aiEnabled`, `companyId` บนบัญชีเดิมเลิกใช้หลังเฟส 3 และลบคอลัมน์ในเฟส 7
- `dev` ไม่ใช่ role ของบริษัทอีกต่อไป ย้ายเป็น `platformRole` บนบัญชี

### สิทธิ์ของแต่ละ role

| สิทธิ์ | owner | admin | agent | viewer |
|---|:-:|:-:|:-:|:-:|
| `inbox.read` ดูห้องแชท | ✓ | ✓ | ✓ | ✓ |
| `inbox.reply` ตอบ, หยุดบอทรายห้อง, เปลี่ยนสถานะห้อง | ✓ | ✓ | ✓ | – |
| `notification.read` แจ้งเตือน | ✓ | ✓ | ✓ | ✓ |
| `customer.read` รายชื่อลูกค้า | ✓ | ✓ | ✓ | – |
| `customer.pii` เห็นเบอร์และเลขบัญชีเต็ม | ✓ | ✓ | – | – |
| `customer.ban` | ✓ | ✓ | – | – |
| `kb.read` คลังความรู้ | ✓ | ✓ | ✓ | ✓ |
| `kb.write` | ✓ | ✓ | – | – |
| `product.read` สินค้า | ✓ | ✓ | ✓ | ✓ |
| `product.write` | ✓ | ✓ | – | – |
| `richmenu.read` | ✓ | ✓ | ✓ | ✓ |
| `richmenu.write` | ✓ | ✓ | – | – |
| `richmenu.publish` ขึ้น LINE จริง | ✓ | ✓ | – | – |
| `ai.read`, `ai.write` ตั้งค่า AI | ✓ | ✓ | – | – |
| `aichat.use`, `preview.use` ผู้ช่วย AI และทดลองคุย | ✓ | ✓ | ✓ | – |
| `log.unanswered` คำถามที่ตอบไม่ได้ | ✓ | ✓ | ✓ | – |
| `log.read` decision log เต็ม | ✓ | ✓ | – | – |
| `analytics.read` | ✓ | ✓ | – | ✓ |
| `bot.pause` หยุดบอททั้งบริษัท | ✓ | ✓ | – | – |
| `import.manage` นำเข้าแชทเก่า | ✓ | ✓ | – | – |
| `channel.read` | ✓ | ✓ | – | – |
| `channel.write` เชื่อมหรือถอด OA และเพจ | ✓ | – | – | – |
| `bill.read` | ✓ | ✓ | – | – |
| `bill.topup` | ✓ | – | – | – |
| `member.read` | ✓ | ✓ | – | – |
| `member.write` เชิญ, เปลี่ยน role, นำออก | ✓ | – | – | – |
| `company.write` ข้อมูลบริษัท | ✓ | – | – | – |

ถ้าต้องการให้คนหนึ่งต่างจาก role ให้ใช้ `grants` (เพิ่ม) และ `revokes` (ตัดออก) บนสมาชิกภาพ สิทธิ์จริงคือ `role + grants − revokes` โดยสิทธิ์ของ platform ใส่ใน `grants` ไม่ได้ และ owner ให้สิทธิ์ที่ตัวเองไม่มีไม่ได้

**ผลต่อคนที่ใช้อยู่วันนี้:** `admin` เดิมเชื่อมช่องทางและขอเติมเงินได้ แต่ตารางใหม่ตัดสองสิทธิ์นี้ออก ตอนย้ายให้ใส่ `grants = {channel.write, bill.topup}` กับ admin เดิมทุกคน เพื่อไม่ให้งานสะดุดในวันแรก แล้วค่อยให้ owner ถอดออก (M1 ใส่ให้แล้ว)

บัญชี `dev` เดิมจะเป็นทีม platform และไม่ได้เป็นสมาชิกของบริษัทใดโดยอัตโนมัติ ถ้า dev คนไหนต้องทำงานประจำในบริษัท ให้ owner เชิญเข้าไปตาม role ที่ใช้จริง

### เลือกบริษัทและตรวจสิทธิ์

1. Login ได้ token ที่มีแค่ id ของบัญชีและ `tokenVersion` ไม่มีบริษัทหรือ role ในนั้น
2. `GET /api/admin/me/companies` คืนบริษัทที่เข้าได้พร้อม role
3. ทุกคำขอของบริษัทส่ง header `X-Company-Id`
4. Guard กลางทำตามลำดับ: token ถูกต้องและ `tokenVersion` ตรง → บัญชีไม่ถูกระงับ → มีสมาชิกภาพ `ACTIVE` → บริษัทไม่ถูกระงับ → มีสิทธิ์ที่ endpoint ต้องการ → ตั้งบริษัทให้ทั้งคำขอ
5. ขั้นที่ 4 อ่านจากฐานข้อมูลทุกครั้งเหมือนวันนี้ การถอดสิทธิ์จึงมีผลทันที

| กรณี | คำตอบ |
|---|---|
| ไม่ส่ง header และเป็นสมาชิกบริษัทเดียว | ใช้บริษัทนั้น (ให้ dashboard รุ่นเก่ายังทำงานได้) |
| ไม่ส่ง header และเป็นสมาชิกหลายบริษัท | 400 `COMPANY_REQUIRED` |
| ไม่ใช่สมาชิก หรือไม่มีบริษัทนั้น | 403 เหมือนกันทั้งสองกรณี ไม่บอกว่าบริษัทมีจริงหรือไม่ |
| ข้อมูลเป็นของบริษัทอื่น | 404 |

`X-Company-Id` ต้องเพิ่มใน `allowedHeaders` ของ [cors-policy.ts](../src/infra/http/cors-policy.ts) ไม่เช่นนั้นเบราว์เซอร์จะบล็อกทุกคำขอ

### บังคับให้ทุก endpoint ประกาศประเภท

ใช้ guard กลางแบบ **ปฏิเสธไว้ก่อน** แต่ละ endpoint ต้องประกาศหนึ่งใน 5 แบบ ถ้าลืมจะเรียกไม่ได้ และชุดทดสอบจะไม่ผ่าน

```ts
@CompanyAccess('kb.write')      // ต้องเลือกบริษัทและมีสิทธิ์
@PlatformAccess('platform.ai')  // ทีม platform เท่านั้น
@SelfAccess()                   // บัญชีของตัวเอง ไม่ต้องเลือกบริษัท
@AppAccess()                    // ลูกค้าปลายทางผ่าน X-App-Key และ session
@PublicRoute('เหตุผล')           // webhook, login, health
```

### คำเชิญและการออกจากบริษัท

- คำเชิญเป็นลิงก์ใช้ครั้งเดียว หมดอายุใน 7 วัน เก็บเฉพาะ hash ของ token
- ระบบวันนี้ยังส่งอีเมลไม่ได้ (ไม่มี library ใน `package.json`) ช่วงนำร่องให้ owner คัดลอกลิงก์ส่งเอง การรับคำเชิญต้องมี token จากลิงก์ ห้ามรับจากการที่อีเมลตรงกันอย่างเดียว เพราะบัญชียังไม่ได้ยืนยันอีเมล (S-12)
- นำออก = เปลี่ยนสถานะเป็น `REMOVED` ไม่ลบแถว เพราะประวัติว่าใครตอบแชทต้องอยู่ต่อ
- ห้ามลดสิทธิ์หรือนำ owner คนสุดท้ายออก ตรวจโดย lock แถวบริษัทใน transaction เดียวกัน เพื่อกัน owner สองคนถอดกันพร้อมกัน
- เมื่อถูกนำออก ให้ตัด socket ที่เปิดอยู่ของบริษัทนั้นทันที

### ทีม platform เข้าดูข้อมูลบริษัท

| สิทธิ์ platform | ทำอะไรได้ |
|---|---|
| `platform.company` | สร้างบริษัท, ระงับ, กำหนดแพ็กเกจ |
| `platform.billing` | ยืนยันเติมเงิน, แก้เครดิต, แก้รายการค้าง |
| `platform.pricing`, `platform.ai` | ราคา AI, รุ่นที่เปิดให้ใช้, `systemPrompt` |
| `platform.ops` | หยุดทั้งระบบ, ดูคิวของทุกบริษัท, สั่งทำใหม่ |
| `platform.support` | เข้าดูบริษัทแทน owner โดยต้องกรอกเหตุผล หมดเวลาใน 60 นาที และบันทึก audit log ที่ owner เห็นได้ |

---

## 5. ฐานข้อมูลทุกตาราง

### 5.1 ตารางใหม่

| ตาราง | เฟส | คอลัมน์หลัก | ใช้ทำอะไร |
|---|---|---|---|
| `companyMemberships` | 1 | `companyId`, `adminMemberId`, `role`, `grants[]`, `revokes[]`, `aiEnabled`, `status` · unique `(companyId, adminMemberId)` | 1 คนอยู่ได้หลายบริษัท |
| `inboundEvents` | 1 | `companyId`, `channelId`, `externalEventId`, `roomKey`, `seq`, `payload`, `status`, `availableAt`, `leaseUntil`, `attempts` · unique `(channelId, externalEventId)` | กล่องรับข้อความ เป็นหลักฐานว่าลูกค้าทักมาแล้ว สถานะเดินจาก `RECEIVED` → `READY` → `PROCESSING` → `DONE` หรือจบที่ `SKIPPED`, `DEAD` |
| `companyDispatch` | 1 | `companyId`, `guaranteedSlots`, `maxSlots`, `lastServedAt`, `paused` | แบ่งคิวให้เท่ากัน |
| `companyInvitations` | 3 | `companyId`, `email`, `role`, `tokenHash` unique, `expiresAt`, `acceptedById`, `revokedAt` | คำเชิญ |
| `auditLogs` | 3 | `companyId` (ว่างได้เมื่อเป็นเรื่องของ platform), `actorId`, `actorType`, `action`, `targetId`, `before`, `after`, `reason`, `ip`, `createdAt` | ใครแก้อะไร ห้ามเก็บ secret |
| `appClients` | 4 | `companyId`, `appKey` unique, `allowedOrigins[]`, `status`, `aiPaused` | แยก App/widget ของแต่ละบริษัท |
| `companySettings` | 5 | `companyId` PK, `settings` jsonb (ตรวจด้วย zod), `version`, `updatedById` | ค่าที่วันนี้อยู่ใน env (หัวข้อ 11) |
| `plans`, `companySubscriptions` | 7 | แพ็กเกจและรอบบิล | หัวข้อ 13 |

### 5.2 คอลัมน์ที่เพิ่มในตารางเดิม

- `company`: `status` (`ACTIVE`, `SUSPENDED`, `CLOSED`), `timezone`, `deletedAt`
- `adminMember`: `platformRole`, `accountStatus`, `tokenVersion`, `emailVerifiedAt`
- `lineChannels`, `facebookChannels`: `connectionStatus`, `disconnectedAt` (M1) และ `aiPaused` (เฟส 4)
- `lineConversation`, `channelConversations`: `botMuteMode`, `botMutedUntil` (เฟส 4) เพื่อให้การหยุดบอทไม่หายไปกับ Redis

### 5.3 ตารางเดิมทั้งหมด

ฐานข้อมูลจริงมี 58 ตาราง คือ 56 model ใน Prisma กับอีก 2 ตารางเก่าที่ไม่มี model แล้ว คำว่า "FK คู่" หมายถึง foreign key ที่อ้าง `(id, companyId)` พร้อมกัน ถ้าลูกกับแม่อยู่คนละบริษัท ฐานข้อมูลจะปฏิเสธ

**บัญชี บริษัท และผู้ช่วย AI**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `company` | แถวเดียว หยิบด้วย `findFirst()` | หลายแถว · เลิกสร้าง "My Company" อัตโนมัติ |
| `adminMember` | `companyId` ว่างได้, `role` อยู่บนบัญชี | เป็นบัญชีล้วน · username, email, phone ไม่ซ้ำทั้งระบบเหมือนเดิม |
| `adminBootstrap` | กันสร้าง owner คนแรกซ้ำ | เลิกใช้หลังย้ายเป็นสคริปต์ platform |
| `adminNotifications` | ไม่มีบริษัท | + `companyId` · index `(companyId, isRead, createdAt)` |
| `adminChatRooms` | ผูกแค่แอดมิน | + `companyId` · unique `(id, companyId)` |
| `adminChatMessages` | ผูกห้อง | + `companyId` · FK คู่ไปห้อง |
| `adminChatRequests` | `clientRequestId` ไม่ซ้ำทั้งระบบ | + `companyId` · unique `(companyId, clientRequestId)` · FK คู่ไปห้อง |
| `adminAiProviderSettings` | มีในฐานข้อมูล ไม่มีใน Prisma | ตรวจว่าไม่มีข้อมูลที่ต้องใช้ แล้วลบในเฟส 7 |

**คลังความรู้และ AI**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `aiSettings` | `tenantId` จาก env | + `companyId` · index `(companyId, active, updatedAt)` |
| `aiProviderSettings` | `scope` ไม่ซ้ำทั้งระบบ | เป็นค่าตั้งต้นของ platform คงเดิม · บริษัทเลือกรุ่นผ่าน `companySettings` ได้เฉพาะรุ่นที่เปิดให้ |
| `answerPattern`, `microKnowledge` | `tenantId` จาก env ไม่มี FK | + `companyId` · unique `(id, companyId)` · index `(companyId, active)` |
| `answerPatternVector`, `microKnowledgeVector` | ไม่มีบริษัท, ค้นได้ทั้งระบบ | + `companyId` · FK คู่ไปแถวหลัก · index `companyId` ใช้คู่กับ HNSW (หัวข้อ 12) |
| `sysCategories` | ชื่อไม่ซ้ำทั้งระบบ | + `companyId` · unique `(companyId, name)` |
| `decisionLogs` | มี `companyId` แล้ว | โครงเดิม · แก้โค้ดให้ส่งบริษัทจริง |

**LINE**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `lineChannels` | 1 บริษัท 1 แถว เปลี่ยน OA = เขียนทับ | OA ที่ `ACTIVE` มีได้ 1 ตัวต่อบริษัท และ 1 OA ใช้ได้บริษัทเดียว · เปลี่ยน OA = แถวใหม่ |
| `lineMember` | `lineUserId` ไม่ซ้ำทั้งระบบ | + `companyId`, `lineChannelId` · unique `(lineChannelId, lineUserId)` · FK คู่ไป channel และ customer |
| `lineConversation` | ไม่มีบริษัท | + `companyId` · FK คู่ไป member · index `(companyId, lastMessageAt)` |
| `lineChatHistory` | `lineMessageId`, `importKey` ไม่ซ้ำทั้งระบบ | + `companyId` · unique `(companyId, lineMessageId)`, `(companyId, importKey)` · FK คู่ |
| `lineDelivery` | `key` ไม่ซ้ำทั้งระบบ ไม่รู้ว่าส่งจาก OA ไหน | + `companyId`, `lineChannelId` · unique `(companyId, key)` |
| `processedLineWebhookEvent` | เก็บสถานะงานฝั่ง LINE | + `companyId` · ถูกแทนด้วย `inboundEvents` ในเฟส 4 แล้วลบในเฟส 7 |
| `lineFollowerSnapshots` | วันละ 1 แถวทั้งระบบ | + `companyId`, `lineChannelId` · unique `(lineChannelId, date)` |
| `lineChatImportBatch`, `lineChatImportThread` | ไม่มีบริษัท | + `companyId` · FK คู่ |
| `richMenuTemplate`, `richMenuReply` | `tenantId` ว่างเสมอ | + `companyId` · unique `(companyId, lineRichMenuId)`, `(companyId, key)` |
| `chatTurnMessages` | ห้อง = `line:<lineUserId>` | + `companyId` · ห้อง = `line:<lineChannelId>:<lineUserId>` ค่าเดียวกับ `roomKey` ของ `inboundEvents` เพื่อไม่ให้ lock ชนกันข้ามบริษัท |

**ช่องทาง App และ Facebook**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `facebookChannels` | 1 บริษัท 1 แถว | เหมือน `lineChannels` |
| `channelContacts` | มี `companyId` | + unique `(id, companyId)` · เพิ่ม `channelId` เพื่อรู้ว่าทักเพจหรือ widget ไหน (วันนี้อยู่ใน `metadata.accountId`) |
| `channelConversations`, `channelMessages`, `appGuestSessions` | มี `companyId` แต่ FK ไม่รวมบริษัท | เปลี่ยนเป็น FK คู่ |
| `channelIdentities`, `accountLinkChallenges` | มีครบ | คงเดิม · `connectionKey` ใส่ id ของ channel แทนค่าคงที่ |
| `customers` | มี `companyId` + `tenantId` | FK คู่ไป `member` · เลิกใช้ `tenantId` |
| `commerceTurns` | มี `companyId`, FK ไม่รวมบริษัท | FK คู่ไปห้องและสมาชิก · เลิกใช้ `tenantId` · preview key ใส่บริษัท |
| `commerceLlmCalls` | ผูกกับ turn | คงเดิม |

**สินค้า** ทั้งหมดมี `companyId` และ FK คู่แล้ว

| ตาราง | ต้องเปลี่ยน |
|---|---|
| `products`, `productVariants`, `productSlots`, `inventoryBalances`, `inventoryMovements`, `productVectors` | คงเดิม |
| `productIndexJobs` | โครงเดิม · index `(companyId, state, retryAt)` เพื่อหยิบงานทีละบริษัท |
| `productCatalogCommands` | เลิกใช้ `tenantId` |

**เงิน**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `creditWallets` | 1 บริษัท 1 กระเป๋า | คงเดิม · สร้างพร้อมบริษัทใน transaction เดียวกัน |
| `creditBudgets`, `creditLedger` | ผูกผ่าน wallet | คงเดิม · ทุก query ต้องกรองด้วย wallet ของบริษัท |
| `creditReservation` | มี `companyId` แต่ไม่มี FK | FK คู่ไป wallet |
| `creditTopups` | มี `companyId` | + `clientRequestId` · unique `(companyId, clientRequestId)` |
| `aiUsageEvents` | มี `companyId` | คงเดิม · ยอดต่อแอดมินต้องกรองบริษัทด้วย |
| `aiModelPricing`, `creditExchangeRates`, `packagePrice` | ของกลาง | คงเป็นของ platform |
| `legacyCreditWallets` | มีในฐานข้อมูล ไม่มีใน Prisma | ตรวจแล้วลบในเฟส 7 |

**สมาชิกเว็บเดิม**

| ตาราง | วันนี้ | ต้องเปลี่ยน |
|---|---|---|
| `member` | username, เบอร์, เลขบัญชี ไม่ซ้ำทั้งระบบ | + `companyId` · unique 3 ตัวรวมบริษัท คนเดียวสมัครได้หลายบริษัท และคนนอกใช้ error "ซ้ำ" เดาไม่ได้ว่าใครเป็นลูกค้าบริษัทอื่น |
| `payment` | FK ด้วย `username` | + `companyId` · FK `(companyId, username)` |

### 5.4 วิธีเปลี่ยนฐานข้อมูลโดยระบบไม่หยุด

แบ่งเป็น 3 migration ใน 3 release คนละรอบ SQL เต็มอยู่ในภาคผนวก ก

| Release | Migration | โค้ดเก่ายังทำงานได้ไหม | ถอยกลับอย่างไร |
|---|---|---|---|
| R1 | **M1** เพิ่มตารางและคอลัมน์ โดยตั้ง default เป็นบริษัทที่มีอยู่ | ได้ แถวใหม่จากโค้ดเก่าได้บริษัทถูกต้องเอง | ใช้ image เก่าได้ทันที |
| R2 | **M2** เพิ่ม unique, index และ FK คู่ พร้อมโค้ดใหม่ที่ส่ง `companyId` เอง | ได้ unique เก่ายังอยู่ครบ | ใช้ image เก่าได้ทันที |
| R3 | **M3** ถอด unique เก่าและถอดค่า default | **ไม่ได้** ต้องมั่นใจว่า R2 นิ่งแล้ว | ต้องสร้าง unique เก่ากลับ ซึ่งทำได้ตราบใดที่ยังมีบริษัทเดียว |

ทำไมใช้ค่า default แทนการ `UPDATE` ทั้งตาราง: Postgres เพิ่มคอลัมน์ที่มีค่า default คงที่ได้โดยไม่เขียนตารางใหม่ ตารางใหญ่อย่าง `lineChatHistory` จึงไม่ถูกล็อกนาน และไม่มีช่วงที่โค้ดเก่าเขียนแถวไม่มีบริษัทแทรกเข้ามา ผมทดสอบแล้วทั้ง insert จากโค้ดเก่าหลัง M1 และ M2 และยืนยันว่าหลัง M3 การลืมส่ง `companyId` ทำให้ error ทันที

**ต้องตรวจใน production ก่อน R1 (อ่านอย่างเดียว)**

```sql
SELECT count(*) FROM "company";                                   -- ต้องเท่ากับ 1
SELECT "companyId", "botUserId", "verifiedAt" FROM "lineChannels"; -- ต้องมีแถวถ้าใช้ LINE (ถ้ายังใช้ token ใน env ให้เชื่อมผ่าน dashboard ก่อน)
SELECT "tenantId", "active", count(*) FROM "answerPattern"  GROUP BY 1, 2;
SELECT "tenantId", "active", count(*) FROM "microKnowledge" GROUP BY 1, 2;
SELECT "tenantId", "active", count(*) FROM "aiSettings"     GROUP BY 1, 2;
SELECT count(*) FROM "lineMember" m LEFT JOIN "member" b ON b."uuid" = m."memberId" WHERE m."memberId" IS NOT NULL AND b."uuid" IS NULL;
SELECT "username", "role", "companyId" FROM "adminMember";        -- ยืนยันว่าใครเป็น owner, admin, dev
SELECT relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 15;
SELECT extversion FROM pg_extension WHERE extname = 'vector';     -- ต้อง 0.8.0 ขึ้นไป (หัวข้อ 12)
```

**ระวังคลังความรู้ที่ `tenantId` ไม่ตรงกับ env (S-20)** แถวพวกนี้บอทไม่ใช้อยู่วันนี้ แต่พอเปลี่ยนมากรองด้วย `companyId` จะโผล่มาตอบลูกค้าทันที ก่อน R2 ให้ตั้ง `active = false` กับแถวที่ `tenantId` ไม่ตรงค่า `KNOWLEDGE_TENANT_ID` และ `AI_SETTING_TENANT_ID` ปัจจุบัน แล้วให้คนตรวจว่าจะเปิดแถวไหน

**ข้อควรระวังอื่น**

- Prisma เขียน partial unique (`... WHERE status = 'ACTIVE'`) และ `lock_timeout` ให้ไม่ได้ทั้งหมด ต้องเขียน SQL เอง และเพิ่มเทสต์ที่อ่าน `pg_indexes` ว่า index ครบ เพราะ branch `saas` พลาดเรื่องนี้มาแล้ว
- ถ้า `lineChatHistory` ใหญ่ การสร้าง unique index จะบล็อกการเขียนชั่วคราว ให้ดูขนาดจาก query ข้างบนก่อน ถ้านานเกินรับได้ให้สร้างด้วย `CREATE INDEX CONCURRENTLY` นอก transaction
- M1 มีเงื่อนไขหยุดเองถ้าจำนวนบริษัทไม่เท่ากับ 1 หรือมีสมาชิก LINE แต่ยังไม่มี channel

### 5.5 กันพลาดในโค้ด

ฐานข้อมูลกันการเขียนข้ามบริษัทได้ แต่กันการ **อ่าน** ข้ามบริษัทไม่ได้ จึงต้องมีอีก 3 ชั้น

1. **`TenantContext`** (AsyncLocalStorage) เก็บบริษัทของงานปัจจุบัน ตั้งโดย guard, ตัวจ่ายงานแชท และ timer เท่านั้น เรียก `requireCompanyId()` แล้วไม่มีค่า = throw
2. **Prisma extension ที่ตรวจ ไม่ใช่เติมให้:** query กับตารางของบริษัทที่ไม่มี `companyId` ใน `where` หรือ `data` หรือมีแต่ไม่ตรงกับ `TenantContext` จะ throw เลือกวิธีตรวจเพราะการเติมอัตโนมัติไม่ครอบ nested write และ `include` แล้วจะเชื่อใจผิดๆ
3. **SQL ดิบ:** มี 23 ไฟล์ที่ใช้ `$queryRaw` หรือ `$executeRaw` ซึ่ง extension มองไม่เห็น ทุกฟังก์ชันต้องรับ `companyId` เป็นพารามิเตอร์บังคับ และเพิ่มเทสต์ที่ค้นหาไฟล์ใหม่ที่ไม่อยู่ในรายการที่ตรวจแล้ว

ชั้นที่ 4 คือ Row Level Security ของ Postgres สำหรับตารางข้อมูลลูกค้าและเงิน ทำในเฟส 7 ผมทดสอบแล้วว่าใช้ได้: ถ้าไม่ตั้งบริษัท จะเห็น 0 แถว และเขียนข้ามบริษัทไม่ได้ เงื่อนไขคือแอปต้องต่อด้วย user ที่ไม่ใช่เจ้าของตารางและไม่ใช่ superuser และทุก query ต้องอยู่ใน transaction ที่ตั้ง `app.company_id` ซึ่งมีต้นทุน จึงควรวัดผลก่อนเปิดทุกตาราง

---

## 6. Endpoint ทุกเส้น

ตารางนี้สร้างจากรายการที่ดึงจากโค้ดด้วยสคริปต์ จับคู่ครบ 227 จาก 227 เส้น คอลัมน์ "ใครเรียกได้วันนี้" คือ guard ที่อยู่ในโค้ดจริง คำว่า "ทุก role" หมายถึง dev, owner และ admin

ข้อที่ใช้กับทุกเส้นที่เป็นประเภทบริษัท จึงไม่เขียนซ้ำในตาราง:

- ต้องมี `X-Company-Id` และผ่าน guard กลางในหัวข้อ 4
- id ที่ส่งมาใน path, query หรือ body ต้องค้นคู่กับ `companyId` ถ้าไม่เจอตอบ 404
- cursor ของรายการต้องใช้ได้เฉพาะในบริษัทที่ออก cursor นั้น

### บัญชี, login และทีม

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `POST /api/admin/auth/login` | สาธารณะ | สาธารณะ | เพิ่มจำกัดจำนวนครั้งต่อ IP และต่อ username, ปฏิเสธบัญชีที่ถูกระงับ, ตอบกลับรายชื่อบริษัทที่เข้าได้ |
| `POST /api/admin/auth/owner`<br>`POST /api/admin/auth/audit-owner` | สาธารณะ | สาธารณะ → **ถอดออก** | ใช้สร้าง owner คนแรกของระบบบริษัทเดียว ย้ายไปเป็นสคริปต์ของ platform แล้วลบ endpoint ทิ้ง |
| `POST /api/admin/auth/add`<br>`POST /api/admin` | dev / owner | บริษัท · `member.write` | เปลี่ยนจาก "สร้างบัญชี" เป็น "ส่งคำเชิญ" (`POST /api/admin/invitations`) เลือก role `dev` ไม่ได้ |
| `GET /api/admin/all` | ทุก role | บริษัท · `member.read` | อ่านจาก `companyMemberships` ของบริษัทที่เลือก ห้ามคืนบัญชีของบริษัทอื่น |
| `PATCH /api/admin/:id` | dev / owner | บริษัท · `member.write` | แก้ได้แค่ role, สิทธิ์เสริม, สถานะ และ `aiEnabled` **ของสมาชิกภาพ** ห้ามแก้ username, email, password ของคนอื่น |
| `DELETE /api/admin/:id` | dev / owner | บริษัท · `member.write` | เปลี่ยนเป็น "นำออกจากบริษัท" ห้ามลบบัญชี และห้ามนำ owner คนสุดท้ายออก |
| `PATCH /api/admin/profile/password`<br>`POST /api/admin/profile/image` | ทุก role | ตัวเอง | เปลี่ยนรหัสแล้วเพิ่ม `tokenVersion` เพื่อให้ token เก่าใช้ไม่ได้ |

### ห้องแชทและลูกค้า

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/inbox/conversations`<br>`GET /api/admin/inbox/conversations/counts`<br>`GET /api/admin/inbox/conversations/:conversationId` | ทุก role | บริษัท · `inbox.read` | ฝั่ง LINE ยังไม่กรองบริษัท ต้องใส่ `companyId` ทั้งสองฝั่งของ UNION และใน cursor |
| `GET /api/line/conversations`<br>`GET /api/line/conversations/:conversationId/stats`<br>`GET /api/line/conversations/:conversationId/messages`<br>`GET /api/line/deliveries`<br>`GET /api/conversations`<br>`GET /api/conversations/:conversationId/stats`<br>`GET /api/conversations/:conversationId/messages` | ทุก role | บริษัท · `inbox.read` | วันนี้ไม่กรองบริษัทเลย ทุก query ใส่ `companyId` และตอบ 404 เมื่อห้องเป็นของบริษัทอื่น |
| `POST /api/line/conversations/:conversationId/read`<br>`POST /api/line/conversations/:conversationId/resume-bot`<br>`POST /api/line/conversations/:conversationId/pause-bot`<br>`POST /api/line/conversations/:conversationId/admin-hold`<br>`PATCH /api/line/conversations/:conversationId/status`<br>`POST /api/line/conversations/:conversationId/images`<br>`POST /api/line/conversations/:conversationId/messages`<br>`POST /api/conversations/:conversationId/read`<br>`POST /api/conversations/:conversationId/images`<br>`POST /api/conversations/:conversationId/messages` | ทุก role | บริษัท · `inbox.reply` | ส่งด้วย token ของ `lineChannelId` ที่ห้องนั้นผูกอยู่ ไม่ใช่ `forDeployment()` · key ของ delivery และการหยุดบอทใส่ `companyId` |
| `GET /api/line/webhooks/failed` | dev / owner | บริษัท · `channel.read` | กรองบริษัท และย้ายไปอ่านจาก `inboundEvents` สถานะ `DEAD` |
| `GET /api/admin/app-conversations`<br>`GET /api/admin/app-conversations/:conversationId/messages` | ทุก role | บริษัท · `inbox.read` | กรองอยู่แล้วผ่าน `forAdmin` เปลี่ยนมาใช้บริษัทที่เลือกในคำขอแทน `AdminMember.companyId` |
| `POST /api/admin/app-conversations/:conversationId/read`<br>`POST /api/admin/app-conversations/:conversationId/messages`<br>`POST /api/admin/app-conversations/:conversationId/images`<br>`POST /api/admin/app-conversations/:conversationId/pause-bot`<br>`POST /api/admin/app-conversations/:conversationId/admin-hold`<br>`POST /api/admin/app-conversations/:conversationId/resume-bot`<br>`PATCH /api/admin/app-conversations/:conversationId/status` | ทุก role | บริษัท · `inbox.reply` | เหมือนแถวบน และ `ChannelOutboundService` / `ChannelStoreAdapter` ที่ค้นด้วย id อย่างเดียวต้องใส่ `companyId` |
| `POST /api/users/getall`<br>`GET /api/users/line`<br>`GET /api/users` | ทุก role | บริษัท · `customer.read` | วันนี้คืนข้อมูลลูกค้าทั้งระบบรวมเลขบัญชีธนาคาร ต้องกรองบริษัท และปิดบังเลขบัญชีถ้าไม่มีสิทธิ์ `customer.pii` |
| `GET /api/users/counts` | ทุก role | บริษัท · `customer.read` | กรองบริษัท |
| `POST /api/abuse/bans` | ทุก role | บริษัท · `customer.ban` | รับ id ของห้องหรือลูกค้าในบริษัทแทน userId อิสระ และเก็บ ban ใต้ key ของบริษัท |

### คลังความรู้ และคำถามที่ตอบไม่ได้

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/knowledge-patterns`<br>`GET /api/admin/knowledge-patterns/count`<br>`GET /api/admin/knowledge-micro`<br>`GET /api/admin/knowledge-micro/count` | ทุก role | บริษัท · `kb.read` | เปลี่ยนขอบเขตจาก env `KNOWLEDGE_TENANT_ID` เป็นบริษัทที่เลือก |
| `POST /api/admin/knowledge-patterns`<br>`POST /api/admin/knowledge-micro`<br>`PATCH /api/admin/knowledge-patterns/:id`<br>`PATCH /api/admin/knowledge-micro/:id`<br>`DELETE /api/admin/knowledge-patterns/:id`<br>`DELETE /api/admin/knowledge-micro/:id`<br>`POST /api/admin/knowledge-patterns/reindex`<br>`POST /api/admin/knowledge-micro/reindex` | dev / owner | บริษัท · `kb.write` | ใส่ `companyId` ทั้งแถวหลักและตาราง vector · `cache.changed(companyId)` · reindex เฉพาะของบริษัทตัวเอง |
| `POST /api/admin/knowledge-patterns/bulk`<br>`POST /api/admin/knowledge-micro/bulk` | dev | **Platform** · `platform.support` | dev ต้องเลือกบริษัทก่อน และลง audit log |
| `POST /api/dev/knowledge/answer-patterns`<br>`PATCH /api/dev/knowledge/answer-patterns/:id`<br>`POST /api/dev/knowledge/micro`<br>`PATCH /api/dev/knowledge/micro/:id` | dev | **Platform** · `platform.support` | เหมือน bulk |
| `GET /api/admin/knowledge/categories` | ทุก role | บริษัท · `kb.read` | `sysCategories` เป็นของบริษัท |
| `POST /api/admin/knowledge/categories`<br>`DELETE /api/admin/knowledge/categories/:id` | ทุก role | บริษัท · `kb.write` | ตอนลบต้องนับการใช้งานใน `microKnowledge` ด้วย วันนี้นับแค่ `answerPattern` |
| `GET /api/admin/decision-logs/unanswered` | ทุก role | บริษัท · `log.unanswered` | ใช้บริษัทที่เลือก ไม่ใช่ `getCompanyId()` |
| `POST /api/admin/decision-logs/unanswered/:id/answer-patterns`<br>`POST /api/admin/decision-logs/unanswered/:id/micro-knowledge`<br>`PATCH /api/admin/decision-logs/unanswered/:id/answer-patterns/:knowledgeId`<br>`PATCH /api/admin/decision-logs/unanswered/:id/micro-knowledge/:knowledgeId`<br>`PATCH /api/admin/decision-logs/unanswered/:id/review`<br>`DELETE /api/admin/decision-logs/unanswered/:id` | ทุก role | บริษัท · `kb.write` | ตรวจว่า log และ `knowledgeId` อยู่บริษัทเดียวกัน |

### Decision log และรายงาน

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/decision-logs`<br>`GET /api/admin/decision-logs/summary`<br>`GET /api/admin/decision-logs/:id` | dev / owner | บริษัท · `log.read` | ใช้บริษัทที่เลือก |
| `GET /api/admin/decision-logs/report` | dev | **Platform** · `platform.support` | เลือกบริษัทหรือดูรวมทุกบริษัทได้ ลง audit log |
| `GET /api/admin/analytics/chat`<br>`GET /api/admin/analytics/credit-usage`<br>`GET /api/admin/analytics/followers`<br>`GET /api/admin/analytics/revenue` | ทุก role | บริษัท · `analytics.read` | SQL ของ chat, followers, revenue ยังไม่มีเงื่อนไขบริษัท · ใช้ `company.timezone` แบ่งวัน |
| `GET /api/admin/usage`<br>`GET /api/admin/usage/line/push-message`<br>`GET /api/admin/usage/account`<br>`GET /api/admin/usage/replies` | ทุก role | บริษัท · `analytics.read` | โควตา LINE ต้องถามด้วย token ของบริษัทนั้น |

### AI: ตั้งค่า, แชทผู้ช่วย, ทดลองคุย

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/ai-settings` | ทุก role | บริษัท · `ai.read` | กรองบริษัท |
| `POST /api/admin/ai-settings`<br>`PATCH /api/admin/ai-settings/:id`<br>`DELETE /api/admin/ai-settings/:id` | ทุก role | บริษัท · `ai.write` | วันนี้ admin ธรรมดาสร้างและลบได้ · `systemPrompt` แก้ได้เฉพาะ platform · ถอด `tenantId` ออกจาก DTO · มี setting ที่ใช้งานได้ครั้งละ 1 ต่อบริษัท |
| `GET /api/admin/ai-chat/rooms`<br>`POST /api/admin/ai-chat/rooms`<br>`PATCH /api/admin/ai-chat/rooms/:roomId`<br>`DELETE /api/admin/ai-chat/rooms/:roomId`<br>`GET /api/admin/ai-chat/rooms/:roomId/messages`<br>`POST /api/admin/ai-chat/messages`<br>`GET /api/admin/ai-chat/usage/me` | ทุก role | บริษัท + ของตัวเอง · `aichat.use` | กรองทั้ง `companyId` และ `adminMemberId` เพราะคนเดียวมีห้องในหลายบริษัท · unique ของ `clientRequestId` ใส่บริษัท |
| `GET /api/admin/ai-chat/owner/rooms`<br>`GET /api/admin/ai-chat/owner/rooms/:roomId/messages`<br>`GET /api/admin/ai-chat/usage` | dev / owner | บริษัท · `member.read` | วันนี้เห็นห้องและยอดใช้ของทุกคนในระบบ (S-41) |
| `PATCH /api/admin/ai-chat/usage/:adminMemberId/budget` | dev / owner | บริษัท · `member.write` | งบผูกกับสมาชิกภาพ และตรวจว่าเป็นสมาชิกของบริษัทนี้ |
| `POST /api/admin/ai-chat/clear-all` | dev / owner | บริษัท · `company.write` | วันนี้ล้าง limit ของผู้ใช้ทุกบริษัท (S-43) ให้ล้างเฉพาะ key ของบริษัท |
| `POST /api/admin/userview/sessions`<br>`GET /api/admin/userview/sessions/:sessionId`<br>`POST /api/admin/userview/sessions/:sessionId/messages`<br>`DELETE /api/admin/userview/sessions/:sessionId` | ทุก role | บริษัท · `preview.use` | ใส่ `companyId` ใน `turnId`, `previewSessionKey` และ Redis key ไม่เช่นนั้นแอดมินที่อยู่ 2 บริษัทอาจได้คำตอบข้ามกัน |
| `GET /api/admin/ai-providers/catalog`<br>`GET /api/admin/ai-providers/catalog/me`<br>`GET /api/admin/ai-providers/settings/me`<br>`GET /api/admin/ai-providers/settings` | ทุก role | บริษัท · `ai.read` | บริษัทเห็นเฉพาะรุ่นที่ platform เปิดให้ ไม่เห็นต้นทุน |
| `POST /api/admin/ai-providers/generate` | ทุก role | บริษัท · `ai.write` | เงินต้องตัดจาก wallet ของบริษัทที่เลือก · จำกัดความยาวและจำนวนครั้ง |
| `PATCH /api/admin/ai-providers/settings/me`<br>`PATCH /api/admin/ai-providers/settings/:scope` | dev / owner | **Platform** · `platform.ai` | วันนี้ owner เปลี่ยนรุ่น AI ของทั้งระบบได้ (S-40) |
| `PATCH /api/admin/ai-providers/admin-members/:adminMemberId/ai-access` | dev / owner | บริษัท · `member.write` | `aiEnabled` ย้ายจากบัญชีไปอยู่ที่สมาชิกภาพ |
| `GET /api/admin/chat-pipeline`<br>`PUT /api/admin/chat-pipeline` | dev / owner | บริษัท · `bot.pause` | แยก 2 สวิตช์: ของบริษัท (เส้นนี้) กับของทั้งระบบ (`/api/platform/pipeline`) วันนี้ owner หยุดบอทของทุกบริษัทได้ (S-38) |
| `GET /api/admin/ai-pricing`<br>`GET /api/admin/ai-pricing/unpriced`<br>`POST /api/admin/ai-pricing`<br>`POST /api/admin/ai-pricing/defaults`<br>`DELETE /api/admin/ai-pricing/:id` | dev / owner | **Platform** · `platform.pricing` | วันนี้ owner แก้ราคาได้ (S-39) ย้ายไป `/api/platform/ai-pricing` |
| `GET /api/admin/embedding/config`<br>`GET /api/admin/embedding/coverage`<br>`GET /api/admin/embedding/usage`<br>`GET /api/admin/health/embedding` | ทุก role | บริษัท · `kb.read` | `coverage()` ต้องบังคับรับ `companyId` วันนี้ไม่ส่งก็ได้ แล้วจะนับทั้งระบบ |
| `POST /api/admin/embedding/backfill`<br>`POST /api/admin/embedding/preview`<br>`POST /api/admin/embedding/search` | dev / owner | บริษัท · `kb.write` | กรองบริษัทและตัดเงิน wallet ของบริษัท (S-42) |

### สินค้า

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/products`<br>`GET /api/admin/products/:id`<br>`GET /api/admin/products/attributes`<br>`GET /api/admin/products/attributes/presets`<br>`GET /api/admin/products/index/status`<br>`GET /api/admin/products/:id/variants/:variantId/slots` | ทุก role | บริษัท · `product.read` | กรองอยู่แล้ว เปลี่ยน `scopes.forAdmin(admin)` ให้อ่านบริษัทจากคำขอ |
| `POST /api/admin/products`<br>`POST /api/admin/products/bulk`<br>`PATCH /api/admin/products/:id`<br>`DELETE /api/admin/products/:id`<br>`POST /api/admin/products/:id/variants`<br>`PATCH /api/admin/products/:id/variants/:variantId`<br>`POST /api/admin/products/:id/variants/:variantId/stock-adjustments`<br>`POST /api/admin/products/index/reindex`<br>`POST /api/admin/products/:id/reindex`<br>`POST /api/admin/products/:id/variants/:variantId/slots/generate`<br>`POST /api/admin/products/:id/variants/:variantId/slots/bulk`<br>`PATCH /api/admin/products/:id/variants/:variantId/slots/:slotId` | ทุก role | บริษัท · `product.write` | เหมือนแถวบน และให้ `ProductIndexService` วนทำทีละบริษัท |
| `POST /api/admin/products/attributes/presets/:type/apply` | ทุก role | บริษัท · `product.write` | ปฏิเสธประเภทธุรกิจที่ไม่มี preset (S-50) |

### Rich menu

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/rich-menus`<br>`GET /api/admin/rich-menus/line`<br>`GET /api/admin/rich-menus/:id`<br>`GET /api/admin/rich-menus/:id/stats`<br>`GET /api/admin/rich-menu-replies`<br>`GET /api/admin/rich-menu-replies/:id` | ทุก role | บริษัท · `richmenu.read` | `tenantOf()` คืน `null` เสมอ ต้องใช้ `companyId` จริง และเรียก LINE ด้วย token ของบริษัท |
| `GET /api/admin/rich-menus/users/:lineUserId` | ทุก role | บริษัท · `richmenu.read` | ตรวจว่า LINE user นี้เป็นลูกค้าของ OA บริษัทนี้ก่อนถาม LINE |
| `POST /api/admin/rich-menus`<br>`PATCH /api/admin/rich-menus/:id`<br>`DELETE /api/admin/rich-menus/:id`<br>`POST /api/admin/rich-menus/:id/image`<br>`PUT /api/admin/rich-menus/:id/layout`<br>`POST /api/admin/rich-menus/:id/cells/:index/image`<br>`DELETE /api/admin/rich-menus/:id/cells/:index/image`<br>`POST /api/admin/rich-menus/:id/validate`<br>`POST /api/admin/rich-menu-replies`<br>`PATCH /api/admin/rich-menu-replies/:id`<br>`DELETE /api/admin/rich-menu-replies/:id` | dev / owner | บริษัท · `richmenu.write` | กรองบริษัท · cache ของ reply แยกต่อบริษัทและแจ้งทุก instance |
| `POST /api/admin/rich-menus/:id/publish`<br>`POST /api/admin/rich-menus/:id/default`<br>`POST /api/admin/rich-menus/:id/link`<br>`POST /api/admin/rich-menus/unlink`<br>`DELETE /api/admin/rich-menus/default`<br>`DELETE /api/admin/rich-menus/line/:richMenuId` | dev / owner | บริษัท · `richmenu.publish` | ใช้ token ของบริษัท · รายชื่อ `lineUserIds` ต้องเป็นลูกค้าของบริษัททุกคน |

### เงินและเครดิต

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/bill/exchange-rate`<br>`GET /api/admin/bill/packages`<br>`POST /api/admin/bill/calculate-credit`<br>`GET /api/admin/bill/history`<br>`GET /api/admin/wallet/mine`<br>`GET /api/credits/wallet` | ทุก role | บริษัท · `bill.read` | อ่าน wallet ของบริษัทที่เลือก ไม่ใช่ `getCompanyId()` |
| `POST /api/admin/bill/top-up` | ทุก role | บริษัท · `bill.topup` | ใส่ `clientRequestId` กันกดซ้ำ · เก็บสลิปแบบ private |
| `POST /api/admin/bill/topup/:id/confirm`<br>`POST /api/admin/bill/topup/:id/reject` | dev | **Platform** · `platform.billing` | ห้ามเปิดให้ owner เด็ดขาด · ไม่ต้องส่ง `X-Company-Id` เพราะรู้บริษัทจากใบเติมเงิน (S-28) |
| `POST /api/dev/credit-create`<br>`PATCH /api/dev/credit-update`<br>`POST /api/dev/package/create` | dev | **Platform** · `platform.billing` | การเพิ่มเครดิตด้วยมือต้องมีเหตุผลและ audit log |
| `GET /api/credits/reservations`<br>`POST /api/credits/reservations/:id/release` | dev / owner | **Platform** · `platform.billing` | วันนี้ owner คืนเครดิตให้ตัวเองได้ (S-49) |
| `POST /api/credits/line-oa` | ทุก role | บริษัท · `bill.read` | คืนค่าเดียวกับ `GET /api/credits/wallet` เก็บไว้ให้ dashboard รุ่นเก่า เมื่อไม่มีใครเรียกแล้วให้ลบ |

### บริษัทและช่องทาง

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `GET /api/admin/company/brand-info` | ทุก role | บริษัท · สมาชิกทุกคน | อ่านบริษัทที่เลือก |
| `POST /api/admin/company/add` | dev / owner | **Platform** · `platform.company` | วันนี้ใช้ `findFirst()` แล้วเขียนทับบริษัทแรก (S-08) แยกเป็น "สร้าง" กับ "แก้" |
| `PATCH /api/admin/company` | dev / owner | บริษัท · `company.write` | แก้เฉพาะบริษัทที่เลือก |
| `GET /api/admin/line/channel`<br>`GET /api/admin/line/channel/webhook`<br>`GET /api/admin/facebook/channel`<br>`GET /api/line/admin/info`<br>`GET /api/line/admin/followers`<br>`GET /api/line/admin/message-usage` | ทุก role | บริษัท · `channel.read` | ห้ามคืน secret หรือ token เต็ม แสดงแค่ 4 ตัวท้าย · เรียก LINE ด้วย token ของบริษัท |
| `PUT /api/admin/line/channel`<br>`PUT /api/admin/facebook/channel` | ทุก role | บริษัท · `channel.write` | OA หรือเพจใหม่ = แถวใหม่ ไม่เขียนทับของเดิม (หัวข้อ 8) |
| `DELETE /api/admin/facebook/channel` | ทุก role | บริษัท · `channel.write` | เปลี่ยนเป็น `DISCONNECTED` · เพิ่ม `DELETE` ฝั่ง LINE ซึ่งวันนี้ไม่มี |
| `POST /api/admin/line/channel/webhook/test` | ทุก role | บริษัท · `channel.write` | ทดสอบด้วย token ของบริษัท |
| `POST /api/line/admin/chat-imports/uploads`<br>`POST /api/line/admin/chat-imports/uploads/:uploadId/parts`<br>`POST /api/line/admin/chat-imports/uploads/:uploadId/complete`<br>`POST /api/line/admin/chat-imports`<br>`GET /api/line/admin/chat-imports`<br>`GET /api/line/admin/chat-imports/conversations/:conversationId/candidates`<br>`GET /api/line/admin/chat-imports/threads/:threadId/preview`<br>`POST /api/line/admin/chat-imports/threads/:threadId/link`<br>`POST /api/line/admin/chat-imports/threads/:threadId/relink`<br>`POST /api/line/admin/chat-imports/threads/:threadId/unlink`<br>`GET /api/line/admin/chat-imports/:batchId`<br>`GET /api/line/admin/chat-imports/:batchId/threads`<br>`POST /api/line/admin/chat-imports/:batchId/cancel`<br>`DELETE /api/line/admin/chat-imports/:batchId` | dev / owner | บริษัท · `import.manage` | วันนี้ไม่มีบริษัทเลยทั้งไฟล์ (S-09) · จำกัด 1 งานต่อบริษัท แทน 1 งานทั้งระบบ · ไฟล์อยู่ใต้ `c/<companyId>/` |
| `GET /api/admin/notifications`<br>`GET /api/admin/notifications/unread-count` | ทุก role | บริษัท · `notification.read` | วันนี้ทุกคนเห็นของทุกบริษัท |
| `PATCH /api/admin/notifications/:id/read`<br>`PATCH /api/admin/notifications/read-all`<br>`PATCH /api/admin/notifications/conversation/:conversationId/read` | ทุก role | บริษัท · `notification.read` | `read-all` วันนี้กดแล้วอ่านหมดทั้งระบบ |

### ฝั่งลูกค้าและ webhook

| Endpoint | ใครเรียกได้วันนี้ | ประเภทใหม่ / สิทธิ์ | สิ่งที่ต้องแก้ |
|---|---|---|---|
| `POST /api/line/webhooks` | ลายเซ็น LINE | Webhook | URL แบบมี `channelKey` คือเส้นหลัก URL เปล่าใช้ต่อได้เฉพาะบริษัทเดิมช่วงย้าย แล้วถอดออก |
| `GET /api/channels/:kind/webhooks`<br>`POST /api/channels/:kind/webhooks` | สาธารณะ | Webhook | เหมือน LINE: หา channel จาก `routeKey` แล้วเขียน `inboundEvents` ก่อนตอบ 200 |
| `POST /api/app/v1/sessions` | origin ของ App | App · `X-App-Key` | วันนี้ใช้ `getCompanyId()` เปลี่ยนเป็นหาบริษัทจาก app key และตรวจ origin ของ key นั้น |
| `GET /api/app/v1/session`<br>`DELETE /api/app/v1/session`<br>`GET /api/app/v1/messages`<br>`POST /api/app/v1/messages` | session ลูกค้า | App · session | บริษัทมาจาก session · ถ้าส่ง app key ของบริษัทอื่นมาคู่กันให้ตอบ 401 · เพดานรวมต่อวันแยกตามบริษัท |
| `POST /registration/register` | ไม่มีการป้องกัน | App · `X-App-Key` | เมื่อ `CAN_REGISTER=true` **ใครก็เรียกได้โดยไม่ต้องยืนยันตัว และตอบ username กับ password กลับมา** ดูงาน 0.1 ในหัวข้อ 17 |
| `GET /` | สาธารณะ | สาธารณะ | ใช้เป็นตัวตรวจว่าระบบยังทำงาน แยก `/healthz` กับ `/readyz` |

### Socket

| Event | วันนี้ | ต้องแก้ |
|---|---|---|
| ตอนเชื่อมต่อ | ตรวจ token ของแอดมิน | ส่งบริษัทมาด้วย ตรวจสมาชิกภาพ แล้วเข้า room `company:<id>` · เปลี่ยนบริษัท = ออกจาก room เก่าก่อน |
| `presence:sync`, `presence:join`, `presence:leave`, `presence:heartbeat`, `presence:typing` | แยกบริษัทแล้ว แต่ตรวจว่ามีห้อง LINE จริงโดยไม่ดูบริษัท | ตรวจห้องคู่กับบริษัท และตรวจสิทธิ์ `inbox.read` |
| `ADMIN_NOTIFICATION` (เซิร์ฟเวอร์ส่ง) | `server.emit` ถึงแอดมินทุกคนในระบบ | ส่งเข้า room ของบริษัทเท่านั้น |

### Endpoint ใหม่

| Endpoint | สิทธิ์ | เฟส |
|---|---|---|
| `GET /api/admin/me/companies` | ตัวเอง | 3 |
| `GET, POST, DELETE /api/admin/invitations[/:id]` | `member.write` | 3 |
| `POST /api/admin/invitations/accept` | ตัวเอง + token จากลิงก์ | 3 |
| `POST /api/admin/me/companies/:id/leave` | ตัวเอง ยกเว้น owner คนสุดท้าย | 3 |
| `GET /api/admin/audit-logs` | `member.read` | 3 |
| `DELETE /api/admin/line/channel` | `channel.write` | 4 |
| `GET, POST, PATCH /api/admin/app-clients` | `channel.write` | 4 |
| `GET, PATCH /api/admin/settings` | `company.write` | 5 |
| `/api/platform/companies`, `/pipeline`, `/ai-pricing`, `/ai-providers`, `/topups`, `/reservations`, `/queues` | platform | 3–5 |

---

## 7. DTO และ zod

### กฎรวม

1. DTO ฝั่งบริษัท **ห้ามมีฟิลด์ `companyId` หรือ `tenantId`** เพิ่มเทสต์ที่ไล่ทุก schema แล้วไม่ผ่านถ้าพบ
2. body ทุกตัวต้องเป็น `.strict()` วันนี้หลายตัวไม่ใช่ ถ้ามีคนส่ง `companyId` มาเอง ระบบจะตัดทิ้งเงียบๆ แทนที่จะบอกว่าผิด ให้เปิดใช้พร้อม dashboard รุ่นที่ไม่ส่งฟิลด์เกิน
3. response ต้องมี schema ของตัวเอง เพื่อไม่ให้ฟิลด์ใหม่ในตารางหลุดออกไป

### รายการที่ต้องแก้

| DTO | ปัญหา | แก้เป็น |
|---|---|---|
| `CreateAdminAiSettingDto`, `UpdateAdminAiSettingDto` | รับ `tenantId` จาก client | ถอดออก |
| `CreateAdminDto` | มี `companyId`, เลือก role `dev` ได้, ตั้งรหัสผ่านให้คนอื่น | แทนด้วย `CreateInvitationDto { email, role, grants?, revokes? }` role เลือกได้แค่ 4 แบบของบริษัท |
| `UpdateAdminDto` | owner แก้ username, รหัสผ่าน, อีเมลของคนอื่นได้ ซึ่งในระบบหลายบริษัทเท่ากับยึดบัญชีเขาในบริษัทอื่นด้วย | แยกเป็น `UpdateMyAccountDto` (ของตัวเอง) กับ `UpdateMembershipDto { role?, status?, aiEnabled?, grants?, revokes? }` |
| `BanUserDto.userId` | ข้อความอิสระ | `{ conversationId }` หรือ `{ customerId }` ที่ตรวจบริษัทแล้ว |
| `UpdateAdminAiAccessDto`, งบต่อแอดมิน | อ้าง `adminMemberId` ทั้งระบบ | ต้องเป็นสมาชิกของบริษัทนี้ |
| rich menu link / unlink (`lineUserIds[]`), `richMenuAliasId` | รับ id ของ LINE ตรงๆ | ทุก id ต้องเป็นลูกค้าของ `lineChannelId` บริษัทนี้ ถ้ามีตัวใดไม่ใช่ให้ปฏิเสธทั้งชุด |
| นำเข้าแชท: `uploadId`, `batchId`, `threadId`, `lineMemberId` | ไม่ตรวจบริษัท | ค้นคู่กับ `companyId` |
| ทดลองคุย: `sessionId`, `clientRequestId` | แยกแค่ตามแอดมิน | key รวม `companyId` |
| เติมเงิน | ไม่มี id กันกดซ้ำ | + `clientRequestId` |
| login | ไม่ strict | strict, ตอบข้อความเดียวกันทั้งกรณีไม่มีบัญชีและรหัสผิด |
| คำสั่งคลังความรู้, ผู้ให้บริการ AI, แชทแอดมิน, สมัครสมาชิก, ส่งข้อความ LINE, นำเข้า | ไม่ strict | strict |
| DTO สินค้า, สต็อก, slot | strict และกรองบริษัทแล้ว | คงเดิม |

---

## 8. ลูกค้าทักบริษัทไหน และต้องตอบในนามใคร

### ขาเข้า

| ขั้น | LINE | Facebook | App / widget |
|---|---|---|---|
| 1. หา channel | `channelKey` ใน URL | `routeKey` ใน URL | `X-App-Key` |
| 2. พิสูจน์ว่าเป็นของจริง | ลายเซ็น HMAC ด้วย secret ของ channel นั้น | ลายเซ็นด้วย app secret ของ channel นั้น | origin อยู่ใน `allowedOrigins` ของ key และ session token |
| 3. ตรวจซ้ำว่าปลายทางตรง | `destination` = `botUserId` | `entry.id` = `pageId` | session เป็นของบริษัทเดียวกับ key |
| 4. ได้ผลลัพธ์ | `companyId`, `channelId` | `companyId`, `channelId` | `companyId`, `appClientId` |
| 5. หาลูกค้า | `(lineChannelId, lineUserId)` | `(companyId, 'facebook', PSID)` | `(companyId, 'app', contactId)` |

ขั้นที่ 1–3 ฝั่ง LINE ทำอยู่แล้วใน [line-signature.guard.ts](../src/modules/channels/line/webhook/line-signature.guard.ts) แต่พอตรวจเสร็จ **ทิ้งข้อมูลบริษัทไป** แล้วส่งต่อแค่ `{ event }` งานหลักคือส่ง `companyId` และ `channelId` ต่อไปจนถึงปลายทาง

ทำไมค้นด้วย `lineUserId` อย่างเดียวไม่ได้: LINE ให้ user id เดียวกันกับทุก OA ที่อยู่ใต้ provider เดียวกัน และให้คนละ id เมื่ออยู่คนละ provider ([LINE: Get user IDs][l1]) ถ้าเอเจนซีสร้าง OA ให้หลายบริษัทใต้ provider เดียว ลูกค้าคนเดียวจะมี id ซ้ำกันหลายบริษัทแน่นอน

### ขาออก

ทุกจุดที่ส่งข้อความหาลูกค้า ต้องเดินตามเส้นนี้เส้นเดียว:

```text
ห้องแชท → lineChannelId ของห้อง → ตรวจว่า channel ยัง ACTIVE และบริษัทตรงกัน → ถอดรหัส token → ส่ง
```

- `forDeployment()` ถูกลบ จุดที่เรียกอยู่ 5 ไฟล์เปลี่ยนเป็น `forChannel(channelId, companyId)`: การตอบ, งานแอดมินของ LINE, rich menu, ตรวจสุขภาพ webhook และ guard ลายเซ็น
- `lineDelivery` เก็บ `lineChannelId` ไว้ในแถว เมื่อส่งซ้ำหลังเครื่องล่มจึงยังใช้ OA เดิม
- ฝั่ง Facebook ใช้ `pageId` ที่ติดกับลูกค้าอยู่แล้ว เหลือเพิ่ม `companyId` ในการค้น

### เชื่อม OA

1. owner กรอก channel secret และ access token
2. ระบบเรียก `/v2/bot/info` เพื่อยืนยัน token และได้ `botUserId`
3. ถ้า OA นี้ `ACTIVE` อยู่ที่บริษัทอื่น ปฏิเสธพร้อมข้อความ "OA นี้เชื่อมกับบัญชีอื่นอยู่" โดยไม่บอกชื่อบริษัท ฐานข้อมูลกันซ้ำให้อีกชั้น
4. บันทึกแล้วตั้ง webhook เป็น `/api/line/webhooks/<channelKey>` และทดสอบ
5. หน้าจอบอกให้เปิด 2 อย่างใน LINE Developers Console: **Use webhook** และ **Webhook redelivery** ตัวหลังปิดอยู่เป็นค่าเริ่มต้น ([LINE: Receive messages][l2]) ถ้าไม่เปิด LINE จะไม่ส่งซ้ำตอนระบบเราล่ม

### เปลี่ยนหรือถอด OA

| กรณี | สิ่งที่ระบบทำ |
|---|---|
| เปลี่ยน token ของ OA เดิม | แก้แถวเดิม แล้วแจ้งทุกเครื่องล้าง cache |
| เปลี่ยนไป OA ใหม่ | แถวเดิมเป็น `DISCONNECTED` และสร้างแถวใหม่ ห้องแชทเก่ายังอ่านได้แต่ตอบไม่ได้ หน้าจอต้องบอกเหตุผล |
| กลับมาเชื่อม OA เดิม | ใช้แถวเดิมที่ `(companyId, botUserId)` ห้องแชทเก่ากลับมาใช้ได้ |
| ถอด OA | หยุดรับ webhook, ยกเลิกข้อความที่ค้างส่ง, ลบ token ที่เข้ารหัสไว้ |

วันนี้การเปลี่ยน OA เขียนทับแถวเดิม ลูกค้าเก่าจึงถูกผูกกับ OA ใหม่ที่ส่งหาเขาไม่ได้ เพราะ LINE ไม่ยอมให้ส่งไปยัง user id ของ provider อื่น

แผนนี้เริ่มที่บริษัทละ 1 OA และ 1 เพจ แต่ทุกแถวผูกกับ `channelId` แล้ว วันหน้าถ้าจะให้มีหลาย OA แค่ถอด partial unique ตัวเดียว

### Facebook ที่ต้องรู้ก่อนขาย

ระบบวันนี้ให้แต่ละบริษัทใส่ app secret และ page token ของตัวเอง ซึ่งใช้ได้ทันทีถ้าบริษัทมี Meta app ของตัวเอง ถ้าจะให้ลูกค้ากดปุ่ม "เชื่อมเพจ" ผ่าน app กลางของเรา ต้องผ่าน App Review เพื่อได้ Advanced Access ก่อนจึงจะคุยกับคนทั่วไปได้ ([Messenger Platform][f1]) ควรยื่นล่วงหน้า เพราะเวลาอนุมัติเราคุมไม่ได้

---

## 9. Pipeline และคิว

### วันนี้มีจุดที่ข้อความหายหรือช้าอย่างไร

| จุด | สิ่งที่เกิด |
|---|---|
| Webhook ตอบ 200 แล้วเก็บงานไว้ใน Redis ที่เดียว แถวใน Postgres สร้างทีหลัง หลังผ่านการตรวจ spam และรอรวมข้อความ | Redis มีปัญหาในช่วงนั้น = ข้อความหาย ไม่มีหลักฐาน |
| งาน LINE ตั้ง `attempts: 1` | พังก่อนสร้างแถวใน Postgres = ไม่มีการลองใหม่ |
| ลูกค้า LINE เกินลิมิต, ถูกแบน หรือเข้าเงื่อนไข spam | ทิ้งโดยมีแค่ log แอดมินไม่เห็นข้อความในห้อง |
| ลิมิตรับเข้า 100 ข้อความต่อวินาทีใช้ร่วมกันทั้งระบบ | บริษัทเดียวทำให้ทุกบริษัทได้ 503 |
| คิวเดียว ใครมาก่อนได้ก่อน 10 ช่องต่อเครื่อง | ตารางในหัวข้อ 1 |
| ลิมิต AI 30 ครั้งต่อวินาทีใช้ร่วมกัน เกินแล้วใช้คำตอบสำรอง | บริษัทอื่นยุ่ง ลูกค้าเราได้คำตอบแย่ลง |
| ตัวเก็บงานตก หยิบ 20 แถวแรกของทั้งระบบ | บริษัทที่งานค้างเยอะบังงานของบริษัทอื่น |
| งานล้มเหลวครบ 5 ครั้ง = `FAILED` | ลูกค้าไม่ได้คำตอบ และไม่มีใครรู้ |
| เครดิตหมด | ตอบข้อความว่าง ไม่ส่งต่อเจ้าหน้าที่ |

### แบบใหม่

หลักคิดคือ **Postgres เป็นคนจำว่ามีงานอะไรและใครได้ทำก่อน ส่วน Redis แค่ปลุก worker ให้ตื่นเร็ว** ถ้า Redis ล่ม worker ยังเห็นงานจากการเช็กทุก 0.5 วินาที

```mermaid
flowchart TD
  A[LINE / Facebook / App ส่งข้อความ] --> B[หา channel และตรวจลายเซ็น<br/>ได้ companyId + channelId]
  B --> C[(เขียน inboundEvents<br/>RECEIVED, ซ้ำ = ข้าม)]
  C -->|เขียนไม่สำเร็จ| X[ตอบ 503 ให้ต้นทางส่งใหม่]
  C -->|สำเร็จ| D[ตอบ 200 แล้วปลุก worker ผ่าน Redis]
  D --> G
  T[เช็กเองทุก 0.5 วินาที] --> G
  T --> F
  subgraph IN["ขั้นรับเข้า: เร็ว ไม่เรียก AI ไม่กินช่องตอบ"]
    G[บันทึกข้อความลงห้องแชท<br/>แอดมินเห็นทันที] --> H{แบน / เกินลิมิต / spam?}
  end
  H -->|ใช่| S[SKIPPED พร้อมเหตุผล]
  H -->|ไม่| Q[(READY)]
  Q --> F
  subgraph OUT["ขั้นตอบ: ใช้ช่อง แบ่งเท่ากันทุกบริษัท"]
    F[ตัวจ่ายงาน<br/>เลือกบริษัทที่กำลังทำงานน้อยที่สุด] --> I{ลูกค้ายังพิมพ์อยู่?}
    I -->|ไม่| K[ค้นคลังของบริษัท + เรียก AI<br/>ตัดเงิน wallet ของบริษัท]
    K --> L[(บันทึกคำตอบใน outbox<br/>พร้อม channelId)]
  end
  I -->|"ใช่: คืนช่อง นัดใหม่ด้วย availableAt"| Q
  L --> M[ส่งด้วย token ของ channel นั้น] --> N[DONE]
  K -->|ผิดพลาดชั่วคราว| R[RETRY ห่างขึ้นเรื่อยๆ สูงสุด 5 ครั้ง] --> F
  R -->|ครบ 5 ครั้ง| Z["DEAD: ส่งต่อเจ้าหน้าที่ + แจ้งเตือน"]
```

ต้องแยก 2 ขั้นเพราะในห้องเดียวกันเราตอบทีละเรื่อง ถ้ารวมเป็นขั้นเดียว ข้อความที่สองจะยังไม่ถูกบันทึกจนกว่าข้อความแรกจะตอบเสร็จ แอดมินจะเห็นช้า และการรวมข้อความที่พิมพ์รัวจะไม่ทำงาน ขั้นรับเข้าเขียนฐานข้อมูลอย่างเดียว ส่วนการดึงรูปหรือโปรไฟล์จาก LINE ให้ทำแยกนอก transaction

### กติกาแบ่งงานให้เท่ากัน

เมื่อมีช่องว่าง ตัวจ่ายงานเลือกตามนี้

1. ดูเฉพาะบริษัทที่มีงานถึงเวลาทำ และไม่ได้ถูกหยุด
2. บริษัทที่ใช้ช่องไม่ถึง `guaranteedSlots` (เริ่มที่ 2) ได้เสมอ
3. บริษัทที่ใช้เกินนั้น ใช้ช่องว่างที่เหลือได้จนถึง `maxSlots` แต่ห้ามแตะช่องสำรอง (เริ่มที่ 20% ของทั้งหมด) เพื่อให้บริษัทที่เพิ่งมีลูกค้าทักได้ทำทันที
4. ในกลุ่มที่ผ่าน เลือกบริษัทที่กำลังทำงานน้อยที่สุดก่อน ถ้าเท่ากันเลือกบริษัทที่ไม่ได้รับบริการนานที่สุด
5. ในบริษัทเดียวกัน ห้องเดียวกันทำทีละข้อความตามลำดับ คนละห้องทำพร้อมกันได้

ผมเขียนกติกานี้เป็น SQL (ภาคผนวก ข) แล้วทดสอบกับ worker พร้อมกัน 10, 20 และ 40 ช่อง ข้อมูลเก่า 200,000 แถว บริษัทใหญ่ 700 งาน และอีก 19 บริษัท บริษัทละ 10 งาน (วัดบนเครื่องพัฒนา)

| ผลที่วัดได้ | 10 ช่อง | 20 ช่อง | 40 ช่อง + จำลอง worker ตาย 5% |
|---|---|---|---|
| งานเสร็จครบ | 890 / 890 | 890 / 890 | 890 / 890 (มี 36 งานที่ worker ตายกลางทาง) |
| ห้องเดียวกันถูกทำซ้อน | 0 | 0 | 0 |
| ลำดับสลับในห้อง | 0 | 0 | 0 |
| บริษัทใหญ่ใช้ช่องสูงสุด | 8 (กัน 2) | 10 (`maxSlots`) | 10 |
| เวลาหยิบงาน 1 ครั้ง (95% ไม่เกิน) | 4.7 ms | 4.8 ms | 6.8 ms |

อีกการทดสอบจำลองลูกค้าพิมพ์รัว 40 ห้อง ห้องละ 3 ข้อความห่างกัน 150 ms ทุกห้องได้คำตอบเดียวที่รวมครบ 3 ข้อความ และทุกข้อความถูกบันทึกแล้วเมื่อตรวจที่ 150 ms การทดสอบนี้ใช้ตัวรวมข้อความจำลอง ไม่ใช่ `TurnBurstService` จริง

การทดสอบรอบแรกพบข้อผิดพลาดที่ควรรู้: ถ้าตรวจช่องสำรองเฉพาะตอนเลือกบริษัท worker หลายตัวที่เลือกพร้อมกันจะทะลุเพดานได้ จึงต้องตรวจซ้ำอีกครั้งหลังได้ lock ซึ่ง SQL ในภาคผนวกแก้แล้ว

### ทำไมไม่ใช้ทางอื่น

| ทางเลือก | เหตุผลที่ไม่เลือก |
|---|---|
| 1 คิว BullMQ ต่อบริษัท | ตั้งเพดานรวมทั้งระบบไม่ได้ และต้องเปิดปิด worker ตามจำนวนบริษัท |
| BullMQ groups | แบ่งต่อบริษัทให้ในตัว แต่เป็นของรุ่น Pro ที่ต้องซื้อ ([BullMQ Pro][b1]) และยังต้องมีตารางใน Postgres กันข้อความหายอยู่ดี |
| คงคิวเดิมแล้วเพิ่มตัวนับต่อบริษัท | งานของบริษัทใหญ่ที่ยังทำไม่ได้จะอยู่หัวคิวและถูกหยิบมาเลื่อนซ้ำๆ |
| Kafka หรือ SQS | ระบบเพิ่มขึ้นหนึ่งตัวโดยที่ปริมาณตอนนี้ยังไม่ต้องใช้ |

BullMQ ยังใช้ต่อกับงานเบื้องหลัง เช่น นำเข้าแชทเก่า ส่วนคิว `chat-events` เลิกใช้หลังเฟส 4

### เชื่อมกับของที่มีอยู่

- **รวมข้อความที่พิมพ์รัว** (`TurnBurstService`) ใช้ต่อได้ เปลี่ยนแค่จุดเดียว: เมื่อได้คำตอบ `WAIT` ให้ตั้ง `availableAt` ในตารางแทนการเลื่อนงานใน BullMQ
- **ลำดับข้อความ** เลิกใช้ `userProcessingTails` ที่อยู่ในหน่วยความจำของเครื่องเดียว (F2, S-25) ฐานข้อมูลเป็นคนคุมแทน
- **`turnId`** ยังเป็น id ของข้อความต้นทางเหมือนเดิม การลองใหม่จึงไม่ตัดเงินซ้ำ
- **ช่องทาง App** ตอบใน HTTP เดียวและวันนี้ไม่ผ่านคิวเลย ถ้าปล่อยไว้ บริษัทที่ใช้ App จะแย่ง AI ได้ไม่จำกัด จึงให้เขียน `inboundEvents` เหมือนช่องทางอื่น แล้ว HTTP รอผลไม่เกิน 30 วินาที ถ้ายังไม่เสร็จตอบ 503 พร้อม `Retry-After` client ส่ง `clientMessageId` เดิมซ้ำแล้วได้คำตอบที่ทำเสร็จไว้ ซึ่งตรงกับข้อตกลงเดิมของ API
- **`saveReply`** เปลี่ยนจากตรวจ lease ใน `processedLineWebhookEvent` มาตรวจใน `inboundEvents`
- **ช่วงเปลี่ยนระบบ** ใช้สวิตช์ `INBOX_DISPATCH` เดินทีละขั้น
  1. `mirror`: เขียน `inboundEvents` ทุกข้อความ แต่ยังทำงานจากคิวเดิม และให้ worker เดิมปิดแถวเป็น `DONE` หรือ `SKIPPED` ด้วย ใช้เทียบว่าจำนวนตรงกัน
  2. `on`: หยุดรับงานเข้าคิวเดิม รอจนคิวเดิมว่าง แล้วจึงให้ตัวจ่ายงานใหม่เริ่มหยิบ
  3. ลบโค้ดคิวเดิม

  ถ้าข้ามขั้นที่ปิดแถวใน `mirror` ข้อความที่ตอบไปแล้วจะค้างเป็น `READY` และถูกหยิบมาทำซ้ำตอนเปิดใช้

### ขาออกและลิมิต

| เรื่อง | วันนี้ | แบบใหม่ |
|---|---|---|
| ลิมิต reply | 30 ต่อวินาทีทั้งระบบ เกินแล้วใช้ push ซึ่งกินโควตาลูกค้า | แยกต่อ channel เพราะ LINE คิดลิมิตต่อ channel อยู่แล้ว ([LINE: 429][l3]) |
| ตัวเก็บข้อความค้างส่ง | 20 แถวแรกของทั้งระบบ ทุก 5 วินาที | หยิบไม่เกิน 3 แถวต่อบริษัทต่อรอบ |
| ลิมิตรับเข้า | 100 ต่อวินาทีทั้งระบบ เกินแล้ว 503 | บันทึกทุกข้อความก่อน แล้วค่อยจำกัดตอนประมวลผล · มีเพดานต่อ channel ไว้กันการยิงถล่ม |
| ลิมิต AI ทั้งระบบ | เกินแล้วใช้คำตอบสำรอง | เกินแล้ว **รอ** 1–2 วินาทีแล้วลองใหม่ เพราะไม่ใช่ความผิดของลูกค้า |
| ลิมิต AI ต่อบริษัท | ไม่มี | มี ตามแพ็กเกจ เกินแล้วรอเหมือนกัน |
| ลิมิตต่อลูกค้า 1 คน | 60 ต่อชั่วโมง | คงเดิม นับแยกต่อบริษัท |

ถ้าข้อความรอนานเกินไป เช่น หลังระบบล่ม 20 นาที การให้บอทตอบย้อนหลังทุกข้อความจะใช้ push ทั้งหมดและอาจตอบเรื่องที่ลูกค้าเลิกสนใจแล้ว จึงให้บริษัทเลือกได้ว่าเกิน 10 นาทีให้ตอบต่อหรือส่งต่อเจ้าหน้าที่ (ค่าเริ่มต้น: ส่งต่อเจ้าหน้าที่)

### ต้องใช้กี่ช่อง

สูตรคือ **จำนวนช่อง = ข้อความต่อวินาทีช่วงพีค × เวลาตอบเฉลี่ย** แล้วเผื่ออีกครึ่งหนึ่ง

เวลาตอบเฉลี่ยที่วัดได้คือ 5.8 วินาที (95% ไม่เกิน 9.8 วินาที) จากการยิงทดสอบ 500 ข้อความผ่านช่องทาง App เมื่อ 27 ธันวาคม

| ช่องรวมทุกเครื่อง | รับได้สูงสุดโดยประมาณ | ควรใช้จริงไม่เกิน |
|---|---|---|
| 10 (วันนี้) | 103 ข้อความต่อนาที | 70 |
| 20 | 207 | 140 |
| 40 | 414 | 275 |

เวลาส่วนใหญ่คือการรอ AI การเพิ่มช่องจึงไม่กิน CPU มาก แต่ต้องดูจำนวน connection ของ Postgres และเพดานของผู้ให้บริการ AI ไปพร้อมกัน ตัวเลขนี้คำนวณจากเวลาเฉลี่ย ยังไม่ได้ load test จริง ให้ทำในเฟส 6

### แยก process

ใช้ image เดียวกัน เลือกหน้าที่ด้วย env `APP_ROLE`

| Process | หน้าที่ | จำนวน |
|---|---|---|
| `api` | REST, webhook, socket | 2 ขึ้นไป |
| `worker` | ตอบแชท | ตามจำนวนช่องที่ต้องการ |
| `jobs` | นำเข้าแชท, ทำ index สินค้า, ลบข้อมูลเก่า, ตัวเก็บงานตก | 1 ตัวทำงาน อีกตัวสำรอง |

วันนี้ทุกอย่างอยู่ใน process เดียว ถ้างานนำเข้าไฟล์ใหญ่กิน CPU ทั้ง webhook และการตอบแชทจะช้าไปด้วย

---

## 10. Redis

### ใช้ร่วมกันอย่างไรให้ปลอดภัย

- 1 Redis สำหรับทั้งระบบพอ key ของบริษัทขึ้นต้นด้วย `c:<companyId>:` สร้างผ่านฟังก์ชันเดียว `companyKey(companyId, ...)` ห้ามต่อ string เอง
- ตั้ง `maxmemory` และ `maxmemory-policy noeviction` เพราะ BullMQ ต้องการ ([BullMQ production][b2]) วันนี้ [docker-compose.yml](../docker-compose.yml) ไม่ได้ตั้งไว้ และต้องแจ้งเตือนเมื่อใช้เกิน 70%
- เมื่อโตขึ้นให้แยก Redis ตาม **งาน** (คิวกับ cache) ไม่ใช่ตามบริษัท
- Redis หายทั้งก้อนต้องไม่ทำให้ข้อความหาย แต่มีสิ่งที่หายได้จริง: สถานะ "หยุดบอท" จะหาย แล้วบอทจะตอบแทรกแอดมิน จึงให้เก็บ `botMutedUntil` ไว้ในแถวห้องแชทด้วย แล้วใช้ Redis เป็นแค่ cache

### Key ทุกตัว

| Key วันนี้ | แบบใหม่ |
|---|---|
| `chat:session:{userId}` | `c:<companyId>:chat:session:{userId}` |
| `chat:control:{userId}` (หยุดบอท) | `c:<companyId>:chat:control:{userId}` + คอลัมน์ในห้องแชท |
| `chat:context:{conversationId}`, `chat:turnmeta:{conversationId}` | เติม prefix เพื่อให้ลบทั้งบริษัทได้ (id ไม่ซ้ำอยู่แล้ว) |
| `ban:line:user:*`, `strikes:line:user:*`, `spam:line:user:*` | เติม prefix · ถูกแบนที่บริษัท A ต้องไม่กระทบบริษัท B |
| `rl:line:user:*`, `rl:channel:*`, `rl:ai:user:*` | เติม prefix |
| `preview:session\|lock\|request:*` | เติม prefix |
| `rl:app:msg:total:day` | แยกต่อบริษัท + เพดานรวมทั้งระบบไว้กันเหตุฉุกเฉิน |
| `rl:app:authfail`, `sess:ip`, `msg:ip`, `read:ip` | คงเป็นของกลาง เพราะกันตาม IP |
| `rl:line:global:ingress` | `c:<companyId>:rl:ingress` |
| `rl:line:global:reply` | `c:<companyId>:rl:line:reply:<channelId>` |
| `rl:ai:global` | คงไว้ + เพิ่ม `c:<companyId>:rl:ai` |
| `chat:pipeline:paused` | คงไว้สำหรับ platform + `c:<companyId>:bot:paused` ที่อ่านจากค่าตั้งในฐานข้อมูล |
| `ai:provider-setting:v1:*` | คงเป็นของ platform |
| `presence:{companyId}:*` | แยกบริษัทแล้ว |
| `knowledge:changed` (pub/sub) | `cache:changed` ส่ง `{ companyId, kind, version }` |
| `bull:chat-events` | เลิกใช้หลังเฟส 4 · ใช้ช่อง pub/sub `chat:bell` ปลุก worker |
| คิวนำเข้าแชท | คงไว้ · payload มี `companyId` · 1 งานต่อบริษัท |

`UserLimitResetService.clearAll` ที่วันนี้ลบ key ของผู้ใช้ทุกคน ต้องเปลี่ยนให้ลบเฉพาะ `c:<companyId>:`

**ตอนเปลี่ยนชื่อ key** ค่าที่ค้างอยู่จะหาไม่เจอ ผลคือ session สมัครสมาชิกที่ทำค้างอยู่หลุด และการหยุดบอทหาย ให้อ่าน key เก่าเป็นตัวสำรองระหว่างที่ TTL เก่ายังไม่หมด (session 30 นาที, หยุดบอทตามค่าที่ตั้งไว้) แล้วค่อยถอดออก

---

## 11. Cache และค่าตั้งต่อบริษัท

### Cache ในหน่วยความจำ

| Cache | วันนี้ | แบบใหม่ |
|---|---|---|
| คลังความรู้ (`AnswerPatternCacheService`) | 1 ชุดทั้งระบบ สูงสุด 500 แถวต่อตาราง | 1 ชุดต่อบริษัท เก็บบริษัทที่ใช้ล่าสุดในจำนวนจำกัด · โหลดเมื่อถูกเรียก · **เกิน 500 แถวต้องเตือน ไม่ใช่ตัดทิ้งเงียบๆ** |
| `cachedEntityMarkers` | 1 ชุดทั้งระบบ | ย้ายไปอยู่กับคลังความรู้ของบริษัท |
| ข้อความ rich menu | 1 ชุด ไม่แจ้งเครื่องอื่น | ต่อบริษัท และใช้การแจ้งเดียวกัน |
| token ของ LINE และ Facebook | `Map` ไม่จำกัดขนาด ล้างแค่เครื่องตัวเอง เครื่องอื่นใช้ token เก่าได้อีก 60 วินาที | จำกัดขนาด · แจ้งทุกเครื่องเมื่อเปลี่ยนหรือถอด |
| ค่าตั้งบริษัท | ไม่มี | ต่อบริษัท อายุ 60 วินาที + แจ้งเมื่อเปลี่ยน |

การแจ้งผ่าน pub/sub อาจหายได้ จึงต้องมีอายุ cache กำกับทุกตัว และส่งเลข version เพื่อไม่ให้ข้อมูลเก่าที่โหลดช้าเขียนทับข้อมูลใหม่

### ค่าไหนย้ายจาก env ไปเป็นของบริษัท

รายละเอียดเดิมอยู่ใน [multi-setting.md](multi-setting.md) สรุปที่ใช้ในแผนนี้:

| กลุ่ม | ค่า env วันนี้ | ไปอยู่ที่ |
|---|---|---|
| ฟีเจอร์ | `PRODUCT_*`, `CAN_REGISTER`, `ADMIN_PRESENCE_ENABLED`, `FALLBACK_CONTEXTUAL`, `KNOWLEDGE_QUERY_REWRITE` | `companySettings.features` จำกัดด้วยแพ็กเกจ |
| การคุย | `AUTO_MUTE_WHEN_REPLY`, `HANDOFF_*`, `TURN_BURST_*`, `AI_MAX_MESSAGE_LENGTH`, `CHAT_SESSION_TTL_SEC` | `companySettings.chat` มีช่วงต่ำสุด–สูงสุดที่ platform กำหนด |
| กันสแปม | `LINE_USER_*`, `SPAM_*`, `ABUSE_*`, `AI_USER_LIMIT_PER_HOUR` | `companySettings.limits` |
| เก็บข้อมูล | `DECISION_LOG_RETENTION_DAYS`, อายุประวัติแชท App | `companySettings.retention` |
| App | `APP_ALLOWED_ORIGINS` และลิมิต App | `appClients` |
| ขอบเขตข้อมูล | `KNOWLEDGE_TENANT_ID`, `AI_SETTING_TENANT_ID`, `COMMERCE_LINE_CONNECTION_KEY` | ลบทิ้ง |
| token ของ LINE | `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN` | ลบทิ้ง เหลือทางฐานข้อมูลทางเดียว |
| ค่าที่กระทบความแม่นยำ | `KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY` และเกณฑ์ค้นหาอื่น | คงเป็นของ platform เพราะวัดค่ามากับโมเดล ไม่ให้ลูกค้าปรับเอง |
| โครงสร้างพื้นฐาน | ฐานข้อมูล, Redis, API key ของ AI, timeout, จำนวนช่อง | คงเป็น env |

---

## 12. AI และการค้นคลังความรู้

- `KnowledgeRetrievalService`, `AnswerPatternService`, `SemanticSearchService`, `AiChatService` และตัวจำแนกเจตนา รับ `companyId` จาก `TenantContext` แทนการอ่าน env ใน constructor
- `coverage()` และ `search()` ของตาราง vector มีพารามิเตอร์ขอบเขตแบบไม่บังคับ ถ้าไม่ส่งจะค้นทั้งระบบ เปลี่ยนให้บังคับ
- **เปิด `hnsw.iterative_scan` ก่อนมีบริษัทที่สอง** pgvector กรองบริษัทหลังจากหยิบรายการใกล้เคียงมาแล้ว บริษัทเล็กจึงอาจได้ผลลัพธ์ไม่ครบ ผมทดสอบกับ 20,000 vector แบบสุ่ม ที่บริษัทหนึ่งมี 100 แถว (0.5%) โดยบังคับให้ใช้ HNSW และขอ 10 รายการ

  | ตั้งค่า | ได้กลับมาเฉลี่ย |
  |---|---|
  | ค่าเริ่มต้น | 0.2 จาก 10 |
  | `hnsw.iterative_scan = strict_order` | 10 จาก 10 |

  บอทจะตอบว่าไม่มีข้อมูลทั้งที่มีอยู่ในคลัง และจะยิ่งแย่ลงเมื่อมีบริษัทมากขึ้น ฟีเจอร์นี้มีตั้งแต่ pgvector 0.8.0 ([ประกาศ][p1]) ต้องตรวจ version ใน production ก่อน ถ้าคลังของแต่ละบริษัทเล็ก (หลักร้อยแถว) อีกทางที่ง่ายกว่าคือให้ใช้ index `companyId` แล้วคำนวณตรงทุกแถว ซึ่งได้ผลครบเสมอ ให้วัดทั้งสองแบบกับข้อมูลจริง
- เกณฑ์ 0.75 และค่าอื่นวัดมาจากคลังของบริษัทเดียว ต้องรันชุดทดสอบภาษาไทยซ้ำกับคลังของบริษัทที่สองที่เป็นธุรกิจคนละแบบ
- `systemPrompt`, ชื่อบอท และข้อความสำรองทุกประโยคต้องมาจากบริษัท ในโค้ดไม่พบชื่อลูกค้ารายใดฝังอยู่ แต่ข้อความสำรองยังเป็นชุดเดียวกันทั้งระบบ
- เนื้อหาคลังความรู้ถูกใส่ใน system instruction (F6) เมื่อเป็น SaaS เจ้าของคลังคือคนนอก จึงต้องย้ายไปอยู่ในส่วนข้อมูล และห้ามใส่ข้อมูลลับของ platform ใน prompt
- เวลาของสินค้าและรายงานใช้ `Asia/Bangkok` ตายตัวอยู่หลายจุด รุ่นแรกขายเฉพาะบริษัทในไทยได้เลย ถ้าจะขายต่างประเทศต้องแก้ส่วนรอบเวลาสินค้าก่อน

---

## 13. เงิน เครดิต และแพ็กเกจ

### เครดิต

- `CreditService` ทุก method รับ `companyId` จาก `TenantContext` และเลิกเรียก `getCompanyId()`
- การคืนผลเดิมเมื่อทำซ้ำ (`findSettledAiResult`) ต้องค้นด้วย `operationKey` **และ** `companyId` ถ้าเจอ key เดียวกันแต่คนละบริษัทให้ throw ไม่เปลี่ยนรูปแบบ key เดิม เพื่อไม่ให้งานที่ค้างช่วง deploy ถูกตัดเงินซ้ำ
- `turnId` ของการทดลองคุยเปลี่ยนเป็น `preview:<companyId>:<adminMemberId>:<clientRequestId>`
- งบของแอดมินผูกกับสมาชิกภาพ คนที่อยู่ 2 บริษัทมีงบแยกกัน
- lock ตอนตัดเงินอยู่ที่แถว wallet ของบริษัทอยู่แล้ว บริษัทหนึ่งยุ่งจึงไม่ทำให้อีกบริษัทรอ

### เครดิตใกล้หมดและหมด

| จุด | สิ่งที่ระบบทำ |
|---|---|
| เหลือน้อยกว่าที่ใช้เฉลี่ย 7 วัน | แจ้ง owner และขึ้นแถบเตือน |
| เหลือน้อยกว่า 1 วัน | แจ้งซ้ำ |
| หมด | บอทหยุดตอบ ห้องเปลี่ยนเป็นรอเจ้าหน้าที่ แจ้งเตือนครั้งเดียวต่อห้อง · บริษัทเลือกได้ว่าจะส่งข้อความคงที่หาลูกค้าไหม |
| เติมเงินแล้ว | ข้อความใหม่ตอบตามปกติ ข้อความที่ค้างให้เจ้าหน้าที่ดูแล ไม่ตอบย้อนหลังอัตโนมัติ |

วันนี้เครดิตหมดแล้วบอทเงียบและไม่ส่งต่อเจ้าหน้าที่ (`withoutCredit`) ซึ่งขัดกับกฎข้อ 7

### แพ็กเกจ (เฟส 7)

| ฟิลด์ | ใช้จำกัดอะไร |
|---|---|
| `maxMembers`, `maxChannels` | จำนวนคนและช่องทาง |
| `guaranteedSlots`, `maxSlots` | ความเร็วเมื่อข้อความเข้าพร้อมกัน |
| `aiCallsPerMinute` | ลิมิต AI ต่อบริษัท |
| `includedCredit`, `priceThb`, `period` | ราคาและเครดิตที่รวม |
| `features`, `allowedModels` | ฟีเจอร์และรุ่น AI |
| `storageMb`, `retentionDays` | พื้นที่และอายุข้อมูล |

- การเปลี่ยนแพ็กเกจแบบเสียเงินต้องเกิดจาก platform หรือระบบชำระเงินที่ยืนยันแล้วเท่านั้น (S-06)
- หมดอายุ: ใช้ต่อได้ช่วงผ่อนผัน → บอทหยุดแต่คนยังตอบแชทเองได้ → อ่านอย่างเดียว ห้ามลบข้อมูลทันที
- webhook ของบริษัทที่ถูกระงับยังรับและบันทึกข้อความต่อไป แต่ไม่ตอบอัตโนมัติ

---

## 14. แจ้งเตือน ไฟล์ และงานตามเวลา

**แจ้งเตือน:** ส่งเข้า room `company:<id>` และเพิ่ม `@socket.io/redis-adapter` ก่อนเปิด `api` มากกว่า 1 ตัว ไม่เช่นนั้นคนที่ต่ออยู่อีกเครื่องจะไม่เห็นแจ้งเตือน และตัวกระจายโหลดต้องส่งผู้ใช้เดิมไปเครื่องเดิม ([Socket.IO][s1])

**ไฟล์:** ไฟล์ใหม่อยู่ที่ `c/<companyId>/<โฟลเดอร์เดิม>` รูปแบบนี้ผ่านการตรวจของ `isSafeObjectFolder` อยู่แล้ว ไฟล์เก่าไม่ต้องย้าย เพราะ `read()` และ `remove()` รับได้หลายโฟลเดอร์ แต่ต้องตรวจบริษัทจาก **แถวในฐานข้อมูลก่อน** แล้วค่อยแปลงเป็นที่อยู่ไฟล์ ห้ามรับที่อยู่ไฟล์จาก client สลิปเติมเงินและรูปที่ลูกค้าส่งต้องเป็น private

**งานตามเวลา:** วันนี้ทุกเครื่องรัน timer ทุกตัวซ้ำกัน ให้ย้ายไปอยู่ process `jobs` และจับ advisory lock ก่อนทำ

| งาน | ต้องเปลี่ยน |
|---|---|
| เก็บข้อความที่ค้าง (15 วินาที) | แทนด้วยตัวจ่ายงานใหม่ |
| ส่งข้อความซ้ำ (5 วินาที) | แบ่งต่อบริษัท |
| ทำ index สินค้า (5 วินาที) | วนทีละบริษัท วันนี้ทำแค่บริษัทเดียวของระบบ |
| ลบ decision log และแชท App | ใช้อายุข้อมูลของแต่ละบริษัท ลบทีละชุดเล็ก |
| ลบไฟล์นำเข้า | ใช้บริษัทของ batch |
| ใหม่: ลบ `inboundEvents` ที่เสร็จแล้วเกิน 30 วัน | เก็บ `DEAD` ไว้ 90 วัน |

---

## 15. ความปลอดภัยและข้อมูลส่วนบุคคล

### ต้องปิดก่อน เพราะเปิดอยู่วันนี้ ไม่เกี่ยวกับ SaaS

| เรื่อง | ความเสี่ยง | แก้ |
|---|---|---|
| `POST /registration/register` ไม่มีการยืนยันตัว (เมื่อ `CAN_REGISTER=true`) | สมัครรัวได้ และลองเบอร์หรือเลขบัญชีเพื่อดูว่าใครเป็นสมาชิก | ตรวจว่าใครเรียกใช้อยู่ แล้วใส่ `X-App-Key`, จำกัดจำนวนครั้ง, ตอบข้อความเดียวกันทุกกรณี |
| รหัสผ่านสมาชิกถูกเก็บเป็นข้อความธรรมดาใน `lineDelivery.text`, `lineChatHistory.text`, `lineConversation.lastMessage` (F1) | แอดมินทุกคนที่เปิดห้องเห็นรหัส | ส่งลิงก์ตั้งรหัสแบบใช้ครั้งเดียวแทน และลบรหัสที่ค้างในข้อมูลเก่า |
| Login ไม่จำกัดจำนวนครั้ง | เดารหัสได้ไม่จำกัด | จำกัดต่อ IP และต่อบัญชี |
| Token อยู่ได้ 8 ชั่วโมง ยกเลิกไม่ได้ | เปลี่ยนรหัสแล้วคนเดิมยังเข้าได้ | `tokenVersion` |
| `/docs` (Swagger) เปิดสาธารณะ | เห็นโครงสร้าง API ทั้งหมด | ปิดใน production หรือใส่รหัส |
| [docker-compose.yml](../docker-compose.yml) เปิดพอร์ต Postgres และมีรหัสผ่านในไฟล์ | ถ้าใช้ไฟล์นี้บนเครื่องจริง ฐานข้อมูลเข้าถึงได้จากภายนอก | ผูกกับ `127.0.0.1`, ย้ายรหัสไป secret และเปลี่ยนรหัส |

### สำหรับ SaaS

- **กุญแจเข้ารหัส token:** มี `encKeyVersion` แล้ว เพิ่มคำสั่งเข้ารหัสใหม่ทีละแถวเพื่อเปลี่ยนกุญแจได้โดยไม่หยุดระบบ และผูก `companyId` กับ `channelId` เป็นข้อมูลตรวจสอบ (AAD) ของ AES-GCM เพื่อไม่ให้ย้าย token ข้ามแถวได้
- **ยืนยันตัวสองชั้น** สำหรับบัญชี platform ก่อนเปิดบริษัทที่สอง และเป็นตัวเลือกให้ owner
- **Audit log** บันทึก: สมาชิกและสิทธิ์, ช่องทาง, เงิน, ค่าตั้ง, การเข้าดูโดยทีม platform, การ export และลบข้อมูล
- **ห้ามใส่** token, รหัสผ่าน และเลขบัญชีลงใน log
- **App/widget:** `X-App-Key` มองเห็นได้จากหน้าเว็บ จึงไม่ใช่ความลับ ต้องพึ่ง origin, ลิมิต และ session token ร่วมกัน

### ข้อมูลส่วนบุคคล (PDPA)

โดยทั่วไปบริษัทลูกค้าเป็นผู้ควบคุมข้อมูล และเราเป็นผู้ประมวลผล ต้องให้ที่ปรึกษากฎหมายยืนยันและจัดทำข้อตกลง ฝั่งระบบต้องทำได้ 4 อย่าง

1. **Export** ข้อมูลทั้งบริษัท หรือของลูกค้าหนึ่งคน
2. **ลบลูกค้าหนึ่งคน** จากทุกช่องทาง รวม `rawEvent`, `commerceTurns.input`, `inboundEvents.payload`, รูปภาพ และ decision log โดยเก็บรายการเงินไว้แบบไม่ระบุตัวตน
3. **ปิดบริษัท:** ถอดช่องทาง → เปิดให้ export 30 วัน → ลบ งานลบต้องทำต่อจากเดิมได้ถ้าหยุดกลางทาง
4. **อายุข้อมูล** ต่อบริษัท วันนี้หลายตารางเก็บถาวร (F8)

---

## 16. การเฝ้าระวัง

ทุก log, metric และ error ต้องมี `companyId`, `channelId` และ `turnId`

| สัญญาณ | เตือนเมื่อ (ค่าเริ่มต้น ปรับหลังมีข้อมูลจริง) |
|---|---|
| **อายุของข้อความที่ยังไม่ตอบที่เก่าที่สุด แยกบริษัท** | เกิน 30 วินาทีนาน 2 นาที |
| จำนวน `DEAD` | มากกว่า 0 |
| ข้อความเข้าเทียบกับผลลัพธ์ (ตอบ + ส่งต่อ + ข้าม) แยกบริษัท | ไม่เท่ากันเกิน 5 นาที |
| Webhook ลายเซ็นไม่ผ่านของ channel ที่เคยใช้ได้ | ติดกัน 5 ครั้ง น่าจะเปลี่ยน secret แล้วลืมแก้ |
| สัดส่วน push ต่อ reply | เกิน 20% ใน 1 ชั่วโมง แปลว่าตอบช้าและกินโควตาลูกค้า |
| `lineDelivery` สถานะ `UNKNOWN` | มากกว่า 0 (วันนี้ไม่มีใครรู้, F9) |
| ช่องว่างของ worker | เหลือเฉพาะช่องสำรองเกิน 5 นาที = ต้องเพิ่ม worker |
| หน่วยความจำ Redis, connection ของ Postgres | เกิน 70% |
| เครดิตของบริษัท | ตามหัวข้อ 13 |
| Query ตารางของบริษัทที่ไม่มีบริษัท (`TenantScopeError`) | มากกว่า 0 = บั๊ก ต้องแก้ทันที |

หน้า platform ต้องเห็น: งานค้างต่อบริษัท, ช่องที่ใช้อยู่, ข้อความ `DEAD` พร้อมปุ่มทำใหม่ และปุ่มหยุดทีละบริษัทหรือทั้งระบบ

**สำรองและกู้คืน:** สำรองทั้งฐานพร้อมย้อนเวลาได้ (WAL) การกู้เฉพาะบริษัทเดียวทำโดยกู้ไปฐานชั่วคราวแล้วคัดเฉพาะ `companyId` นั้นกลับมา ต้องซ้อมจริงอย่างน้อย 1 ครั้งก่อนเปิดขาย

---

## 17. ลำดับงาน 8 เฟส

> **อ่านก่อนเริ่ม:** การ push ขึ้น `smart-fallback` จะ deploy และรัน migration บน production ทันที ([deploy.yml](../.github/workflows/deploy.yml)) ให้ทำงานใน branch แยก และลองทุก migration กับสำเนาข้อมูลจริงบนเครื่อง staging ก่อน merge

```mermaid
flowchart LR
  P0[0 ปิดช่องโหว่<br/>และเตรียม staging] --> P1[1 เพิ่มตาราง<br/>M1]
  P1 --> P2[2 ทุก query<br/>มีบริษัท M2 → M3]
  P2 --> P3[3 สิทธิ์<br/>และ endpoint]
  P3 --> P4[4 channel<br/>และคิวใหม่]
  P4 --> P5[5 cache ค่าตั้ง<br/>AI และเงิน]
  P5 --> G{ผ่านชุดทดสอบ<br/>2 บริษัท?}
  G -->|ผ่าน| P6[6 บริษัทนำร่อง]
  P6 --> P7[7 เปิดขาย]
```

### เฟส 0: ปิดช่องที่เปิดอยู่ และเตรียมสนาม

| # | งาน |
|---|---|
| 0.1 | ทำตารางแรกของหัวข้อ 15 ให้ครบ |
| 0.2 | สร้าง staging ที่มี OA ทดสอบ 2 ตัว และเพจทดสอบ 2 เพจ |
| 0.3 | รัน query ตรวจ production ในหัวข้อ 5.4 แล้วบันทึกผล |
| 0.4 | ทำชุดทดสอบ "เส้นทางเดิมของบริษัทเดียว" ให้ผ่านก่อน เพื่อใช้จับว่าเฟสถัดไปทำอะไรพัง |
| 0.5 | เปลี่ยน workflow ให้ migration บน production ต้องมีคนกดอนุมัติ |

**ผ่านเมื่อ:** staging รันได้ และรู้ผลของ query ทุกข้อ

### เฟส 1: เพิ่มตารางและคอลัมน์ (R1)

- M1, แก้ Prisma schema, สร้าง `TenantContext` และ Prisma extension ในโหมด **เตือนอย่างเดียว**
- ตรวจว่า M1 สร้างสมาชิกภาพให้ owner และ admin เดิมครบ และ admin เดิมได้ `grants` ตามหัวข้อ 4
- **ผ่านเมื่อ:** ระบบเดิมทำงานเหมือนเดิม และแถวใหม่ทุกแถวมี `companyId`
- **ถอยกลับ:** ใช้ image เก่า

### เฟส 2: ทุก query มีบริษัท (R2, R3)

- เปลี่ยน `tenantId` เป็น `companyId` ทุกจุด, แก้ SQL ดิบ 23 ไฟล์, แทน `getCompanyId()` 12 ไฟล์
- ปิดแถวคลังความรู้ที่ `tenantId` ไม่ตรง **ก่อน** ปล่อย R2
- R2 (M2) ใช้งานจนไม่มีคำเตือนจาก extension ติดต่อกัน 7 วัน แล้วเปลี่ยนเป็นโหมด throw และปล่อย R3 (M3)
- **ผ่านเมื่อ:** `grep` ไม่พบ `getCompanyId(`, `knowledgeScope(`, `aiSettingTenantId(` นอกโค้ดย้ายข้อมูล และชุดทดสอบภาษาไทยได้ผลเท่าเดิม
- **ถอยกลับ:** ก่อน R3 ใช้ image เก่า หลัง R3 ใช้ image ของ R2

### เฟส 3: สิทธิ์และ endpoint

- **ใน release เดียวกัน:** guard กลางแบบปฏิเสธไว้ก่อน + ย้าย endpoint ของ platform + เปิดใช้สมาชิกภาพ ห้ามแยก เพราะถ้าเปิดสมาชิกภาพก่อน owner ทุกบริษัทจะเรียก endpoint ของ platform ได้ (S-38 ถึง S-43, S-49)
- คำเชิญ, เลือกบริษัท, audit log, socket แยก room, แยก DTO บัญชีกับสมาชิกภาพ
- dashboard: ตัวเลือกบริษัท, ส่ง `X-Company-Id`, ล้าง cache ของหน้าจอทุกครั้งที่เปลี่ยนบริษัท, ซ่อนเมนูตามสิทธิ์
- **ผ่านเมื่อ:** ทุก endpoint มีประเภท และตารางสิทธิ์ในหัวข้อ 4 ผ่านครบทุกช่อง
- **ถอยกลับ:** ใช้ image ของเฟส 2 เพราะยังไม่ลบคอลัมน์ `role` เดิม

### เฟส 4: channel และคิวใหม่

- ส่ง `companyId` และ `channelId` ตั้งแต่ webhook ถึงปลายทาง, ลบ `forDeployment()`, เปลี่ยน OA เป็นแถวใหม่, `appClients`
- `inboundEvents`: `mirror` → `on` → ลบคิวเดิม
- แยก process `api`, `worker`, `jobs` และเปลี่ยนชื่อ Redis key
- **ผ่านเมื่อ:** ปิด Redis กลางการทดสอบแล้วไม่มีข้อความหาย และจำนวนเข้าเท่ากับจำนวนผลลัพธ์
- **ถอยกลับ:** เปลี่ยน `INBOX_DISPATCH` กลับเป็น `mirror`

### เฟส 5: cache, ค่าตั้ง, AI และเงินต่อบริษัท

- หัวข้อ 11, 12, 13 ทั้งหมด ยกเว้นแพ็กเกจ
- **ผ่านเมื่อ:** ยอดในบัญชีเครดิตตรงกับผลรวมรายการของแต่ละ wallet และไม่มีค่า env ที่เป็นของบริษัทเหลือในโค้ด

### เฟส 6: บริษัทนำร่อง

- ผ่านหัวข้อ 18 ครบ → เปิดบริษัทที่สองที่เป็นของเราเอง → ใช้งานจริง 2 สัปดาห์ → เปิดลูกค้าจริง 1 ราย
- load test ด้วยข้อความจำลอง 3 เท่าของพีคที่คาด
- **ถอยกลับ:** ระงับบริษัทนำร่อง บริษัทเดิมไม่กระทบ

### เฟส 7: เปิดขาย

- แพ็กเกจ, สมัครเอง (ยืนยันอีเมล, กันบอท, ลืมรหัสผ่าน), ชำระเงิน, export และลบข้อมูล, RLS, ซ้อมกู้คืน
- ลบของเก่า: คอลัมน์ `tenantId`, `role`/`aiEnabled`/`companyId` บนบัญชี, `processedLineWebhookEvent`, ตารางเก่า 2 ตัว

### ย้ายลูกค้าที่ติดตั้งแยกเข้ามารวม (หลังเฟส 6)

1. ให้ฐานของลูกค้านั้นผ่าน R3 ก่อน เพื่อให้ทุกแถวมี `companyId`
2. คัดลอกตามลำดับแม่ไปลูก id เป็น UUID จึงไม่ควรชนกัน แต่ให้สคริปต์ตรวจก่อนเขียน
3. บัญชีแอดมินที่อีเมลซ้ำกัน **ห้ามรวมอัตโนมัติ** ให้เจ้าของยืนยันก่อน แล้วค่อยเพิ่มสมาชิกภาพ
4. คัดลอกไฟล์ และเข้ารหัส token ใหม่ด้วยกุญแจของระบบรวม
5. หยุดบอทฝั่งเก่า → คัดลอกส่วนต่าง → เปลี่ยน webhook URL ใน LINE และ Meta → ทดสอบ → เปิดบอทฝั่งใหม่
6. เก็บฐานเก่าแบบอ่านอย่างเดียว 30 วัน

---

## 18. ชุดทดสอบก่อนเปิดบริษัทที่สอง

ใช้ Postgres และ Redis จริง ไม่ใช้ mock เพราะ branch `saas` ผ่านเทสต์ทั้งที่มีปัญหา 50 ข้อ เนื่องจากเป็น mock ทั้งหมด (S-35)

**ข้อมูลตั้งต้น:** บริษัท A และ B, LINE user เดียวกันอยู่ทั้งสองบริษัท, แอดมิน X เป็น owner ของ A และ agent ของ B, คลังความรู้คนละเรื่องแต่ใช้คำถามเดียวกัน

| # | ทดสอบ | ต้องได้ |
|---|---|---|
| 1 | ไล่ทุก endpoint ประเภทบริษัท: ใช้ token ของ A เรียก id ของ B | 404 ทุกเส้น และข้อมูล B ไม่เปลี่ยน |
| 2 | ไล่ทุก endpoint: สมาชิกแต่ละ role | ตรงตารางหัวข้อ 4 ทุกช่อง |
| 3 | endpoint ที่ไม่ประกาศประเภท | เทสต์ไม่ผ่าน |
| 4 | X สลับจาก A ไป B แล้วแก้คลังความรู้ | 403 เพราะเป็น agent ใน B |
| 5 | ถอด X ออกจาก B ขณะเปิดหน้าจออยู่ | คำขอถัดไปได้ 403 และ socket หลุด |
| 6 | ลูกค้าคนเดียวกันทัก OA ของ A และ B พร้อมกัน | ได้ 2 ห้อง ตอบด้วยคลังและ OA ของแต่ละบริษัท |
| 7 | Webhook ลายเซ็นถูกต้องของ A แต่ใส่ `lineUserId` หรือ `webhookEventId` ของ B | ไม่แตะข้อมูล B และข้อความจริงของ B ยังได้ตอบ |
| 8 | ส่งไป URL ของ A แต่ `destination` เป็นของ B | 401 |
| 9 | B เชื่อม OA ที่ A ใช้อยู่ | ถูกปฏิเสธ ไม่บอกชื่อ A |
| 10 | A เปลี่ยน OA แล้วกลับมา OA เดิม | ห้องเก่าอ่านได้ และกลับมาตอบได้ |
| 11 | ส่ง webhook เดิมซ้ำ 10 ครั้งพร้อมกัน | ตอบ 1 ครั้ง ตัดเงิน 1 ครั้ง |
| 12 | ปิด Redis ขณะมีข้อความเข้า | webhook ยังตอบ 200 และทุกข้อความได้คำตอบ |
| 13 | ปิด Postgres ขณะมีข้อความเข้า | ตอบ 503 ไม่ใช่ 200 |
| 14 | ฆ่า worker กลางการเรียก AI | อีกตัวทำต่อ ไม่ตอบซ้ำ ไม่ตัดเงินซ้ำ |
| 15 | A มี 600 ข้อความใน 1 นาที, B ทัก 1 ข้อความ | B เริ่มได้ทำภายใน 10 วินาที |
| 16 | ข้อความ 3 ข้อความติดกันในห้องเดียว worker หลายเครื่อง | ตอบตามลำดับ |
| 17 | A เครดิตหมด | A ส่งต่อเจ้าหน้าที่ B ตอบปกติ |
| 18 | A หยุดบอท, แบนลูกค้า, กด `clear-all` | B ไม่เปลี่ยน |
| 19 | แก้คลังความรู้ของ A ขณะมี 2 เครื่อง | ทั้งสองเครื่องใช้ของใหม่ภายในไม่กี่วินาที B ไม่โหลดใหม่ |
| 20 | แจ้งเตือนของ A | แอดมิน B ไม่ได้รับ |
| 21 | ค้นคลังของบริษัทที่มีข้อมูล 0.5% ของทั้งหมด | ผลเท่ากับการคำนวณทุกแถว |
| 22 | owner ของ A เรียก endpoint ของ platform ทุกเส้น | 403 |
| 23 | owner 2 คนถอดกันพร้อมกัน | เหลือ owner อย่างน้อย 1 คน |
| 24 | นำเข้าแชท A และ B พร้อมกัน | ไม่ปนกัน และแชทสดไม่ช้าลง |
| 25 | ลบบริษัท A | ข้อมูล, ไฟล์, Redis key ของ A หมด ข้อมูล B ครบ |
| 26 | ชุดทดสอบความแม่นยำภาษาไทย | ไม่แย่กว่าก่อนเริ่มเฟส 1 |

---

## 19. เรื่องที่ต้องให้เจ้าของระบบตัดสินใจ

ถ้าไม่มีคำตอบ จะใช้คอลัมน์ "ค่าที่เสนอ" ข้อ 1–3 ต้องได้คำตอบก่อนเริ่มเฟส 1

| # | คำถาม | ค่าที่เสนอ | ถ้าเลือกอีกทาง |
|---|---|---|---|
| 1 | เริ่มใหม่บนโค้ดปัจจุบัน หรือซ่อม branch `saas` | เริ่มใหม่ | ต้องแก้ 50 ข้อและรวมงาน 32 commits ที่ต่างกัน |
| 2 | ลูกค้าที่ติดตั้งแยกอยู่ จะย้ายเข้ามารวมไหม | อยู่แยกต่อ ใช้โค้ดเดียวกัน ย้ายเมื่อเฟส 6 นิ่ง | ย้ายก่อน = เสี่ยงกับลูกค้าจริงตั้งแต่ต้น |
| 3 | role 4 แบบพอไหม และ admin เดิมยังเชื่อมช่องทางกับขอเติมเงินได้ไหม | 4 แบบ + สิทธิ์เสริมรายคน · admin เดิมคงสิทธิ์ไว้ก่อน | ตัดทันที = ต้องแจ้งลูกค้าล่วงหน้า |
| 4 | บริษัทละกี่ OA และกี่เพจ | อย่างละ 1 | มากกว่า 1 ต้องมีตัวเลือก OA ในหลายหน้าจอ |
| 5 | สมัครเองได้ตั้งแต่แรกไหม | ช่วงแรก platform สร้างให้ | ต้องทำส่งอีเมล, กันบอท และกันใช้ฟรีซ้ำก่อน |
| 6 | เก็บเงินแบบไหน | เครดิตเติมล่วงหน้าเหมือนเดิม เพิ่มแพ็กเกจรายเดือนในเฟส 7 | รายเดือนตั้งแต่แรก = ต้องมีระบบชำระเงินก่อนเปิดขาย |
| 7 | เครดิตหมดแล้วให้บอทพูดอะไรกับลูกค้า | ไม่ส่งข้อความ แต่ส่งต่อเจ้าหน้าที่และแจ้งเตือน | ส่งข้อความคงที่ = ใช้โควตา push ถ้าตอบช้า |
| 8 | ข้อความที่ค้างเกิน 10 นาทีหลังระบบล่ม | ส่งต่อเจ้าหน้าที่ | ตอบย้อนหลัง = กินโควตา push ของลูกค้า |
| 9 | Facebook ใช้ app ของลูกค้าเอง หรือ app กลาง | ของลูกค้าเองก่อน และยื่น App Review ของ app กลางไปพร้อมกัน | app กลางทันที = ต้องรอ Meta อนุมัติ |

---

## 20. สิ่งที่ยังไม่ได้ตรวจ และแหล่งอ้างอิง

### ยังไม่ได้ตรวจ

- **Production:** จำนวนบริษัท, ขนาดตาราง, version ของ pgvector, ค่า env จริง ผมไม่ได้เปิด `.env` และไม่ได้ต่อฐานข้อมูลจริง
- **Dashboard (frontend)** ไม่อยู่ใน repo นี้ จึงไม่รู้ว่าหน้าจอไหนเรียก endpoint ใดบ้าง โดยเฉพาะเส้นที่จะถอดออก
- **โค้ดภายในบางส่วนอ่านแบบไล่ดู ไม่ได้อ่านทุกบรรทัด:** การค้นและตอบเรื่องสินค้า, service ของ rich menu และไฟล์ migration เก่า (รันครบทุกไฟล์ แต่อ่านละเอียดเฉพาะส่วนที่มี constraint)
- **ตัวจ่ายงาน** ทดสอบแค่ SQL กับงานจำลอง 30–90 ms ยังไม่ได้ต่อกับโค้ดจริงและ `TurnBurstService`
- **การจำลองคิว** ใช้เวลาตอบจากคลังของบริษัทเดียวผ่านช่องทาง App และไม่รวมเพดานของผู้ให้บริการ AI
- **Prisma กับ `CREATE INDEX CONCURRENTLY`** ยังไม่ได้ยืนยันว่ารันใน migration ได้ ต้องลองบน staging
- แผนที่ตรวจละเอียดแค่ไหนก็รับประกันไม่ได้ว่าไม่มีบั๊ก ชุดทดสอบในหัวข้อ 18 คือสิ่งที่ใช้ตัดสินว่าพร้อมเปิดบริษัทที่สองหรือยัง

### แหล่งอ้างอิง

- LINE: [Get user IDs][l1] · [Receive messages (webhook redelivery)][l2] · [429 และ rate limit][l3] · [Provider และ channel][l4]
- Messenger: [Platform overview][f1]
- BullMQ: [Groups (Pro)][b1] · [Going to production][b2]
- [pgvector 0.8.0][p1] · [Postgres Row Security][p2] · [Socket.IO Redis adapter][s1]
- เอกสารในโปรเจกต์: [debug-saas.md](debug-saas.md) · [multi-setting.md](multi-setting.md)

[l1]: https://developers.line.biz/en/docs/messaging-api/getting-user-ids/
[l2]: https://developers.line.biz/en/docs/messaging-api/receiving-messages/
[l3]: https://developers.line.biz/en/docs/messaging-api/preventing-http-429-errors/
[l4]: https://developers.line.biz/en/docs/line-developers-console/best-practices-for-provider-and-channel-management/
[f1]: https://developers.facebook.com/docs/messenger-platform/overview
[b1]: https://docs.bullmq.io/bullmq-pro/groups/concurrency
[b2]: https://docs.bullmq.io/guide/going-to-production
[p1]: https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/
[p2]: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
[s1]: https://socket.io/docs/v4/redis-adapter/

---

## ภาคผนวก ก: SQL ของ migration

ทดสอบแล้ว 2 แบบ: ฐานเปล่าที่รัน 67 migrations เดิมก่อน (แบบที่ CI ใช้) และฐานที่มีข้อมูลรูปแบบเก่า รวมถึงการ insert ด้วยรูปแบบของโค้ดเก่าระหว่าง M1–M2 และการพยายามเขียนข้ามบริษัท 7 แบบซึ่งถูกปฏิเสธครบ

ให้แยกเป็น 3 ไฟล์ migration คนละ release ตามหัวข้อ 5.4 ห้ามรวม

### M1: เพิ่มตารางและคอลัมน์ (R1)

```sql
SET lock_timeout = '5s';

-- 1) บริษัท บัญชี สมาชิกภาพ และช่องทาง
ALTER TABLE "company" ADD COLUMN "status" varchar(16) NOT NULL DEFAULT 'ACTIVE', ADD COLUMN "timezone" varchar(64) NOT NULL DEFAULT 'Asia/Bangkok', ADD COLUMN "deletedAt" timestamp(3);
ALTER TABLE "adminMember" ADD COLUMN "platformRole" varchar(16), ADD COLUMN "accountStatus" varchar(16) NOT NULL DEFAULT 'ACTIVE', ADD COLUMN "tokenVersion" int NOT NULL DEFAULT 0, ADD COLUMN "emailVerifiedAt" timestamp(3);

CREATE TABLE "companyMemberships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "companyId" uuid NOT NULL REFERENCES "company"("id") ON DELETE RESTRICT,
  "adminMemberId" uuid NOT NULL REFERENCES "adminMember"("id") ON DELETE RESTRICT,
  "role" varchar(16) NOT NULL CHECK ("role" IN ('owner','admin','agent','viewer')),
  "grants" text[] NOT NULL DEFAULT '{}', "revokes" text[] NOT NULL DEFAULT '{}',
  "aiEnabled" boolean NOT NULL DEFAULT false,
  "status" varchar(16) NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE','SUSPENDED','REMOVED')),
  "createdAt" timestamp(3) NOT NULL DEFAULT now(), "updatedAt" timestamp(3) NOT NULL DEFAULT now());
CREATE UNIQUE INDEX "companyMemberships_company_admin_key" ON "companyMemberships"("companyId","adminMemberId");
CREATE INDEX "companyMemberships_admin_idx" ON "companyMemberships"("adminMemberId","status");

ALTER TABLE "lineChannels" ADD COLUMN "connectionStatus" varchar(16) NOT NULL DEFAULT 'ACTIVE', ADD COLUMN "disconnectedAt" timestamp(3);
CREATE UNIQUE INDEX "lineChannels_id_companyId_key" ON "lineChannels"("id","companyId");
ALTER TABLE "facebookChannels" ADD COLUMN "connectionStatus" varchar(16) NOT NULL DEFAULT 'ACTIVE', ADD COLUMN "disconnectedAt" timestamp(3);
CREATE UNIQUE INDEX "facebookChannels_id_companyId_key" ON "facebookChannels"("id","companyId");

-- 2) กล่องรับข้อความ และตารางแบ่งคิว
CREATE TABLE "inboundEvents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "seq" bigint GENERATED ALWAYS AS IDENTITY,
  "companyId" uuid NOT NULL REFERENCES "company"("id") ON DELETE RESTRICT,
  "channelKind" varchar(16) NOT NULL,
  "channelId" uuid NOT NULL,
  "externalEventId" varchar(191) NOT NULL,
  "roomKey" varchar(191) NOT NULL,
  "payload" jsonb NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'RECEIVED' CHECK ("status" IN ('RECEIVED','READY','RETRY','PROCESSING','DONE','SKIPPED','DEAD')),
  "skipReason" varchar(32), "attempts" int NOT NULL DEFAULT 0,
  "occurredAt" timestamptz NOT NULL, "receivedAt" timestamptz NOT NULL DEFAULT now(), "availableAt" timestamptz NOT NULL DEFAULT now(),
  "startedAt" timestamptz, "finishedAt" timestamptz, "leaseOwner" varchar(64), "leaseUntil" timestamptz, "lastError" text);
CREATE UNIQUE INDEX "inboundEvents_channel_event_key" ON "inboundEvents"("channelId","externalEventId");
CREATE INDEX "inboundEvents_open_company_idx" ON "inboundEvents"("companyId","seq") WHERE "status" IN ('READY','RETRY','PROCESSING');
CREATE INDEX "inboundEvents_open_room_idx" ON "inboundEvents"("companyId","roomKey","seq") WHERE "status" IN ('READY','RETRY','PROCESSING');
CREATE INDEX "inboundEvents_received_idx" ON "inboundEvents"("roomKey","seq") WHERE "status" = 'RECEIVED';
CREATE INDEX "inboundEvents_purge_idx" ON "inboundEvents"("finishedAt") WHERE "status" IN ('DONE','SKIPPED');
CREATE TABLE "companyDispatch" (
  "companyId" uuid PRIMARY KEY REFERENCES "company"("id") ON DELETE CASCADE,
  "guaranteedSlots" int NOT NULL DEFAULT 2, "maxSlots" int NOT NULL DEFAULT 10,
  "lastServedAt" timestamptz, "paused" boolean NOT NULL DEFAULT false);

-- 3) ใส่ companyId ให้ 23 ตาราง โดยใช้บริษัทเดียวที่มีอยู่เป็นค่า default
--    Postgres ไม่ต้องเขียนตารางใหม่ และโค้ดเก่าที่ยังไม่รู้จักคอลัมน์นี้ได้ค่าถูกต้องเอง
DO $$ DECLARE c uuid; ch uuid; t text; n int; BEGIN
  SELECT count(*) INTO n FROM "company";
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly 1 company, found %', n; END IF;
  SELECT "id" INTO c FROM "company";
  SELECT "id" INTO ch FROM "lineChannels" WHERE "companyId" = c;
  IF ch IS NULL AND EXISTS (SELECT 1 FROM "lineMember") THEN
    RAISE EXCEPTION 'LINE members exist but no lineChannels row: connect the OA in the dashboard first';
  END IF;
  FOREACH t IN ARRAY ARRAY['aiSettings','answerPattern','microKnowledge','answerPatternVector','microKnowledgeVector','richMenuTemplate','richMenuReply',
    'lineMember','lineConversation','lineChatHistory','lineDelivery','processedLineWebhookEvent','lineFollowerSnapshots',
    'lineChatImportBatch','lineChatImportThread','chatTurnMessages','adminNotifications','adminChatRooms','adminChatMessages','adminChatRequests','member','payment','sysCategories'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN "companyId" uuid NOT NULL DEFAULT %L', t, c);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE RESTRICT NOT VALID', t, t || '_companyId_fkey');
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', t, t || '_companyId_fkey');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['lineMember','lineDelivery','lineFollowerSnapshots'] LOOP
    IF ch IS NULL THEN EXECUTE format('ALTER TABLE %I ADD COLUMN "lineChannelId" uuid NOT NULL', t);
    ELSE EXECUTE format('ALTER TABLE %I ADD COLUMN "lineChannelId" uuid NOT NULL DEFAULT %L', t, ch); END IF;
  END LOOP;
  INSERT INTO "companyDispatch" ("companyId") VALUES (c);
  UPDATE "adminMember" SET "platformRole" = 'dev' WHERE "role"::text = 'dev';
  INSERT INTO "companyMemberships" ("companyId", "adminMemberId", "role", "aiEnabled", "grants")
    SELECT c, "id", "role"::text, "aiEnabled",
           CASE WHEN "role"::text = 'admin' THEN ARRAY['channel.write', 'bill.topup'] ELSE '{}'::text[] END FROM "adminMember" WHERE "role"::text IN ('owner', 'admin');
END $$;
```

### M2: unique, index และ FK คู่ (R2)

```sql
SET lock_timeout = '5s';

-- 1) unique ใหม่ (ของเก่ายังอยู่ โค้ดเก่าจึงยังทำงานได้)
CREATE UNIQUE INDEX "lineMember_channel_user_key" ON "lineMember"("lineChannelId","lineUserId");
CREATE UNIQUE INDEX "lineMember_id_companyId_key" ON "lineMember"("id","companyId");
CREATE UNIQUE INDEX "lineConversation_id_companyId_key" ON "lineConversation"("id","companyId");
CREATE UNIQUE INDEX "lineChatHistory_company_message_key" ON "lineChatHistory"("companyId","lineMessageId");
CREATE UNIQUE INDEX "lineChatHistory_company_import_key" ON "lineChatHistory"("companyId","importKey") WHERE "importKey" IS NOT NULL;
CREATE UNIQUE INDEX "lineDelivery_company_key_key" ON "lineDelivery"("companyId","key");
CREATE UNIQUE INDEX "lineFollowerSnapshots_channel_date_key" ON "lineFollowerSnapshots"("lineChannelId","date");
CREATE UNIQUE INDEX "lineChatImportBatch_id_companyId_key" ON "lineChatImportBatch"("id","companyId");
CREATE UNIQUE INDEX "answerPattern_id_companyId_key" ON "answerPattern"("id","companyId");
CREATE UNIQUE INDEX "microKnowledge_id_companyId_key" ON "microKnowledge"("id","companyId");
CREATE UNIQUE INDEX "adminChatRequests_company_request_key" ON "adminChatRequests"("companyId","clientRequestId");
CREATE UNIQUE INDEX "richMenuTemplate_company_line_key" ON "richMenuTemplate"("companyId","lineRichMenuId");
CREATE UNIQUE INDEX "adminChatRooms_id_companyId_key" ON "adminChatRooms"("id","companyId");
CREATE UNIQUE INDEX "channelContacts_id_companyId_key" ON "channelContacts"("id","companyId");
CREATE UNIQUE INDEX "channelConversations_id_companyId_key" ON "channelConversations"("id","companyId");
CREATE UNIQUE INDEX "member_uuid_companyId_key" ON "member"("uuid","companyId");
CREATE UNIQUE INDEX "member_company_username_key" ON "member"("companyId","username");
CREATE UNIQUE INDEX "member_company_phone_key" ON "member"("companyId","phone");
CREATE UNIQUE INDEX "member_company_banknumber_key" ON "member"("companyId","banknumber");
CREATE UNIQUE INDEX "sysCategories_company_name_key" ON "sysCategories"("companyId","name");
CREATE UNIQUE INDEX "richMenuReply_company_key_key" ON "richMenuReply"("companyId","key");
CREATE UNIQUE INDEX "lineChannels_company_active_key" ON "lineChannels"("companyId") WHERE "connectionStatus"='ACTIVE';
CREATE UNIQUE INDEX "lineChannels_bot_active_key" ON "lineChannels"("botUserId") WHERE "connectionStatus"='ACTIVE';
CREATE UNIQUE INDEX "lineChannels_company_bot_key" ON "lineChannels"("companyId","botUserId");
CREATE UNIQUE INDEX "facebookChannels_company_active_key" ON "facebookChannels"("companyId") WHERE "connectionStatus"='ACTIVE';
CREATE UNIQUE INDEX "facebookChannels_page_active_key" ON "facebookChannels"("pageId") WHERE "connectionStatus"='ACTIVE';
CREATE UNIQUE INDEX "facebookChannels_company_page_key" ON "facebookChannels"("companyId","pageId");

-- 2) index สำหรับหน้าที่กรองตามบริษัท
CREATE INDEX "lineConversation_company_last_idx" ON "lineConversation"("companyId","lastMessageAt" DESC);
CREATE INDEX "lineChatHistory_company_created_idx" ON "lineChatHistory"("companyId","createdAt");
CREATE INDEX "adminNotifications_company_read_idx" ON "adminNotifications"("companyId","isRead","createdAt" DESC);
CREATE INDEX "answerPattern_company_active_idx" ON "answerPattern"("companyId","active");
CREATE INDEX "microKnowledge_company_active_idx" ON "microKnowledge"("companyId","active");
CREATE INDEX "aiSettings_company_active_idx" ON "aiSettings"("companyId","active","updatedAt" DESC);
CREATE INDEX "answerPatternVector_company_idx" ON "answerPatternVector"("companyId") WHERE "active";
CREATE INDEX "microKnowledgeVector_company_idx" ON "microKnowledgeVector"("companyId") WHERE "active";

-- 3) foreign key แบบคู่ (id, companyId): ฐานข้อมูลปฏิเสธเองเมื่อข้อมูลข้ามบริษัท
ALTER TABLE "payment" ADD CONSTRAINT "payment_member_fkey" FOREIGN KEY ("companyId","username") REFERENCES "member"("companyId","username") ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "lineMember" ADD CONSTRAINT "lineMember_channel_company_fkey" FOREIGN KEY ("lineChannelId","companyId") REFERENCES "lineChannels"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "lineConversation" DROP CONSTRAINT "LineConversation_lineMemberId_fkey", ADD CONSTRAINT "lineConversation_member_company_fkey" FOREIGN KEY ("lineMemberId","companyId") REFERENCES "lineMember"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "lineChatHistory" DROP CONSTRAINT "LineChatHistory_conversationId_fkey", ADD CONSTRAINT "lineChatHistory_conversation_company_fkey" FOREIGN KEY ("conversationId","companyId") REFERENCES "lineConversation"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "lineChatHistory" DROP CONSTRAINT "LineChatHistory_lineMemberId_fkey", ADD CONSTRAINT "lineChatHistory_member_company_fkey" FOREIGN KEY ("lineMemberId","companyId") REFERENCES "lineMember"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "lineChatImportThread" DROP CONSTRAINT "lineChatImportThread_batchId_fkey", ADD CONSTRAINT "lineChatImportThread_batch_company_fkey" FOREIGN KEY ("batchId","companyId") REFERENCES "lineChatImportBatch"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "answerPatternVector" DROP CONSTRAINT "AnswerPatternVector_answerPatternId_fkey", ADD CONSTRAINT "answerPatternVector_pattern_company_fkey" FOREIGN KEY ("answerPatternId","companyId") REFERENCES "answerPattern"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "microKnowledgeVector" DROP CONSTRAINT "microKnowledgeVector_microKnowledgeId_fkey", ADD CONSTRAINT "microKnowledgeVector_micro_company_fkey" FOREIGN KEY ("microKnowledgeId","companyId") REFERENCES "microKnowledge"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "adminChatMessages" DROP CONSTRAINT "admin_chat_messages_roomId_fkey", ADD CONSTRAINT "adminChatMessages_room_company_fkey" FOREIGN KEY ("roomId","companyId") REFERENCES "adminChatRooms"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "channelConversations" DROP CONSTRAINT "channelConversations_contactId_fkey", ADD CONSTRAINT "channelConversations_contact_company_fkey" FOREIGN KEY ("contactId","companyId") REFERENCES "channelContacts"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "channelMessages" DROP CONSTRAINT "channelMessages_conversationId_fkey", ADD CONSTRAINT "channelMessages_conversation_company_fkey" FOREIGN KEY ("conversationId","companyId") REFERENCES "channelConversations"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "channelMessages" DROP CONSTRAINT "channelMessages_contactId_fkey", ADD CONSTRAINT "channelMessages_contact_company_fkey" FOREIGN KEY ("contactId","companyId") REFERENCES "channelContacts"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "appGuestSessions" DROP CONSTRAINT "appGuestSessions_contactId_fkey", ADD CONSTRAINT "appGuestSessions_contact_company_fkey" FOREIGN KEY ("contactId","companyId") REFERENCES "channelContacts"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "commerceTurns" DROP CONSTRAINT "commerceTurns_conversationId_fkey", ADD CONSTRAINT "commerceTurns_conversation_company_fkey" FOREIGN KEY ("conversationId","companyId") REFERENCES "lineConversation"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "creditReservation" DROP CONSTRAINT "CreditReservation_walletId_fkey", ADD CONSTRAINT "creditReservation_wallet_company_fkey" FOREIGN KEY ("walletId","companyId") REFERENCES "creditWallets"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "adminChatRequests" DROP CONSTRAINT "adminChatRequests_roomId_fkey", ADD CONSTRAINT "adminChatRequests_room_company_fkey" FOREIGN KEY ("roomId","companyId") REFERENCES "adminChatRooms"("id","companyId") ON DELETE CASCADE NOT VALID;
ALTER TABLE "commerceTurns" DROP CONSTRAINT "commerceTurns_lineMemberId_fkey", ADD CONSTRAINT "commerceTurns_member_company_fkey" FOREIGN KEY ("lineMemberId","companyId") REFERENCES "lineMember"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "commerceTurns" DROP CONSTRAINT "commerceTurns_channelConversationId_fkey", ADD CONSTRAINT "commerceTurns_room_company_fkey" FOREIGN KEY ("channelConversationId","companyId") REFERENCES "channelConversations"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "customers" DROP CONSTRAINT "customers_memberId_fkey", ADD CONSTRAINT "customers_member_company_fkey" FOREIGN KEY ("memberId","companyId") REFERENCES "member"("uuid","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "lineMember" DROP CONSTRAINT "lineMember_customerId_fkey", ADD CONSTRAINT "lineMember_customer_company_fkey" FOREIGN KEY ("customerId","companyId") REFERENCES "customers"("id","companyId") ON DELETE RESTRICT NOT VALID;
ALTER TABLE "channelContacts" DROP CONSTRAINT "channelContacts_customerId_fkey", ADD CONSTRAINT "channelContacts_customer_company_fkey" FOREIGN KEY ("customerId","companyId") REFERENCES "customers"("id","companyId") ON DELETE RESTRICT NOT VALID;
-- ตรวจข้อมูลเดิมให้ครบ ยกเว้น lineMember_memberId_fkey ซึ่งวันนี้ยัง NOT VALID อยู่ (ตรวจแถวกำพร้าก่อนด้วยมือ)
DO $$ DECLARE r record; BEGIN FOR r IN SELECT conrelid::regclass t, conname FROM pg_constraint WHERE contype='f' AND NOT convalidated AND conname <> 'lineMember_memberId_fkey' LOOP EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.t, r.conname); END LOOP; END $$;
```

### M3: ถอดของเก่า (R3)

```sql
SET lock_timeout = '5s';

-- 1) ถอด unique เก่าที่ใช้ร่วมกันทั้งระบบ
ALTER TABLE "payment" DROP CONSTRAINT "Payment_username_fkey";
DROP INDEX "LineMember_lineUserId_key","LineChatHistory_lineMessageId_key","lineChatHistory_importKey_key","LineDelivery_key_key","lineFollowerSnapshots_date_key",
  "Member_username_key","Member_phone_key","Member_banknumber_key","sys_categories_name_key","richMenuReply_key_unscoped_key","richMenuReply_tenantId_key_key","richMenuTemplate_lineRichMenuId_key","adminChatRequests_clientRequestId_key",
  "lineChannels_companyId_key","lineChannels_botUserId_key","facebookChannels_companyId_key","facebookChannels_pageId_key";

-- 2) ถอดค่า default: จากนี้โค้ดที่ลืมส่ง companyId จะ error ทันที
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['aiSettings','answerPattern','microKnowledge','answerPatternVector','microKnowledgeVector','richMenuTemplate','richMenuReply',
    'lineMember','lineConversation','lineChatHistory','lineDelivery','processedLineWebhookEvent','lineFollowerSnapshots',
    'lineChatImportBatch','lineChatImportThread','chatTurnMessages','adminNotifications','adminChatRooms','adminChatMessages','adminChatRequests','member','payment','sysCategories'] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "companyId" DROP DEFAULT', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['lineMember','lineDelivery','lineFollowerSnapshots'] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "lineChannelId" DROP DEFAULT', t);
  END LOOP;
END $$;
```

---

## ภาคผนวก ข: SQL ของตัวจ่ายงาน

### ขั้นรับเข้า

หยิบทีละแถว แล้วบันทึกข้อความลงห้อง, ตรวจแบนและลิมิต และเปลี่ยนสถานะเป็น `READY` หรือ `SKIPPED` ใน transaction เดียวกัน

```sql
SELECT c."id",c."roomKey",c."companyId" FROM "inboundEvents" c WHERE c."status"='RECEIVED' AND c."availableAt"<=now()
 AND NOT EXISTS (SELECT 1 FROM "inboundEvents" p WHERE p."roomKey"=c."roomKey" AND p."status"='RECEIVED' AND p."seq"<c."seq")
ORDER BY c."seq" LIMIT 1 FOR UPDATE SKIP LOCKED;
```

### ขั้นตอบ

ทั้งสองคำสั่งอยู่ใน transaction เดียวกัน ระดับ `READ COMMITTED` ถ้าคำสั่งแรกไม่ได้แถว แปลว่าไม่มีงานหรือ worker อื่นกำลังหยิบอยู่ ให้รอสั้นๆ แล้วลองใหม่ ห้ามเรียก AI หรือ LINE ใน transaction นี้

```sql
-- $1 = จำนวนช่องรวมทั้งระบบ, $2 = ช่องสำรอง
WITH load AS (SELECT "companyId",count(*)::int n FROM "inboundEvents" WHERE "status"='PROCESSING' AND "leaseUntil">now() GROUP BY 1),
 total AS (SELECT coalesce(sum(n),0)::int n FROM load)
SELECT d."companyId",d."maxSlots",d."guaranteedSlots" FROM "companyDispatch" d LEFT JOIN load l ON l."companyId"=d."companyId" CROSS JOIN total t
WHERE NOT d."paused" AND (coalesce(l.n,0)<d."guaranteedSlots" OR (coalesce(l.n,0)<d."maxSlots" AND t.n<$1::int-$2::int))
 AND EXISTS (SELECT 1 FROM "inboundEvents" c WHERE c."companyId"=d."companyId" AND c."status" IN ('READY','RETRY','PROCESSING')
   AND ((c."status" IN ('READY','RETRY') AND c."availableAt"<=now()) OR (c."status"='PROCESSING' AND c."leaseUntil"<=now()))
   AND NOT EXISTS (SELECT 1 FROM "inboundEvents" p WHERE p."companyId"=c."companyId" AND p."roomKey"=c."roomKey" AND p."seq"<c."seq" AND p."status" IN ('READY','RETRY','PROCESSING')))
ORDER BY coalesce(l.n,0), d."lastServedAt" NULLS FIRST LIMIT 1 FOR UPDATE OF d SKIP LOCKED;

-- $1 = companyId, $2 = ชื่อ worker, $3 = maxSlots, $4 = อายุ lease (วินาที), $5 = guaranteedSlots, $6 = ช่องรวม − ช่องสำรอง
UPDATE "inboundEvents" e SET "status"='PROCESSING',"leaseOwner"=$2,"leaseUntil"=now()+make_interval(secs=>$4),"attempts"="attempts"+1,"startedAt"=coalesce("startedAt",now())
WHERE e."id"=(SELECT c."id" FROM "inboundEvents" c WHERE c."companyId"=$1 AND c."status" IN ('READY','RETRY','PROCESSING')
   AND ((c."status" IN ('READY','RETRY') AND c."availableAt"<=now()) OR (c."status"='PROCESSING' AND c."leaseUntil"<=now()))
   AND NOT EXISTS (SELECT 1 FROM "inboundEvents" p WHERE p."companyId"=c."companyId" AND p."roomKey"=c."roomKey" AND p."seq"<c."seq" AND p."status" IN ('READY','RETRY','PROCESSING'))
   ORDER BY c."seq" LIMIT 1)
 AND (SELECT (count(*) FILTER (WHERE x."companyId"=$1))<$5::int OR ((count(*) FILTER (WHERE x."companyId"=$1))<$3::int AND count(*)<$6::int)
      FROM "inboundEvents" x WHERE x."status"='PROCESSING' AND x."leaseUntil">now())
RETURNING e."id",e."companyId",e."roomKey",e."seq",e."attempts";

UPDATE "companyDispatch" SET "lastServedAt" = clock_timestamp() WHERE "companyId" = $1;
```

- ระหว่างทำงานให้ต่ออายุ lease ทุก 30 วินาที และทุกครั้งที่บันทึกผลต้องมีเงื่อนไข `"leaseOwner" = <worker นี้>` ถ้าได้ 0 แถวแปลว่าเสียงานไปแล้ว ห้ามส่งคำตอบ
- `attempts` เพิ่มทุกครั้งที่หยิบ เมื่อคืนช่องเพราะลูกค้ายังพิมพ์อยู่ต้องลดกลับ 1 ไม่เช่นนั้นลูกค้าที่พิมพ์นานจะถูกนับเป็นงานล้มเหลว
- SQL นี้ไม่จำกัดจำนวนครั้ง หลังหยิบได้แล้ว worker ต้องตรวจเองว่า `attempts > 5` ให้ปิดเป็น `DEAD` และส่งต่อเจ้าหน้าที่ทันที ไม่เช่นนั้นข้อความที่ทำให้ worker ล่มจะถูกหยิบซ้ำไม่รู้จบ และขวางทั้งห้อง
- ใช้ตัวเช็กงาน 1 ตัวต่อ process แล้วแจกให้ช่องที่ว่าง ไม่ใช่ให้ทุกช่องเช็กเอง
- การบังคับ `companyId` เริ่มหลังหยิบงานได้แล้ว คำสั่งนี้เป็นหนึ่งในไม่กี่จุดที่อ่านข้ามบริษัทได้โดยตั้งใจ

---

## ภาคผนวก ค: ปัญหา S-01 ถึง S-50 ปิดที่ไหน

"ไม่มีสองโหมด" หมายถึงปัญหานั้นเกิดจากโหมด `IS_SAAS=false` ซึ่งแผนนี้ไม่มี

| ข้อ | ปิดด้วย | เฟส |
|---|---|---|
| S-01 สิทธิ์ไม่อ่านสมาชิกภาพ | guard กลาง หัวข้อ 4 | 3 |
| S-02, S-03, S-04, S-44 | ไม่มีสองโหมด + `companyId` ห้ามว่าง | 1–2 |
| S-05 rich menu ไม่แยกบริษัท | unique `(companyId, key)` | 2 |
| S-06 เปิดแพ็กเกจเสียเงินฟรี | เปลี่ยนได้เฉพาะ platform หรือระบบชำระเงิน หัวข้อ 13 | 7 |
| S-07 ยึดลูกค้าบริษัทอื่น | unique `(lineChannelId, lineUserId)` | 2 |
| S-08 `findFirst()` บริษัท | ลบ `getCompanyId()` | 2 |
| S-09 นำเข้าแชท | `companyId` + FK คู่ | 2 |
| S-10 ลิมิตรับเข้าลดลง | บันทึกก่อน จำกัดทีหลัง หัวข้อ 9 | 4 |
| S-11 unique ทั้งระบบที่เหลือ | M2 และ M3 | 2 |
| S-12 แย่งคำเชิญ | ต้องมี token จากลิงก์ | 3 |
| S-13 owner ได้ 403 | สิทธิ์ `channel.write` | 3 |
| S-14 ไม่บังคับแพ็กเกจและการระงับ | guard ตรวจสถานะบริษัท (เฟส 3), แพ็กเกจ (เฟส 7) | 3, 7 |
| S-15 ไม่ตรวจสถานะบัญชี | `accountStatus`, `tokenVersion` | 3 |
| S-16 เมนูไม่ถูกบังคับ | สิทธิ์ประกาศที่ endpoint ทุกเส้น | 3 |
| S-17 CORS ของ widget | `appClients.allowedOrigins` | 4 |
| S-18 ปิดช่องทางแล้วไม่มีผล | ตรวจ `connectionStatus`, `aiPaused` ก่อนรับและก่อนตอบ | 4 |
| S-19 ลบคนแล้วบัญชีหายทั้งบัญชี | นำออกจากสมาชิกภาพเท่านั้น | 3 |
| S-20 คลังความรู้โผล่หลังย้าย | ปิดแถวที่ `tenantId` ไม่ตรงก่อน R2 | 2 |
| S-21 รหัสผ่านสมาชิก | ลิงก์ตั้งรหัสครั้งเดียว | 0 |
| S-22 ไม่รู้บริษัทแล้วค้นทั้งระบบ | `TenantContext` + extension ที่ throw | 1–2 |
| S-23, S-24 แบนและลิมิตรวมกัน | key ต่อบริษัท + ค่าตั้งต่อบริษัท | 4–5 |
| S-25 ลำดับข้อความ | ฐานข้อมูลคุมลำดับต่อห้อง | 4 |
| S-26, S-45 บริษัทเดียวทำทุกคนช้า | ตัวจ่ายงานแบบแบ่งเท่ากัน | 4 |
| S-27 ราคาพิเศษไม่ถูกใช้ | แพ็กเกจ | 7 |
| S-28 dev ยืนยันเติมเงินไม่ได้ | endpoint ของ platform ไม่ต้องส่งบริษัท | 3 |
| S-29 index สินค้าไม่แบ่ง | วนทีละบริษัท | 5 |
| S-30 socket หลายเครื่อง | room ต่อบริษัท (เฟส 3), Redis adapter (เฟส 4) | 3–4 |
| S-31 ใช้ `tenantId` ผิดตัว | เลิกใช้ `tenantId` | 2 |
| S-32 สมัครไม่จำกัด | ยังไม่เปิดสมัครเองจนเฟส 7 | 7 |
| S-33, S-34 cache ไม่ล้าง, ใช้ session ข้าม key | แจ้งล้างทุกเครื่อง + ตรวจ session กับ key | 4–5 |
| S-35 เทสต์เป็น mock | หัวข้อ 18 ใช้ฐานข้อมูลจริง | ทุกเฟส |
| S-36 ค้น vector ได้ไม่ครบ | `hnsw.iterative_scan` หรือคำนวณตรง | 5 |
| S-37 ทดลองคุยไม่แยกบริษัท | key และ `turnId` รวมบริษัท | 4–5 |
| S-38 ถึง S-43 owner แก้ของกลางได้ | แยก endpoint platform ใน release เดียวกับสมาชิกภาพ | 3 |
| S-46 ลิมิต AI ร่วมกัน | ลิมิตต่อบริษัท และรอแทนการใช้คำตอบสำรอง | 4–5 |
| S-47 migration ล็อกตาราง | ค่า default + 3 release + `lock_timeout` | 1–2 |
| S-48 สร้างบัญชีลอย | แทนด้วยคำเชิญ | 3 |
| S-49 คืนเครดิตให้ตัวเอง | endpoint ของ platform | 3 |
| S-50 ประเภทธุรกิจไม่มี preset | ปฏิเสธตอนเลือก | 3 |
