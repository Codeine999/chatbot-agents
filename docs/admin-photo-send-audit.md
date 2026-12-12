# Audit: แอดมินส่งรูปในห้องแชทไม่ได้ (LINE / Facebook)

วันที่ตรวจ: 2026-12-01
ขอบเขต: เฉพาะเส้นทางที่ใช้งานจริงบน production (backend `understanding` @ `6d986c1`, dashboard `keela-agent.online`)

## อาการ

ลูกค้าแจ้งว่า "ส่งรูปไม่ได้" ยังไม่มีข้อความ error หรือภาพหน้าจอจากลูกค้า

## สิ่งที่ตรวจและผล

| # | ตรวจอะไร | วิธี | ผล |
|---|---|---|---|
| 1 | backend บน production มี endpoint ส่งรูปหรือยัง | `POST` โดยไม่ login ไปที่ route รูป เทียบกับ route ที่ไม่มีอยู่ | `/api/line/conversations/:id/images`, `/api/conversations/:id/images`, `/api/admin/channels/facebook/conversations/:id/images` ตอบ **401** ส่วน route ที่ไม่มีอยู่ตอบ 404 แปลว่า **deploy แล้ว** |
| 2 | dashboard บน production มีปุ่มส่งรูปหรือยัง | โหลด bundle จาก `https://keela-agent.online` แล้วค้น | มี `sendImage` ทั้ง LINE และ Messenger, มี `clientRequestId`, มี `"Content-Type": void 0` และ timeout 60s **เชื่อมแล้ว** |
| 3 | role ไหนส่งรูปได้ | อ่าน `@AdminGuard()` และ `AdminRolesGuard` | route รูปใช้ `@AdminGuard()` แบบไม่ระบุ role จึงผ่านได้ **ทุก role (dev, owner, admin)** หน้าบ้านก็ไม่ได้ซ่อนปุ่มตาม role role ที่ถูกจำกัดใน inbox มีแค่ `GET /api/line/webhooks/failed` (dev, owner) **role ไม่ใช่สาเหตุ** |
| 4 | axios ส่ง multipart ถูกไหม | รัน axios 1.18 ด้วย config เดียวกับ dashboard และอ่าน `resolveConfig.js` | body ยังเป็น FormData และใน browser axios ลบ Content-Type ทิ้งให้ browser ใส่ boundary เอง **ถูกต้อง** |
| 5 | backend รับฟอร์มจริงของหน้าบ้านได้ไหม | ใช้ Fastify + `@fastify/multipart` จริง ส่ง `clientRequestId` ตามด้วย `image` | parse ผ่าน **ถูกต้อง** |
| 6 | ย่อรูป อัปโหลด R2 และเปิด URL public ได้ไหม | อัปโหลดรูปทดสอบไป R2 จริงด้วย `.env` ในเครื่อง แล้ว GET URL แบบที่ LINE/Facebook ทำ จากนั้นลบไฟล์ทิ้ง | ได้ 200 `image/jpeg` ทั้งรูปเต็มและ preview **ใช้ได้ (เฉพาะ config ในเครื่อง)** |
| 7 | proxy หน้า API ยอมให้ไฟล์ใหญ่แค่ไหน | `POST` multipart โดยไม่ login ด้วยขนาด 0.5–30MB | ≤20.4MB ถึงแอป (401) แต่ ≥25MB ถูก proxy ตอบ **413 เป็นหน้า HTML** ก่อนถึงแอป (น่าจะเป็น nginx `client_max_body_size 20m` ที่อยู่หลัง Cloudflare) |
| 8 | dashboard production จำกัดขนาดเท่าไร | ค้นใน bundle | `5*1024*1024` คือ **5MB** |

## สาเหตุ (เรียงตามน้ำหนักหลักฐาน)

ยังยืนยันไม่ได้ 100% เพราะไม่มี log production และไม่รู้ว่าลูกค้าเห็นข้อความอะไร สิ่งที่ตัดออกได้แล้วคือ code ไม่ได้ deploy, หน้าบ้านไม่ได้เชื่อม, role และวิธีส่ง multipart

