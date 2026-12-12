# รูปจาก Facebook ไม่ขึ้น + fallback / ตอบซ้ำ — ผลตรวจ (2026-12-08)

branch `understanding` @ e267f09. ยังไม่ได้แก้โค้ด เพราะยังไม่ได้ดู log/DB ของ production ตัวเลขทั้งหมดในไฟล์นี้มาจาก DB dev ในเครื่อง

## 1. รูปจาก Facebook ไม่ขึ้น

### เส้นทางของรูป

```
FB webhook → FacebookConnector.parse/toInbound      (attachment type 'image' เท่านั้นที่นับว่าเป็นรูป)
  → queue chat-events → ChannelInboundService.handlePart
      สร้างแถว channelMessages IMAGE (mediaUrl = null)
      images.fetchAndKeep(...)   ← void ไม่รอผล ลองครั้งเดียว
          downloadMessengerImage: https + host ของ Meta, timeout 10s, ขนาดไม่เกิน 8MB, JPEG/PNG/WebP/GIF เท่านั้น
          R2 private  → updateMany mediaUrl
      processor → handleImageMessage → ไม่ตอบ, requestAdmin, status NO_REPLY
  dashboard: GET messages → แปลง mediaUrl เป็น signed URL 15 นาที → <img>
```

### สาเหตุที่ทำให้รูปไม่ขึ้น (ทุกข้อยืนยันจากโค้ด)

| # | สาเหตุ | หลักฐาน | สิ่งที่แอดมินเห็น |
|---|---|---|---|
| A | **ดาวน์โหลดได้ครั้งเดียว พลาดแล้วหายถาวร** ไม่ retry และไม่ได้เก็บ URL ของ FB ไว้ (URL อยู่แค่ใน job ของ BullMQ ซึ่งถูกลบหลัง 1 ชม.) ถ้า job รันซ้ำ แถวรูปมี status `NO_REPLY` แล้ว จึง return ก่อนถึง `fetchAndKeep` ความล้มเหลวมีแค่ log ระดับ warn | `channel-image-archive.service.ts:38`, `channel-inbound.service.ts:207,275` | "ไม่สามารถแสดงรูปภาพได้" ตลอดไป |
| B | **รับแค่ JPEG/PNG/WebP/GIF** ทดสอบแล้วว่า HEIC/HEIF (iPhone), AVIF, BMP, TIFF ได้ `null` → throw `not a supported image` | `image-media-type.ts`, `facebook-image.ts:44`, สคริปต์ทดสอบ (ผลด้านล่าง) | เหมือน A |
| C | **ขนาดเกิน 8MB** (`MAX_MESSENGER_IMAGE_BYTES`) หยุดอ่านแล้ว throw `too large` | `facebook-image.ts:10` | เหมือน A |
| D | **timeout 10 วินาที** ใช้ค่าเดียวกับ `FACEBOOK_SEND_TIMEOUT_MS` และนับรวมการดาวน์โหลด body ทั้งไฟล์ | `facebook-image.ts:23` | เหมือน A |
| E | **รูปที่ไม่ได้มาเป็น type `image`** เช่นส่งเป็นไฟล์ (`file`) ซึ่งมักเป็น HEIC หรือรูปต้นฉบับจาก desktop รวมถึง `video` (GIF ที่เป็นวิดีโอ), `fallback`, `post`, `reel` จะถูกเก็บเป็น `UNSUPPORTED` ไม่ดาวน์โหลด และบอทตอบ "ขออภัย ตอนนี้ระบบตอบได้เฉพาะข้อความตัวอักษร…" | `facebook.schema.ts:47`, `facebook.connector.ts:235-248` | "ไฟล์แนบ (ยังไม่รองรับ)" |
| F | **dashboard เลิกรอเร็ว** ถ้ารูปยังไม่มี `mediaUrl` จะ refetch ทุก 2 วินาที แค่ 5 ครั้ง (~10 วินาที) หลังจากนั้น poll ดึงเฉพาะข้อความใหม่ (`after`) แถวเดิมจึงไม่ถูกดึงใหม่ ถ้าดาวน์โหลดรวมอัปโหลด R2 ใช้เกิน ~10 วินาที รูปจะไม่ขึ้นจนกว่าจะเปิดห้องใหม่ | dashboard `useLineChat.ts:498` + poll `after` | "ไม่สามารถแสดงรูปภาพได้" แล้วขึ้นเองเมื่อ reload |

ผลทดสอบ `resolveImageMediaType` (`bun /tmp/claude-1000/s/258010578154/scratchpad/img/check.ts`):

