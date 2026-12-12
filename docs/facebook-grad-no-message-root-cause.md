# Facebook (keela-grad) แสดงว่าพร้อม แต่ข้อความลูกค้าไม่เข้า (8 ธ.ค. 2026)

## อาการ

- หน้าตั้งค่าแสดง "พร้อมรับข้อความ" และ "ตั้งค่า Webhook แล้ว" (Page `389001301162103`, ตรวจสอบล่าสุด 11:57)
- Callback: `https://api-keela-grad.ecgoldtech.com/api/channels/facebook/webhooks/VEveujeLwJdi051Vnb7FGQ`
- ทักเพจแล้วข้อความไม่ขึ้นในระบบ

ที่ควรเป็น: ข้อความถูกเก็บใน `channelMessages` และขึ้นใน inbox

## สถานะ: ยังยืนยันสาเหตุไม่ได้

ยังไม่มี log ของ server grad และยังไม่ได้ดูการตั้งค่าใน Meta App dashboard ยังไม่ได้ reproduce และยังไม่ได้แก้โค้ด

## ข้อมูลเพิ่ม (จากผู้ใช้)

- การตอบผ่าน API บน site นี้ใช้งานได้ ข้อความเข้าและตอบกลับ
- ข้อความจาก user ทั่วไปทาง Facebook ไม่เข้าเลย
- อีก site หนึ่งใช้ Facebook ได้ปกติ

สาเหตุที่เข้ากับข้อมูลนี้ที่สุด ขึ้นกับว่าสอง site ใช้ Meta App เดียวกันหรือไม่ (ยังไม่ได้ยืนยัน):

- **App เดียวกัน:** Meta มี Callback URL ของ object `page` ค่าเดียวต่อ App event ของ Page นี้จึงไปที่ server อีก site ลายเซ็นผ่าน (secret เดียวกัน) แต่ `FacebookConnector.parse` ข้าม entry ที่ `entry.id` ไม่ตรง Page ของ channelKey นั้น จึงตอบ 200 และทิ้งโดยไม่มี log ต้องใช้ App แยกต่อ site
- **คนละ App:** ตรวจว่า App ของ site นี้ Publish (Live) แล้ว (H2) การยังไม่ยืนยันธุรกิจหรือยังไม่ผ่าน App Review ไม่ได้เป็นสาเหตุเสมอไป: ผู้ใช้เคยรับส่งได้โดยไม่ยืนยัน (ขาดแค่ชื่อและรูป) และ Messenger overview ระบุว่า App Review "Not required if you only send and receive messages for your own Facebook Page" ขณะที่หน้า Webhooks ระบุว่าคนไม่มี role ต้องใช้ Advanced Access เอกสาร Meta สองจุดนี้จึงไม่ชัด

ตรวจได้จาก Graph API:

```bash
# Callback URL ที่ App ตั้งไว้จริง
curl "https://graph.facebook.com/<APP_ID>/subscriptions?access_token=<APP_ID>|<APP_SECRET>"
# App ที่ผูกกับ Page และ field ที่ subscribe
curl "https://graph.facebook.com/<PAGE_ID>/subscribed_apps?access_token=<PAGE_TOKEN>"
```

## สิ่งที่ยืนยันแล้ว

| เรื่อง | หลักฐาน |
|---|---|
| ป้าย "ตั้งค่า Webhook แล้ว" แปลแค่ว่า `POST /me/subscribed_apps` สำเร็จ (ผูก Page กับ App) ระบบ**ไม่ได้ตั้ง Callback URL ใน Meta และไม่ได้ตรวจว่า Meta ยิงถึง** | `FacebookChannelAdminService.connect` / `subscribe` |
| "ตรวจสอบล่าสุด" คือเวลาที่ตรวจ token กับ Graph | `verifiedAt` ใน service เดียวกัน |
| Route มีอยู่และตอบถูก: GET token ผิด = 403, POST ไม่มีลายเซ็น = 401 | ยิงทั้ง IP ภายใน (`192.168.200.23`) และ IP จาก DNS สาธารณะ (`49.0.66.175`) |
| TLS chain ผ่าน | `openssl s_client` ต่อ IP ภายใน, `curl` ต่อ IP สาธารณะ |
| App secret ตรงกับ App ของ Page token | `fetchPage` บังคับตรวจก่อนบันทึก |
| channel นี้ไม่ได้อยู่ใน DB เครื่อง dev | DB ในเครื่องมีแค่ Page `785354201326595` (key `50qY...`) |