1. **รูปใหญ่เกิน 5MB (น่าจะเป็นมากที่สุด)**
   - dashboard production ตัดรูปที่เกิน 5MB ตั้งแต่ก่อนอัปโหลด แล้วขึ้น toast "รูปต้องมีขนาดไม่เกิน 5MB"
   - รูปจากมือถือรุ่นใหม่ 12–48MP มักใหญ่ 3–15MB จึงส่งไม่ได้เป็นส่วนใหญ่
   - วิธียืนยัน: ถามลูกค้าว่าเห็นข้อความนี้ไหม หรือลองส่งรูปเล็กกว่า 1MB
2. **LINE ไม่รับ push แต่หน้าบ้านไม่แจ้ง**
   - เมื่อ push ล้มเหลว backend ยังตอบ 200 พร้อม `sentStatus: failed`, `pending` หรือ `unknown`
   - dashboard production ไม่มี toast กรณีนี้ แสดงแค่ "· failed" ตัวเล็กใต้รูป
   - สาเหตุที่พบบ่อยคือโควต้า push ของ LINE OA เต็ม ซึ่งข้อความตัวอักษรของแอดมินจะส่งไม่ได้ด้วย
   - วิธียืนยัน: ดู `lineDelivery.status` และ `lastError` ของแถวที่ key ขึ้นต้นด้วย `admin:` บน production และดูโควต้า push ในหน้า usage
3. **config storage บน VPS ไม่ใช่ R2 แบบ public**
   - ถ้า `STORAGE_DRIVER` ไม่ใช่ `r2` หรือไม่มี `R2_PUBLIC_URL` endpoint จะตอบ 503 "Sending images needs public https storage…"
   - ถ้า R2 credential หรือ bucket ผิด จะตอบ 502
   - dashboard production แสดงข้อความ backend เป็นภาษาอังกฤษ
   - วิธียืนยัน: ดู env ของ `core-api` บน VPS หรือ log `docker compose logs core-api`
4. **Facebook: ลูกค้าไม่ได้ทักมาเกิน 24 ชั่วโมง**
   - backend ตอบ 400 "Message was not delivered (OUTSIDE_REPLY_WINDOW)"
   - กรณีนี้ข้อความตัวอักษรก็ส่งไม่ได้เหมือนกัน

## ช่องโหว่และความเสี่ยงที่พบระหว่างตรวจ

- รูปที่แอดมินส่งเก็บแบบ public ถาวรบน `r2.dev` ชื่อไฟล์เดาไม่ได้ แต่ไม่มี retention ถ้ารูปมีข้อมูลส่วนตัว ใครได้ลิงก์ก็เปิดได้
- Cloudflare บอกว่า `r2.dev` ถูกจำกัด rate และไม่แนะนำใช้กับ production ถ้าใช้งานเยอะ LINE/Facebook อาจโหลดรูปไม่ได้ ควรผูก custom domain กับ public bucket
- multipart parser เดิมตอบ 400 "Invalid multipart…" เมื่อไฟล์ใหญ่เกิน ทำให้ผู้ใช้ไม่รู้สาเหตุ (แก้แล้วใน working tree ตามหัวข้อถัดไป)

## การแก้ (อยู่ใน working tree ยังไม่ commit)

- ขยายขนาดรูปเป็น 50MB ทั้ง backend และหน้าบ้าน (backend ย่อรูปเหลือ ≤2048px ก่อนส่ง)
- **ต้องขยาย proxy ด้วย** (เช่น nginx `client_max_body_size 51m;` หรือมากกว่า) ไม่อย่างนั้นรูปที่ใหญ่กว่า ~20MB จะถูก proxy ตอบ 413 ที่ไม่มี CORS header browser จะมองเป็น network error หน้าบ้านจะขึ้น "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" แทนข้อความว่าไฟล์ใหญ่
- ไฟล์เกิน limit ได้ 413 พร้อมขนาดสูงสุด, รูปเกิน 40MP ได้ 413, ไฟล์เสียได้ 400 ที่บอกสาเหตุ
- หน้าบ้านแปลง error ทุกแบบเป็นภาษาไทย และแจ้ง `sentStatus` failed/unknown/pending ของ LINE
- เรื่อง role ไม่ต้องแก้ ทุก role ส่งได้อยู่แล้ว