```
jpeg / jpg+octet-stream / png / webp / gif  -> รับ
HEIC, HEIC+octet-stream, HEIF, AVIF, BMP, TIFF -> null (ไม่รับ)
```

เอกสาร Meta (หน้า webhook messages) ไม่ได้ระบุชนิดไฟล์หรือขนาดสูงสุดของรูปขาเข้า ระบุแค่ขาออกที่ 8MB

### ยังไม่รู้ว่าข้อไหนเป็นสาเหตุหลัก ต้องใช้ข้อมูล production

1. ดูว่ารูปหายถาวร (A–D) หรือเป็นไฟล์แนบ (E):

```sql
select m."messageType", (m."mediaUrl" is not null) as has_media, count(*)
from "channelMessages" m join "channelConversations" c on c.id = m."conversationId"
where c.channel = 'FACEBOOK' and m.sender = 'user' and m."messageType" in ('IMAGE','UNSUPPORTED')
  and m."createdAt" > now() - interval '14 days'
group by 1, 2;
```

2. ถ้า IMAGE + `has_media=false` มีมาก ให้ grep log ของ production: `grep "FACEBOOK image of message=" | grep "not archived"` แล้วดูข้อความต่อท้าย:
   - `too large` → C
   - `not a supported image` → B
   - `aborted due to timeout` / `TimeoutError` → D
   - `Messenger image HTTP 4xx/5xx` → URL ใช้ไม่ได้แล้วหรือ Meta ปฏิเสธ
   - `File storage is unavailable` → R2 (ดู log `File storage store failed`)
3. ถ้า `UNSUPPORTED` มีมาก → E (ลูกค้าส่งรูปเป็นไฟล์ หรือส่ง sticker/Like ตามหัวข้อ 2)
4. ถ้า DB มี `mediaUrl` อยู่แล้วแต่หน้าจอไม่ขึ้น → F

### ข้อเสนอการแก้ (ทำหลังยืนยันสาเหตุ)

- A: ทำให้รูปกู้คืนได้ โดยเก็บ URL ของ FB ไว้ใน `metadata` ของแถวรูป (มีลายเซ็น จึงต้องเป็น private) แล้วย้ายการดาวน์โหลดไปไว้ใน job ที่ retry แบบ backoff ได้ หรือให้ inbox ลองดาวน์โหลดใหม่เมื่อ `mediaUrl` ยังว่าง และเลิกให้ `NO_REPLY` ข้ามการดาวน์โหลด
- B: รับ HEIC/HEIF/AVIF แล้วแปลงเป็น JPEG ด้วย sharp ที่ `AdminImageUploadService` ใช้อยู่แล้ว (ต้องเช็คว่า build ของ sharp มี libheif)
- C/D: เพิ่มเพดานเป็น 25MB และแยก timeout ของการดาวน์โหลดออกจาก send timeout (เช่น 30 วินาที)
- E: ให้ `file` ที่ปลายทางเป็นรูปจริง (ตรวจจากไบต์หลังดาวน์โหลด) นับเป็นรูปด้วย
- F (dashboard): ให้ refetch ต่อแบบ backoff จนครบประมาณ 60 วินาที หรือ refetch แถวที่ยังรอรูปเป็นระยะ

### รูปที่ไม่ขึ้นในแชทเลย (ไม่มีกล่องข้อความ)

กรณีนี้ต่างจาก A–F เพราะแถวรูปไม่เคยถูกบันทึกลง `channelMessages` หรือ dashboard ไม่ได้ดึงแถวนั้นมา จุดที่ข้อความถูกทิ้งก่อนบันทึก:

| # | จุดที่ทิ้ง | หลักฐาน | log ที่ต้อง grep |
|---|---|---|---|
| G1 | **rate limit ต่อลูกค้า** 10 ข้อความต่อ 10 วินาที และ 60 ต่อชั่วโมง ข้อความที่เกินถูกทิ้งเงียบ ๆ และนับ strike ถ้าครบ 3 strike ใน 24 ชม. ลูกค้าโดนแบน 5 นาที ข้อความทุกชนิดถูกทิ้งไม่บันทึก จะเกิดก็ต่อเมื่อ Meta ส่งรูปแต่ละรูปมาเป็นคนละ event (ยังไม่ยืนยัน หลักฐานจากภายนอกบอกว่าอัลบั้มมาเป็น event เดียวที่มีหลาย attachment) | `channel-events.processor.ts` `LIMITS`, `ban.service.ts` | `burst limit exceeded`, `hourly limit exceeded`, `temporarily banned` |
| G2 | **job ล้มครบ 8 ครั้งก่อนสร้างแถว** เช่นห้องไม่ว่าง (`ChannelRoomBusyError`) นานกว่า backoff รวม ~127 วินาที (1+2+…+64) หรือ DB error ตอนสร้าง contact/ห้อง ถ้าเกิดก่อน `channelMessage.create` ข้อความจะหายถาวร | `channel-events.queue.ts`, `channel-inbound.service.ts` | `failed (attempt 8/8, final)` |
| G3 | ข้อความเดียวมีรูปเกิน 30 รูป ส่วนที่เกินถูกตัดทิ้ง | `facebook.schema.ts` `MAX_PHOTOS_PER_MESSAGE` | ไม่มี log |
| G4 | **dashboard poll พลาด** การ poll ใช้ `after=createdAt ล่าสุด` แต่ไม่ส่ง `afterId` ถ้ามีแถวอื่น (เช่นข้อความแอดมิน) commit ก่อนแต่มี `createdAt` ช้ากว่าแถวรูป แถวรูปจะไม่ถูก poll มาเลย **แต่จะขึ้นเมื่อ reload ห้อง** | `inbox-page.ts:280-288`, dashboard `useLineChat.ts:180` | — |
| G5 | Meta ไม่ส่ง webhook มา หรือส่งไปที่ `standby` (มีแอปอื่นเป็นผู้รับหลัก) connector อ่านแค่ `entry.messaging` | `facebook.schema.ts` | ข้อความตัวอักษรของลูกค้าคนเดียวกันก็จะหายด้วย |

**ทดลองแล้ว G1 เกิดจริง** (`bun /tmp/claude-1000/s/258010578154/scratchpad/img/ban-repro.ts` ใช้ `ChannelEventsProcessor`, `RateLimitService`, `BanService`, `SpamDetectorService` ตัวจริงกับ Redis dev ลูกค้าปลอม ลบ key ทิ้งหลังทดลอง):

```
ลูกค้าพิมพ์ "แอดมินครับ" 5 ครั้งใน 30 วิ          → ครั้งที่ 5 = spam, strike 1
ต่อด้วยข้อความ+รูปรวม 13 ข้อความใน 10 วิ           → ข้อความที่ 6–7 ของชุดนี้เกิน burst → strike 2, 3 → แบน 300 วิ
บันทึกได้แค่: t1 t2 t3 t4 b1 b2 b3 b4 b5
รูป b6, b9, b12 และสลิปที่ส่งหลังโดนแบน → ไม่ถูกบันทึก (ไม่มีแถว, ไม่มี unread, ไม่แจ้งแอดมิน)
```

ข้อสังเกต:
- ข้อความแรกที่เกิน limit นับ strike ทีละข้อความ จึงเกินแค่ 3 ข้อความก็โดนแบนได้
- strike อยู่ 24 ชม. ครั้งที่ 4 แบน 1 ชม. ครั้งที่ 5 ขึ้นไปแบน 24 ชม.
- คีย์ spam นับข้อความเดียวกันซ้ำ 5 ครั้งใน 30 วิ ซึ่งลูกค้าที่รอแอดมินแล้วพิมพ์ทวงแบบเดิมซ้ำ ๆ โดนได้ง่าย
- ฝั่ง dashboard ไม่มีอะไรบอกว่าลูกค้าถูกแบน มีแค่ `GET` ข้อมูลแบนใน `ban.controller.ts` และไม่มี endpoint ปลดแบน

วิธีแยกกรณี: (1) reload หรือเปิดห้องใหม่แล้วรูปขึ้นไหม ถ้าขึ้นคือ G4 (2) ข้อความตัวอักษรของลูกค้าคนนั้นหายด้วยไหม ถ้าหายด้วยให้ดู G1 (แบน) หรือ G5 (3) grep log ตามตาราง (4) ส่งอัลบั้มทดสอบเข้า Page แล้ว log payload ดิบ เพื่อดูว่า Meta ส่งรูปมาเป็น event เดียวหรือหลาย event

### ความเสี่ยงที่พบระหว่างตรวจ

- ข้อความเดียวมีรูปได้สูงสุด 30 รูป ทุกรูปดาวน์โหลดพร้อมกันเพราะ `void` ไม่มีใครรอ ใช้ RAM ได้ถึงประมาณ 30×8MB ต่อข้อความ และ worker รันพร้อมกัน 10 job ลูกค้าคนเดียวที่ส่งอัลบั้มใหญ่หลายชุดจึงทำให้ RAM พุ่งได้ ควรจำกัดจำนวนดาวน์โหลดที่รันพร้อมกัน

