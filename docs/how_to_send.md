# วิธีส่งข้อความหาบอท

Base URL: `https://api.keela-agent.online`

## 1. สร้าง session (ครั้งเดียว)

```bash
curl -X POST https://api.keela-agent.online/api/app/v1/sessions \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"tester"}'
```

เก็บ `sessionToken` จาก response ไว้ (แสดงครั้งเดียว ห้าม commit)

## 2. ส่งข้อความ

```bash
curl -X POST https://api.keela-agent.online/api/app/v1/messages \
  -H 'Authorization: Bearer <sessionToken>' \
  -H 'Content-Type: application/json' \
  -d '{"clientMessageId":"<UUID ใหม่>","text":"สวัสดีครับ"}'
```

| field | เงื่อนไข |
|---|---|
| `clientMessageId` | UUID ใหม่ทุกข้อความ (สร้างด้วย `uuidgen`) |
| `text` | ห้ามว่าง ไม่เกิน 2,000 ตัวอักษร |

## 3. อ่านคำตอบ

```json
{
  "replies": [{ "sender": "ai", "text": "สวัสดีค่ะ ..." }],
  "meta": { "status": "ANSWERED", "handoff": false, "botMode": "auto" }
}
```

(ตัดมาเฉพาะ field ที่ต้องใช้)

- คำตอบอยู่ใน `replies[].text` ถ้า `replies` ว่าง แปลว่าบอทไม่ได้ตอบ
- ถ้า `handoff` เป็น `true` หรือ `botMode` เป็น `admin` ให้ดึงคำตอบจากแอดมินด้วยข้อ 4

## 4. ดูประวัติแชท

ใช้ `GET` กับ `sessionToken` ตัวเดิม ไม่ต้องมี body

```bash
curl https://api.keela-agent.online/api/app/v1/messages \
  -H 'Authorization: Bearer <sessionToken>'
```

ได้ทั้งข้อความที่ส่งและคำตอบ เรียงจากเก่าไปใหม่ ครั้งละ 30 ข้อความ

```json
{
  "items": [
    { "sender": "user", "text": "สวัสดีครับ" },
    { "sender": "ai", "text": "สวัสดีค่ะ ..." }
  ],
  "nextCursor": "..."
}
```

`sender`: `user` = เรา, `ai` = บอท, `system` = ข้อความอัตโนมัติ, `admin` = แอดมิน

### ดึงเฉพาะข้อความใหม่ (เมื่อรอแอดมิน หรือมีเกิน 30 ข้อความ)

```bash
curl 'https://api.keela-agent.online/api/app/v1/messages?after=<nextCursor>' \
  -H 'Authorization: Bearer <sessionToken>'
```

ใส่ `nextCursor` จากรอบก่อนใน `after` ถ้าไม่มีข้อความใหม่ `items` จะว่าง

## ถ้าได้ error

| HTTP | ต้องทำ |
|---|---|
| 400 | ตรวจ body ห้ามมี field ที่ไม่รู้จัก |
| 401 | สร้าง session ใหม่ (ข้อ 1) |
| 409 `APP_CONVERSATION_BUSY` | รอแล้วส่งใหม่ด้วย `clientMessageId` เดิม |
| 409 `APP_CLIENT_MESSAGE_ID_REUSED` | ใช้ UUID ใหม่ |
| 429 | รอตาม header `Retry-After` |
| 500, 503, timeout | ส่งใหม่ด้วย `clientMessageId` **เดิม** (ไม่คิดเงินซ้ำ) |
