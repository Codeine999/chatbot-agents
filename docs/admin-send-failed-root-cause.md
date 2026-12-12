# แอดมินส่งแชทแล้ว failed — ผลตรวจ (2026-12-08)

branch `understanding` @ e267f09 และ dashboard `chatbot-dashboard (Copy)` branch `saas` ยังไม่ได้แก้โค้ด DB ในเครื่องไม่มีข้อความแอดมินที่ failed เลย (`channelMessages` มีแต่ SENT, `lineDelivery` มี ACCEPTED 92 แถว) **เหตุผลจริงอยู่ในคอลัมน์ `lastError` ของ production**

## เส้นทาง

```
Facebook: POST /api/admin/channels/facebook/conversations/:id/messages
  ChannelInboxService.sendAdminMessage → สร้างแถว PENDING → ChannelOutboundService.deliver
    เช็ค 24 ชม. จาก channelContacts.lastActiveAt (ถ้าเกินจะ FAILED โดยไม่เรียก FB)
    FacebookConnector.send: messaging_type RESPONSE, timeout 10 วินาที
  ผล: SENT → 200 | FAILED (permanent) → 502 "Message was not delivered (CODE)" | retryable → 503 แถวค้าง PENDING

LINE: POST /api/line/conversations/:id/messages
  lineDelivery (method PUSH เสมอ) → LineDeliveryService.deliver → pushText (X-Line-Retry-Key)
    4xx = REJECTED → FAILED ทันที, 5xx/เน็ต = retry ≤8 ครั้ง
  ตอบ 200 เสมอ พร้อม sentStatus = accepted | failed | pending | unknown
```

## สาเหตุที่ทำให้ failed (เห็นในโค้ด)

### Facebook

| # | lastError | สาเหตุ | หลักฐาน |
|---|---|---|---|
| F1 | `OUTSIDE_REPLY_WINDOW` | **ลูกค้าทักมาล่าสุดเกิน 24 ชม.** โค้ดส่งแบบ `messaging_type: RESPONSE` อย่างเดียว ยังไม่ได้ใช้ tag `HUMAN_AGENT` (ตอบได้ถึง 7 วัน ต้องขอสิทธิ์ Human Agent จาก Meta) แอดมินที่ตอบวันถัดไปจะโดนข้อนี้ทุกครั้ง | `channel-outbound.service.ts:117-121`, `facebook.connector.ts` `OUTSIDE_WINDOW_SUBCODE` |
| F1b | `OUTSIDE_REPLY_WINDOW` (ผิดพลาด) | `lastActiveAt` อัปเดตเฉพาะตอนบันทึกข้อความลง DB ได้ ถ้าลูกค้าทักมาจริงแต่ข้อความโดน rate limit หรือแบนทิ้งไป ระบบจะคิดว่าเกิน 24 ชม. ทั้งที่ FB ยังยอมให้ส่ง | `channel-inbound.service.ts:263`, `channel-events.processor.ts:83` |
| F2 | `FB_HTTP_400_190` / `FB_HTTP_401_…` | page token หมดอายุหรือถูกถอน (เปลี่ยนรหัสผ่าน, ถอดแอดมินเพจ, ถอนสิทธิ์แอป) ถ้าเป็นข้อนี้ บอทจะตอบไม่ได้ด้วย | `sendFailure` |
| F3 | `FB_HTTP_400_10` / `_200` / `_230` / `_551` | ไม่มีสิทธิ์ `pages_messaging`, แอปยังไม่ Live, ลูกค้าบล็อกเพจ หรือคนนั้นรับข้อความไม่ได้ | `sendFailure` |
| F4 | `FB_NOT_CONFIGURED` / `NO_RECIPIENT` | เพจไม่อยู่ใน `facebookChannels` แล้ว หรือ contact ไม่มี `accountId`/PSID | `channel-outbound.service.ts:112-113` |
| F5 | (HTTP 503 แถวค้าง `PENDING`) | เน็ต/timeout/5xx/429 จาก FB → ได้ 503 "try again" แต่ **ไม่มีงานไหนส่งแถว PENDING ของ channel ใหม่** แถวจึงค้าง "pending" ตลอด ถ้าแอดมินกดส่งใหม่ dashboard จะสร้าง `clientRequestId` ใหม่ ทำให้เกิดแถวใหม่ และถ้า FB รับครั้งแรกไปแล้ว ลูกค้าจะได้ 2 ข้อความ | `channel-inbox.service.ts:616-626`, dashboard `useLineChat.ts` `useSendLineMessage` (`crypto.randomUUID()` อยู่ใน mutationFn) |