ข้อจำกัด: ยิงจากในวง LAN จึงยังไม่พิสูจน์ว่าจากอินเทอร์เน็ตภายนอกเข้าถึงได้ และ 403/401 ไม่ได้พิสูจน์ว่า server นั้นรู้จัก channelKey นี้

## สมมติฐาน (เรียงตามที่ควรเช็กก่อน)

| # | สมมติฐาน | วิธียืนยัน |
|---|---|---|
| H1 | Meta App ยังไม่ได้ตั้ง Callback URL นี้ (หรือยังเป็น ngrok / URL deployment อื่น) หรือ object `Page` ไม่ได้ subscribe field `messages` | Meta App → Messenger/Webhooks: ดู Callback URL และ field ต้องเป็น App เดียวกับที่ออก Page token. หนึ่ง App มี Callback URL ของ Page ได้ค่าเดียว |
| H2 | App อยู่ใน Development mode: ส่งเฉพาะข้อความจากบัญชีที่มี role ใน App | ทักด้วยบัญชี admin/developer/tester ของ App. ลูกค้าทั่วไปต้อง Publish (Live) ก่อน ถ้า Live แล้วยังไม่เข้า ให้เทียบสิทธิ์กับ App ของ site ที่ใช้ได้ |
| H3 | มี App อื่นเป็นตัวรับหลักของ Page (Conversation Routing) event จึงมาใน `standby` ซึ่งโค้ดไม่อ่าน (`facebook.schema.ts` อ่านแค่ `entry.messaging`) | Page settings → Advanced messaging: ดู default routing app |
| H4 | Meta ยิงถึงแล้ว แต่ถูกปฏิเสธหรือล้มใน server | ดู log ด้านล่าง |

## วิธีแยกว่าข้อความไปหยุดตรงไหน

1. Access log ของ reverse proxy หา `/api/channels/facebook/webhooks/` ตอนทักข้อความ
   - ไม่มี POST เลย → H1, H2 หรือปัญหาเครือข่ายขาเข้า
   - `401` → ลายเซ็นไม่ผ่าน หรือ server ไม่รู้จัก channelKey / ถอดรหัส credential ไม่ได้
   - `404` → proxy หรือ route ผิด
   - `200` → ไปข้อ 2
2. Log ของ backend (ถ้า grad คือเครื่องที่ `deploy.yml` deploy: `/opt/containerd/app/kuilimhung`)
   ```bash
   docker compose logs --since 30m core-api | grep -iE "facebook|failed|unknown account|credentials unavailable"
   ```
   - `Job ... failed` → worker ล้ม (ดูรหัส error)
   - `message for an unknown account dropped` → worker หา Page ไม่เจอ ถ้ามีหลาย deployment ใช้ Redis เดียวกันให้ตรวจข้อนี้
3. DB ของ server
   ```sql
   select count(*) from "channelContacts" where channel = 'FACEBOOK';
   select sender, status, "createdAt" from "channelMessages" order by "createdAt" desc limit 5;
   ```
   - มี contact แต่ไม่มีข้อความ → ถูก ban / rate limit / spam (ทิ้งโดยไม่มี log) หรือล้มก่อน insert
   - มีข้อความแล้ว → ปัญหาอยู่ที่หน้า dashboard ไม่ใช่ webhook

ทดสอบ handshake เองได้ (ใช้ verify token จากหน้าตั้งค่า ต้องได้ `123` กลับมา):

```bash
curl "https://api-keela-grad.ecgoldtech.com/api/channels/facebook/webhooks/VEveujeLwJdi051Vnb7FGQ?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=123"
```

## ช่องโหว่

ไม่พบช่องโหว่ในเส้นทางที่อ่าน (ingress, connector, worker) ขอบเขตครอบคลุมเฉพาะเส้นทางนี้

