-- ทำไมรอบ 2 ตอบไวกว่ารอบ 1 (อ่านอย่างเดียว ไม่แก้ข้อมูล)
-- แยกรอบจากชื่อห้องทดสอบ: "eval-bks500 B###" = รอบ 1, "eval-bks500-r2 B###" = รอบ 2
-- latencyMs = เวลาตั้งแต่เริ่มประมวลผลจนได้คำตอบ (ไม่รวมเครือข่าย จึงน้อยกว่าเวลาที่วัดจากฝั่งยิง)

-- 1) ภาพรวมต่อรอบ: เวลารวม เวลาที่รอ AI และเวลาส่วนที่เหลือ (ค้นข้อมูล ฐานข้อมูล ฯลฯ)
WITH turns AS (
  SELECT CASE WHEN c."displayName" LIKE 'eval-bks500-r2 %' THEN 2 ELSE 1 END AS round,
         d.*
  FROM "decisionLogs" d
  JOIN "channelContacts" c ON d."userId" = 'app:' || c.id::text
  WHERE c."displayName" LIKE 'eval-bks500%'
), timed AS (
  SELECT t.*,
         COALESCE((SELECT SUM((n->'data'->>'latencyMs')::numeric)
                   FROM jsonb_array_elements(t.trace::jsonb) n
                   WHERE n->>'stage' = 'llm'), 0) AS "llmMs"
  FROM turns t
)
SELECT round,
       COUNT(*)                                                                AS turns,
       ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs")::numeric) AS median_total_ms,
       ROUND(AVG("latencyMs"))                                                 AS avg_total_ms,
       ROUND(AVG("llmMs"))                                                     AS avg_llm_ms,
       ROUND(AVG("latencyMs" - "llmMs"))                                       AS avg_other_ms,
       ROUND(AVG("llmCallCount"), 2)                                           AS avg_llm_calls,
       ROUND(AVG("llmInputTokens"))                                            AS avg_input_tokens,
       ROUND(AVG("llmOutputTokens"))                                           AS avg_output_tokens
FROM timed
GROUP BY round
ORDER BY round;

-- 2) การเรียก AI แยกตามขั้นตอนและโมเดล: ขั้นไหนเร็วขึ้น และใช้ prompt cache ได้มากขึ้นไหม
SELECT CASE WHEN c."displayName" LIKE 'eval-bks500-r2 %' THEN 2 ELSE 1 END AS round,
       n->'data'->>'during'                                                AS step,
       n->'data'->>'model'                                                 AS model,
       COUNT(*)                                                            AS calls,
       ROUND(percentile_cont(0.5) WITHIN GROUP (
             ORDER BY (n->'data'->>'latencyMs')::numeric)::numeric)        AS median_ms,
       ROUND(AVG((n->'data'->>'promptTokens')::numeric))                   AS avg_prompt_tokens,
       ROUND(AVG(COALESCE((n->'data'->>'cachedInputTokens')::numeric, 0))) AS avg_cached_tokens,
       ROUND(AVG((n->'data'->>'outputTokens')::numeric))                   AS avg_output_tokens,
       COUNT(*) FILTER (WHERE n->'data'->>'status' = 'failed')             AS failed
FROM "decisionLogs" d
JOIN "channelContacts" c ON d."userId" = 'app:' || c.id::text
CROSS JOIN LATERAL jsonb_array_elements(d.trace::jsonb) n
WHERE c."displayName" LIKE 'eval-bks500%'
  AND n->>'stage' = 'llm'
GROUP BY 1, 2, 3
ORDER BY 2, 3, 1;

-- 3) เวลาแยกตามวิธีตอบ: แต่ละรอบใช้วิธีไหนกี่ข้อ และใช้เวลาเท่าไร
SELECT CASE WHEN c."displayName" LIKE 'eval-bks500-r2 %' THEN 2 ELSE 1 END AS round,
       COALESCE(d."answerMode", d."answerType")                            AS answer_mode,
       COUNT(*)                                                            AS turns,
       ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY d."latencyMs")::numeric) AS median_ms,
       ROUND(AVG(d."llmCallCount"), 2)                                     AS avg_llm_calls
FROM "decisionLogs" d
JOIN "channelContacts" c ON d."userId" = 'app:' || c.id::text
WHERE c."displayName" LIKE 'eval-bks500%'
GROUP BY 1, 2
ORDER BY 2, 1;