## 2. fallback และการตอบซ้ำ

### ตอบซ้ำแบบส่งข้อความเดียวกันสองครั้ง

| # | สาเหตุ | หลักฐาน | โอกาสเกิด |
|---|---|---|---|
| D1 | **ส่ง FB หมดเวลาแต่ Meta รับไปแล้ว** หลังรอ 10 วินาที จะได้ `FB_NETWORK` ที่ retry ได้ → ส่งซ้ำ เพราะ Send API ไม่มี idempotency key (LINE ใช้ retry key จึงไม่ซ้ำ) | `facebook.connector.ts:202,208` | ต่ำ แต่เกิดได้จริงเมื่อเน็ตช้า |
| D2 | **ข้อความยาวเกิน 2000 ตัวอักษรถูกแบ่งส่ง** ถ้าส่งส่วนที่ 1 ผ่านแล้วส่วนที่ 2 พลาด รอบ retry จะส่งส่วนที่ 1 ซ้ำ | `channel-outbound.service.ts:132` | ต่ำ |
| D3 | **มี 2 deployment ที่ subscribe Page เดียวกัน** ซึ่งแต่ละตัวมี DB ของตัวเอง จึงตอบคนละครั้ง โค้ดเพิ่งเปลี่ยน `DEFAULT_PUBLIC_API_BASE_URL` เป็นโดเมนใหม่ (ยังไม่ commit) ถ้าตัวเก่ายังรันอยู่และยังผูก Page ไว้ ลูกค้าจะได้คำตอบ 2 ชุด | git diff `public-api-base-url.ts` | ต้องเช็ค `GET /{page-id}/subscribed_apps` |
| D4 | **ข้อความอัตโนมัติของ Meta** (Instant reply, Away message, FAQ ใน Business Suite) ตอบซ้อนกับบอท | ไม่ได้มาจากโค้ด | ต้องเช็คหน้า Page |

ส่วนที่ไม่ทำให้ตอบซ้ำ (ตรวจแล้ว): webhook ที่ส่งซ้ำมีทั้ง jobId และ unique `(conversationId, externalMessageId)` กันไว้ · job ที่ retry จะเจอ `findDelivery` แล้วส่งต่อเฉย ๆ ไม่เรียก LLM ใหม่ · รูปไม่ได้ส่งข้อความตอบกลับเลย · ข้อความ echo ของบอทเองถูกทิ้ง

### หลายคำถาม แต่ได้คำตอบเดียวกัน

| # | ข้อความ | เกิดเมื่อ | ระงับซ้ำไหม | หลักฐาน |
|---|---|---|---|---|
| R1 | "ขออภัย ตอนนี้ระบบตอบได้เฉพาะข้อความตัวอักษร รบกวนพิมพ์คำถามเป็นข้อความนะคะ" | **ทุก** sticker และปุ่ม Like 👍 (ตั้งแต่ 30 ส.ค. 2026 Meta ส่งเป็น type `sticker` อย่างเดียว) รวมถึงไฟล์, เสียง, วิดีโอ, แชร์โพสต์/reel และรูปที่ส่งเป็นไฟล์ | **ไม่ระงับ** ตอบทุกครั้ง แม้ห้องอยู่ในสถานะ waiting_admin (mute ยังกันได้) | `channel-inbound.service.ts:28`, `facebook.connector.ts:248` — ฝั่ง LINE แปล sticker เป็นคำทักทาย/ขอบคุณ แต่ FB ไม่มีขั้นนี้ |
| R2 | "รับทราบค่ะ เดี๋ยวแอดมินจะเข้ามาดูแลให้นะคะ" | action `CONTACT_ADMIN` (ลูกค้าขอแอดมิน หรือเจอ KB `contact.admin`) | **ไม่ระงับ** ไม่ได้เช็ค `ALREADY_WAITING` | `chatbot.service.ts:591` เทียบกับ `fallbackResponse` ที่ `:614` |
| R3 | fallbackMessage "ขออภัยค่ะ เรื่องนี้ขอให้เจ้าหน้าที่ช่วยตรวจสอบให้ก่อนนะคะ" | ตอบไม่ได้: INSUFFICIENT_CONTEXT, NOT_BUSINESS_ON_BUSINESS_ROUTE, TRUNCATED_OUTPUT, PRODUCT_PLAN_FAILED ฯลฯ | ระงับเฉพาะตอนห้องเป็น `waiting_admin` จะกลับมาพูดอีกเมื่อแอดมินตอบหรือกด resume/done จนห้องกลับเป็น open และพูดทุกครั้งถ้าเป็น `NO_ROOM` | `chatbot.service.ts:614-628` |
| R4 | handoffWaiting / Nudge | ลูกค้าพิมพ์ "ครับ" หรือ "ยังอยู่ไหม" ระหว่างรอแอดมิน | มี cooldown แล้ว (`phatic-policy.ts`) | — |

