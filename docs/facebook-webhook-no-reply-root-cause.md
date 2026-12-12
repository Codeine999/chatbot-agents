# Facebook webhook ได้ 200 แต่ข้อความไม่เข้าระบบ (1 ธ.ค. 2026, DB ในเครื่อง)

## อาการ

ngrok แสดง `POST /api/channels/facebook/webhooks/<channelKey>` เป็น `200 OK` แต่ไม่มีข้อความใน DB ไม่มีคำตอบกลับ และ terminal ของ backend ไม่มี error

ที่ควรเป็น: เก็บข้อความใน `channelMessages` แล้วบอตตอบหรือส่งต่อแอดมิน

## สาเหตุ

โค้ดและ Prisma client มีคอลัมน์ `channelMessages.mediaUrl` แล้ว แต่ DB ในเครื่องยังไม่ได้รัน migration `20261130000000_channel_message_media_url`

`nest start --watch` (เริ่ม 00:54) build โค้ดใหม่ จากนั้นทุกการ insert ลง `channelMessages` ล้ม รวมถึงข้อความตัวอักษร และแชนแนล APP ก็ใช้ insert ที่ต้องมีคอลัมน์นี้เหมือนกัน (จากการอ่านโค้ด ยังไม่ได้ลองยิง)

ทำไมดูเหมือนไม่เข้า backend:

1. `ChannelIngressService.receive` ตรวจ signature, parse, ใส่คิว แล้วตอบ 200 ทันที โดยไม่แตะ `channelMessages`
2. worker มาล้มทีหลังตอน insert
3. `ChannelEventsProcessor` แปลง error เป็น `UnrecoverableError` ที่เก็บแค่ `error.name` จึงไม่ retry และรหัส Prisma หายไป
4. `ChatEventsProcessor` ไม่มี handler สำหรับ event `failed` จึงไม่มีอะไรขึ้นใน log

## หลักฐาน

| จุดที่ตรวจ | ผล |
|---|---|
| Postgres log (`nest-postgres`) | `column channelMessages.mediaUrl does not exist` ที่ `INSERT INTO "channelMessages"` เวลา 01:00:29.989 และ 01:00:58.140 (+07) |
| คิว `chat-events` ใน Redis | job Facebook ล้ม 2 ตัว เข้าคิวเวลา 01:00:29.359 และ 01:00:58.127, `attemptsMade=1`, `FACEBOOK event failed: PrismaClientKnownRequestError` |
| ngrok | POST เวลา 01:00:29.352 และ 01:00:58.125 ตรงกับ job ทั้งสอง |
| `information_schema.columns` | ไม่มี `mediaUrl` |
| `prisma migrate status` | ค้าง 1 ตัวคือ `20261130000000_channel_message_media_url` |

## สมมติฐานที่ตัดออก

| สมมติฐาน | เหตุผลที่ตัดออก |
|---|---|
| ngrok ชี้ผิด port หรือผิด process | ngrok ชี้ `localhost:8080` ซึ่งคือ `dist/src/main` ของโปรเจกต์นี้ |
| signature, channelKey หรือ page id ไม่ตรง | job เข้าคิวแล้ว แปลว่าผ่าน signature และ parse ได้ข้อความ |
| worker ของเครื่องหรือ instance อื่นแย่ง job | Redis นี้มี worker ของ `chat-events` ต่ออยู่ตัวเดียว |
| backend รัน build เก่า | ไฟล์ใน `dist` build เวลา 00:54:20 |

## การแก้ (1 ธ.ค. 2026)

1. รัน `bun run db:deploy` กับ DB ในเครื่องแล้ว ยืนยันว่า `channelMessages.mediaUrl` มีอยู่ (`text`, nullable)
   - **อย่ารัน `prisma migrate dev` กับ DB นี้** เพราะ DB มี migration 2 ตัวที่ไม่มีในโฟลเดอร์ของ branch นี้ (`20261013000000_drop_legacy_credit_wallets`, `20261013001000_drop_legacy_admin_ai_provider_settings`) คำสั่งนี้อาจขอ reset DB ซึ่งลบข้อมูลทั้งหมด
2. `ChatEventsProcessor` เขียน log เมื่อ job ล้ม โดยมีชนิดและรหัส error เช่น `PrismaClientKnownRequestError P2022` ไม่พิมพ์ `error.message` ของ error ทั่วไป เพราะอาจมีข้อความของลูกค้า (`src/modules/conversation/queue/job-error.ts`) กรณีห้องไม่ว่างจะ log เฉพาะตอนใช้ retry หมดแล้ว

ยืนยันแล้วจาก DB (01:05 +07): ข้อความตัวอักษรจาก Facebook ถูกตอบและส่งออก และรูปถูกเก็บพร้อม `mediaUrl` ข้อความ 2 รายการเดิมจะไม่ถูกส่งซ้ำ เพราะ Meta ได้ 200 ไปแล้ว

## ช่องโหว่

ไม่พบช่องโหว่ในเส้นทางที่ตรวจ (ingress, คิว, worker) การตรวจนี้ครอบคลุมเฉพาะเส้นทางดังกล่าว