## ข้อเสนอ (ยังไม่ทำ)

- หน้าตั้งค่าควรแยกสถานะ "ผูก Page กับ App แล้ว" ออกจาก "Meta ยืนยัน Callback URL แล้ว / ได้รับ event ล่าสุดเมื่อ"
- `ChannelIngressService` ควร log เมื่อปฏิเสธลายเซ็น หรือ parse ได้ 0 ข้อความ เพราะตอนนี้เงียบ

## อัปเดต 8 ธ.ค. 2026 (หลังตรวจกับผู้ใช้)

- Handshake ด้วย verify token จริงได้ `hub.challenge` กลับมา: server grad รู้จัก channelKey และถอดรหัส credential ได้ (ตัดสาเหตุ URL / key / token ผิด)
- Meta App `keela-graduate` (App ID `1180309297783951`) ยังเป็น "เลิกเผยแพร่แล้ว" (Unpublished) จากภาพหน้า Publish สาเหตุที่น่าจะเป็นที่สุดตอนนี้ (H2)
- กรอกการตั้งค่าที่ Meta บังคับครบแล้ว เหลือกดเผยแพร่
- ยังต้องยืนยัน: Callback URL และ field `messages` ใน Meta, และข้อความจากบัญชีไม่มี role เข้าหลังเผยแพร่

## อัปเดต: หลังเผยแพร่ App แล้วยังไม่เข้า

- Server รันสอง stack บนเครื่องเดียว (`abac-keela`, `elegance-keela`) แต่ละชุดมี Redis ของตัวเอง
- ใน Redis ทั้งสองไม่มี job `chat-events:facebook-*` ของ Page `389001301162103` (job สำเร็จเก็บ 1 ชม., ล้มเก็บ 24 ชม.) และ log ทุก container ไม่มี `unknown account` / `event failed`
- ความหมาย (ถ้าทักภายใน 1 ชม. ก่อนเช็ก): ไม่มีข้อความของ Page นี้ถูกใส่คิว เหลือ Meta ไม่ส่ง POST, POST ไม่ถึง API, ลายเซ็นไม่ผ่าน หรือ parse ได้ 0 ข้อความ (`standby`, `entry.id` ไม่ตรง)
- ยังไม่ได้ยืนยันว่า Page token ที่ใช้เชื่อมออกโดย App `1180309297783951`

## อัปเดต: ตรวจจาก Graph API (8 ธ.ค. 2026, อ่านอย่างเดียว)

- App `keela-graduate`: object `page` active, `callback_url` เป็นของ grad, field `messages` และ `messaging_postbacks` (v27.0) ถูกต้อง
- Page token ที่ตรวจ: valid, เป็นของ App `1180309297783951` และ Page `389001301162103`, scope มีแค่ `pages_messaging`, `public_profile` (token นี้ออกใหม่เวลา 07:30 UTC อาจไม่ใช่ตัวที่บันทึกในระบบ)
- ยังตรวจไม่ได้ว่า Page ผูกกับ App (`/{page}/subscribed_apps`): ต้องใช้ `pages_manage_metadata` เป็นจุดที่ต้องเช็กต่อ
- App secret และ Page token ถูกวางในแชต ต้องเปลี่ยน

## อัปเดต: ดักด้วย tcpdump และเทียบกับ site ที่ใช้ได้

- request เข้า API ผ่าน proxy `192.168.200.23`; ดัก `GET` จาก curl ได้ จึงยืนยันว่าวิธีดักใช้ได้
- เปิดจากเน็ตมือถือได้ `403 Forbidden`: ภายนอก (ในไทย) เข้าถึงได้
- ระหว่างดักไม่พบ `POST` จาก Meta (ยังไม่ได้ยืนยันว่าได้กด Verify/ทดสอบใน Meta ระหว่างดัก)
- Page เชื่อมกับ `keela-graduate` แอพเดียว
- site ที่ใช้งานได้ตั้ง Callback บน `keela-agent.online` (ผ่าน Cloudflare) ส่วน grad เป็น `ecgoldtech.com` เข้า IP สาธารณะตรง: ความต่างหลักที่เหลือ
- ขั้นต่อไป: ให้ grad มี hostname เส้นทางเดียวกับ site ที่ใช้ได้ แล้วเปลี่ยน Callback ใน Meta (ยังไม่ได้พิสูจน์ว่าแก้ได้)