ผลกลับด้านของ R3 บน FB: connector ทิ้ง `is_echo` ทั้งหมด (`facebook.connector.ts:233`) ถ้าแอดมินตอบผ่าน Meta Business Suite แทน dashboard ห้องจะค้างที่ `waiting_admin` ตลอด หลัง fallback ครั้งแรก คำถามที่บอทตอบไม่ได้จึงเงียบไปทั้งหมด (ลูกค้าเห็นว่าบอทไม่ตอบ)

### ตัวเลขจาก DB dev (ไม่ใช่ production)

- decisionLogs 235 แถว เป็น fallback 61 แถว (26%) แยกเป็น INSUFFICIENT_CONTEXT 31, NOT_BUSINESS_ON_BUSINESS_ROUTE 10, PRODUCT_PLAN_FAILED 9, **TRUNCATED_OUTPUT 8** (คำตอบยาวจนถูกตัด เช่นถามรอบรถ), อื่น ๆ 3
- fallbackMessage ถูกส่งออกไป 53 ครั้ง จาก 38 คำถามที่ต่างกัน ส่วน "รับทราบค่ะ เดี๋ยวแอดมินฯ" ถูกส่ง 6 ครั้ง จาก 3 คำถาม
- fallback ที่ส่งติดกันในห้องเดียวโดยไม่ถูกระงับ เกิดวันที่ 15 พ.ย. ซึ่งเป็นช่วงที่เพิ่งเพิ่มการระงับ (184dfa9 / 38a1585) จึงใช้ยืนยันพฤติกรรมของโค้ดปัจจุบันไม่ได้

query สำหรับ production:

```sql
-- ข้อความเดียวกันที่ส่งติดกันในห้องเดียว
with d as (select "conversationId", channel, "createdAt", left("responseText",60) r, "answerMode", "fallbackReason",
  lag(left("responseText",60)) over (partition by "conversationId" order by "createdAt") prev
  from "decisionLogs" where coalesce("responseText",'') <> '' and "createdAt" > now() - interval '14 days')
select channel, r, "answerMode", count(*) from d where r = prev group by 1,2,3 order by 4 desc;

-- ข้อความ unsupported ของ FB (R1) ซึ่งไม่มีแถวใน decision log
select count(*) from "channelMessages" m join "channelConversations" c on c.id = m."conversationId"
where c.channel = 'FACEBOOK' and m.text like 'ขออภัย ตอนนี้ระบบตอบได้เฉพาะข้อความตัวอักษร%'
  and m."createdAt" > now() - interval '14 days';

-- ข้อความเดียวกันส่งซ้ำ (D1/D2): bot reply ข้อความเหมือนกันใน replyTo เดียวกันเกิดไม่ได้ (unique) จึงต้องดูจาก log
-- grep "channel delivery retry" แล้วตามด้วย SENT ของ message เดียวกัน
```

### ข้อเสนอการแก้ (ลำดับตามผลกระทบ)

1. R1: แยก `sticker` ออกจาก unsupported ถ้าเป็น Like หรือ sticker ให้ทำแบบ LINE (`handleStickerMessage` → ทักทาย/ขอบคุณ หรือเงียบ) ส่วนไฟล์อื่นให้ส่งต่อแอดมินและแจ้งครั้งเดียวต่อช่วงเวลา (ใช้ `handoffNoticeAt` ที่มีอยู่แล้ว)
2. R2: ให้ `contactAdminResponse` เช็คผล `requestAdmin` เหมือน `fallbackResponse` (แผนอยู่ใน `clarify-plan.md` / branch `clarify` ที่ยังไม่ merge)
3. รับ echo ของแอดมินจาก Business Suite (เป็นข้อเปิดค้างจากรีวิววันที่ 5 ธ.ค.)
4. D1/D2: เก็บว่าส่งไปกี่ส่วนแล้ว และเมื่อ timeout ให้ถือว่าไม่รู้ผล (UNKNOWN) ไม่ต้องส่งซ้ำทันที แบบเดียวกับ LINE
5. D3/D4: เช็คค่าบน Meta (subscribed_apps และ automated responses)
6. TRUNCATED_OUTPUT: ดู max output tokens ของคำตอบรอบรถและตารางเวลา
