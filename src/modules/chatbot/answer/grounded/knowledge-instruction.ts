import { KNOWLEDGE_RULES } from '../../../ai/prompt/ai-chat.constants';
import { INSUFFICIENT_CONTEXT } from '../../../../shared/knowledge/knowledge-routing.constants';
import type { KnowledgeItem } from '../../../../shared/contracts/chat.types';
import type { AiRuntimeSetting } from '../../../ai/prompt/ai-runtime.types';
import {
  composeCacheableAiAnswerPrompt,
  type AiAnswerPrompt,
} from '../../../ai/prompt/ai-setting-prompt.composer';
import { groundedHandoffRules } from '../fallback/fallback-text';

/** Build immutable grounded instructions from the retrieved DB context. */
export function buildKnowledgeSystemPrompt(params: {
  setting: AiRuntimeSetting;
  items: KnowledgeItem[];
  allowGeneralExit: boolean;
  askBackEnabled?: boolean;
  /** Contextual fallback: ask for the handoff text in the same call. */
  handoff?: Readonly<{
    needInfo: boolean;
    reportedTopics: readonly string[];
  }>;
}): AiAnswerPrompt {
  return composeCacheableAiAnswerPrompt({
    setting: params.setting,
    ragContext: params.items,
    ...(params.askBackEnabled ? { tagAskGuides: true } : {}),
    modeRules: [
      groundedRules(params.askBackEnabled === true, params.allowGeneralExit),
      ...(params.handoff
        ? [
            groundedHandoffRules({
              askBackEnabled: params.askBackEnabled === true,
              needInfo: params.handoff.needInfo,
            }),
          ]
        : []),
    ].join('\n\n'),
    // After ragContext: what staff were already told differs per room.
    ...(params.handoff?.reportedTopics.length
      ? {
          dataSections: { reportedTopics: params.handoff.reportedTopics },
        }
      : {}),
  });
}

/** The rules of both modes; ask-back adds NEED_INFO and CONFLICT. */
function groundedRules(askBack: boolean, generalExit: boolean): string {
  const decisions = [
    'ANSWER: หลักฐานตอบสิ่งที่ลูกค้าถามได้โดยตรง อย่างน้อยหนึ่งคำถาม (directlyAnswered เป็น true)',
    ...(askBack
      ? [
          `NEED_INFO: คำถามขาดรายละเอียดที่ลูกค้าบอกได้เอง และถ้าบอกมาแล้ว หลักฐานหรือขอบเขตบริการใน ownerPrompt ตอบได้จริง
   - ask.question: ถามข้อที่สำคัญที่สุดข้อเดียว 1–2 ประโยค ใช้แนวทางจากแถว ask_guide ที่ตรงเรื่อง ห้ามถามสิ่งที่ลูกค้าบอกแล้ว ห้ามใส่ข้อเท็จจริงที่ไม่มีใน ragContext และห้ามพูดถึงเจ้าหน้าที่
   - ask.missing: รายละเอียดที่ขาด ไม่เกิน 3 รายการ
   - ask.options: ตัวเลือก 2–4 ข้อที่แถว ask_guide ระบุไว้ตรงตัวเท่านั้น ถ้าไม่มีให้เป็น []`,
          'CONFLICT: หลักฐานขัดแย้งกันเองในเรื่องเดียวกัน',
        ]
      : []),
    askBack
      ? `${INSUFFICIENT_CONTEXT}: หลักฐานไม่มีข้อมูลเรื่องนี้ และถามเพิ่มก็ยังตอบไม่ได้ ห้ามใช้ NEED_INFO ถ่วงเวลา`
      : `${INSUFFICIENT_CONTEXT}: หลักฐานไม่มีข้อมูลเรื่องนี้หรือขัดแย้งกันเอง`,
    ...(generalExit
      ? [
          `NOT_BUSINESS: ทักทาย ขอบคุณ คุยเล่น ถามเรื่องตัวผู้ช่วย หรือความรู้ทั่วไปที่ไม่เกี่ยวกับสินค้า บริการ ราคา นโยบาย หรือข้อมูลของร้านเลย ถ้าไม่แน่ใจให้ใช้ ${INSUFFICIENT_CONTEXT}`,
        ]
      : []),
  ];
  const example = JSON.stringify({
    askedAbout: 'สิ่งที่ลูกค้าถาม',
    directlyAnswered: true,
    decision: 'ANSWER',
    answer: 'คำตอบภาษาไทย',
    evidenceIds: ['SOURCE:ID'],
    unanswered: [],
    ...(askBack ? { ask: { question: '', missing: [], options: [] } } : {}),
  });
  return [
    askBack
      ? `${KNOWLEDGE_RULES}\n- แถวที่มี kind="ask_guide" คือแนวทางถามกลับ ใช้กับ NEED_INFO เท่านั้น ห้ามใช้เป็นข้อเท็จจริงหรือหลักฐานของคำตอบ`
      : KNOWLEDGE_RULES,
    `เลือก decision ตามลำดับ:\n${decisions.map((text, i) => `${i + 1}. ${text}`).join('\n')}`,
    `คืน JSON เท่านั้น ใส่ทุกคีย์ คีย์ที่ไม่ใช้ให้เป็นค่าว่าง:
${example}
- evidenceIds: คัดลอกค่า ref ของแถวที่ใช้ตอบจาก ragContext ตรงตัว ห้ามสร้างเอง
- unanswered: คำถามที่หลักฐานตอบไม่ได้ สั้น ๆ ไม่เกิน 3 รายการ และไม่ต้องเขียนใน answer ว่าไม่มีข้อมูล ระบบจะแจ้งลูกค้าเองว่าเจ้าหน้าที่จะตรวจสอบส่วนนี้`,
  ].join('\n\n');
}