## อัปเดต: access log ของ Traefik (proxy 192.168.200.23)

- ช่วง 07:43–08:28 UTC เส้นทาง `channels/facebook` ของ grad มีแค่ request ทดสอบของเราเอง (LAN, มือถือ AIS, ตัวดึงตัวอย่างลิงก์) ไม่มี `GET hub.mode` หรือ `POST` จาก Meta
- `keela-agent.online` เป็นของอีกเจ้า ไม่ใช้กับงานนี้ ต้องอยู่บน `ecgoldtech.com`
- `api-kee-agent.ecgoldtech.com` ยังไม่มี route (404) และใช้ IP/proxy เดียวกับ `api-keela-grad`
- ขั้นต่อไป: ให้ Meta ยืนยัน callback ใหม่แล้วดูว่า request ถึง proxy ไหม เพื่อแยกปัญหา network กับปัญหาฝั่งแอพ

## แก้ไขข้อสรุปจาก log ของ proxy

- access log ของ Traefik ที่ตรวจไม่มีบรรทัดสถานะ 2xx เลย (ผู้ใช้ยืนยันว่าไม่ได้เก็บ 200) ข้อสรุปก่อนหน้าว่า "ไม่มีคำขอจาก Meta ถึง proxy" จึง**ใช้ไม่ได้**: POST ที่ระบบตอบ 200 จะไม่ปรากฏ
- 08:54 UTC: `POST /{app}/subscriptions` ด้วยค่าเดิมได้ `success:true` = Meta เรียกยืนยัน callback ของ grad สำเร็จ
- API ไม่ log webhook ที่รับสำเร็จ ต้องตรวจจาก DB, คิว Redis หรือ tcpdump

## อัปเดต 16:04 น.: POST จาก Meta ถึง API ได้

- tcpdump เห็น `POST` เมื่อกด "ทดสอบ → ส่งไปยังเซิร์ฟเวอร์" ใน Meta: network, firewall, proxy และ route ใช้ได้ (ตัดออก)
- ระหว่างดักเดียวกัน การทักเพจจริงไม่มี `POST` และ `channelMessages` ฝั่ง FACEBOOK มี 0 แถว: Meta ไม่ส่ง event ของข้อความจริง
- ยังต้องตรวจ: ทักถูก Page ID, การผูก Page กับ App (`subscribed_apps`), ระดับสิทธิ์ `pages_messaging` / ธุรกิจเจ้าของ App กับ Page

## อัปเดต: เพจมี AI ของ Meta ตอบอยู่

- ทักเพจแล้วได้คำตอบที่มีป้าย "สร้างโดย AI" ในนาม Graduate Studies โดยระบบเราไม่ได้ส่ง
- สมมติฐานหลัก: Business AI ของเพจถือบทสนทนา ข้อความจริงจึงไม่มาทาง `messages` (App ไม่ได้ subscribe `standby` และโค้ดอ่านแค่ `entry.messaging`)
- ยืนยันโดย: ปิด AI ของเพจ (หรือเอา control ออก) แล้วดูว่ามี `POST` เมื่อทักจริง

## อัปเดต: ข้อความเข้าแล้วจากบัญชีแอดมินเพจ

- หลังปิดเอเจนต์ AI ของ Meta (และเชื่อมเพจใหม่ ได้ channelKey ใหม่ `D9IlJEXL2YPJoAwzmFi5Yw` ซึ่งตั้งใน Meta แล้ว) ข้อความจากบัญชีแอดมินเพจเข้าระบบ
- มีการเปลี่ยนสองอย่างพร้อมกันก่อนทดสอบ (ปิด AI, เชื่อมใหม่) และหลักฐานก่อนหน้าชี้ที่ AI
- ยังต้องยืนยัน: บัญชีทั่วไปที่ไม่มี role
- ค้าง: เปลี่ยน App secret และ Page token ที่ถูกวางในแชต