### LINE

| # | lastError | สาเหตุ |
|---|---|---|
| L1 | `LINE push HTTP 429: …monthly limit…` | **โควตาข้อความรายเดือนของ OA หมด** ข้อความแอดมินเป็น PUSH ทุกครั้ง จึงกินโควตา ส่วนบอทใช้ REPLY ที่ไม่กินโควตา **อาการจึงเป็นบอทยังตอบได้ แต่แอดมินส่งไม่ได้** 429 ถูกจัดเป็น REJECTED จึง FAILED ทันที |
| L2 | `LINE push HTTP 400: …` | ลูกค้าบล็อก/เลิกเพื่อน OA หรือ userId ไม่ใช่ของ channel นี้ (เช่นเปลี่ยน channel ใน `lineChannels`) |
| L3 | `LINE push HTTP 401/403` | access token หมดอายุ หรือ channel ไม่มีสิทธิ์ push |
| L4 | `UNKNOWN: Push retry key is near expiry` | push retry ค้างเกิน 23 ชม. |

## dashboard ไม่บอกเหตุผล

- Facebook ข้อความตัวอักษร: เมื่อ error จะ catch แล้วขึ้นแค่ "ส่งข้อความไม่สำเร็จ" (`LineChat.tsx:679`) ไม่ผ่าน `chatAttachmentErrorMessage` ที่แปลรหัส `OUTSIDE_REPLY_WINDOW` ฯลฯ ได้อยู่แล้ว (มีใช้แค่กับการส่งรูป)
- LINE ข้อความตัวอักษร: backend ตอบ 200 พร้อม `sentStatus: failed` แต่ `useSendLineMessage.onSuccess` ไม่ได้เรียก `chatDeliveryStatusMessage` จึงไม่มี toast เห็นแค่ " · failed" ท้ายกล่องข้อความ

## ตรวจบน production (เรียงตามลำดับที่ควรทำ)

```sql
-- Facebook
select m.status, m."lastError", count(*), max(m."createdAt")
from "channelMessages" m join "channelConversations" c on c.id = m."conversationId"
where c.channel = 'FACEBOOK' and m.sender = 'admin' and m.status <> 'SENT'
group by 1, 2 order by 3 desc;

-- LINE
select status, left("lastError", 160) err, count(*), max("createdAt")
from "lineDelivery" where "adminMemberId" is not null and status <> 'ACCEPTED'
group by 1, 2 order by 3 desc;
```

- ถ้าได้ `429 … monthly limit` ให้เช็คโควตาด้วย `GET https://api.line.me/v2/bot/message/quota` และ `/quota/consumption`
- ถ้าได้ `FB_HTTP_400_190` ให้ต่อเพจใหม่ใน dashboard เพื่อเอา page token ใหม่

## ข้อเสนอการแก้ (หลังรู้ lastError)

1. dashboard: ให้การส่งข้อความตัวอักษรแสดงเหตุผลเหมือนการส่งรูป (ทั้ง error ของ FB และ `sentStatus` ของ LINE) และสร้าง `clientRequestId` ครั้งเดียวต่อข้อความร่าง เพื่อให้กดส่งซ้ำได้โดยไม่เกิดข้อความซ้ำ
2. F1: ขอสิทธิ์ Human Agent แล้วส่ง `messaging_type: MESSAGE_TAG, tag: HUMAN_AGENT` เมื่อเกิน 24 ชม. แต่ยังไม่เกิน 7 วัน
3. F1b: อัปเดต `lastActiveAt` (ใช้ `sentAt` ของ FB) แม้ข้อความโดน limit
4. F5: เพิ่มงานส่งแถว channel ที่ค้าง `PENDING` แบบเดียวกับ recovery ของ `lineDelivery`
5. L1: แจ้งเตือนเมื่อโควตาใกล้หมด และแสดงข้อความ "โควตา LINE เดือนนี้หมด" แทนคำว่า failed
