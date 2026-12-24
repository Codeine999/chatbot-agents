import { KNOWLEDGE_RULES } from '../../../ai/prompt/ai-chat.constants';
import { INSUFFICIENT_CONTEXT } from '../../../../shared/knowledge/knowledge-routing.constants';
import type { KnowledgeItem } from '../../../../shared/contracts/chat.types';
import type { AiRuntimeSetting } from '../../../ai/prompt/ai-runtime.types';
import {
  composeCacheableAiAnswerPrompt,
  type AiAnswerPrompt,
} from '../../../ai/prompt/ai-setting-prompt.composer';

// Both prompts are built from these pieces. The text is part of the model's
// contract: whitespace (including trailing spaces) is kept exactly as tested.

const EVIDENCE_STYLE = `AnswerPattern เป็นคำตอบที่ผ่านการดูแล; MicroKnowledge เป็นข้อเท็จจริงที่นำมาประกอบกันได้ เรียบเรียงคำตอบให้เข้ากับคำถามของลูกค้าได้
          ไม่จำเป็นต้องคัดลอกทั้งประโยค แต่ห้ามเพิ่มหรือเปลี่ยนข้อเท็จจริง และต้องคงเงื่อนไขหรือข้อจำกัดที่หลักฐานระบุไว้`;
const ANSWER_LAYOUT =
  'ตอบประเด็นหลักก่อนและเว้นบรรทัดระหว่างประเด็นอย่างเป็นธรรมชาติ';

const CITE_EVIDENCE = `ใช้ ANSWER เฉพาะเมื่อ directlyAnswered เป็น true และข้อมูลที่อ้างใน evidenceIds รองรับคำตอบทุกข้อ
         ให้คัดลอกค่า ref จากรายการใน ragContext ลง evidenceIds ตรงตัว (รวม source และเครื่องหมาย :)
         ห้ามสร้าง ID เอง`;

const PARTIAL_ANSWER = `ถ้าข้อความมีหลายคำถามและหลักฐานตอบได้เพียงบางคำถาม ให้ใช้ ANSWER ตอบเฉพาะคำถามที่หลักฐานระบุโดยตรง
         แล้วใส่คำถามที่ตอบไม่ได้ลงใน unanswered (ข้อความสั้น ๆ คำถามละหนึ่งรายการ ไม่เกิน 3 รายการ)
         ห้ามเดา ห้ามตอบแทนด้วยสิ่งใกล้เคียง และไม่ต้องเขียนใน answer ว่าส่วนนั้นไม่มีข้อมูล
         ระบบจะแจ้งลูกค้าเองว่าเจ้าหน้าที่จะตรวจสอบส่วนที่เหลือ ถ้าตอบได้ครบทุกคำถามให้ unanswered เป็น []`;

const NOT_BUSINESS_WHEN = [
  'เฉพาะเมื่อข้อความล่าสุดของลูกค้าเป็นการทักทาย ขอบคุณ คุยเล่น ถามเกี่ยวกับตัวผู้ช่วยเอง',
  'หรือความรู้ทั่วไปที่ไม่ต้องใช้ข้อมูลของร้านเลย ถ้าเกี่ยวกับสินค้า บริการ ราคา การสั่งซื้อ การชำระเงิน การจัดส่ง',
  'นโยบาย หรือข้อมูลของร้านแม้เพียงบางส่วน หรือไม่แน่ใจ',
] as const;

const EMPTY_ASK = { question: '', missing: [], options: [] };

/** `evidence` names which ragContext rows may prove the answer. */
function askedAboutRule(evidence: string): string {
  return `askedAbout คือสิ่งที่ลูกค้าถามถึงจริง ๆ สั้น ๆ; directlyAnswered เป็น true
          เฉพาะเมื่อ${evidence}ระบุ askedAbout เองโดยตรง ไม่ใช่สิ่งทดแทนหรือบริการอื่นที่ใกล้เคียง
          ถ้าข้อความมีหลายคำถาม directlyAnswered เป็น true เมื่อหลักฐานตอบได้โดยตรงอย่างน้อยหนึ่งคำถาม`;
}

/** One example line of the JSON reply; `ask` is present only in ask-back mode. */
function example(
  label: string,
  decision: string,
  fields: { answered?: boolean; answer?: string; evidenceIds?: string[] },
  ask?: object,
): string {
  const reply = {
    askedAbout: 'สิ่งที่ลูกค้าถาม',
    directlyAnswered: fields.answered ?? false,
    decision,
    answer: fields.answer ?? '',
    evidenceIds: fields.evidenceIds ?? [],
    unanswered: [],
    ...(ask ? { ask } : {}),
  };
  return `\n          ${label}: ${JSON.stringify(reply)}`;
}

/** Build immutable grounded instructions from the retrieved DB context. */
export function buildKnowledgeSystemPrompt(params: {
  setting: AiRuntimeSetting;
  items: KnowledgeItem[];
  allowGeneralExit: boolean;
  askBackEnabled?: boolean;
}): AiAnswerPrompt {
  return composeCacheableAiAnswerPrompt({
    setting: params.setting,
    ragContext: params.items,
    ...(params.askBackEnabled ? { tagAskGuides: true } : {}),
    modeRules: (params.askBackEnabled
      ? askBackRules(params.allowGeneralExit)
      : groundedRules(params.allowGeneralExit)
    ).join('\n\n'),
  });
}

/** The three-decision prompt used when ask-back is off. */
function groundedRules(allowGeneralExit: boolean): string[] {
  const answered = {
    answered: true,
    answer: 'คำตอบภาษาไทย',
    evidenceIds: ['SOURCE:ID'],
  };
  return [
    KNOWLEDGE_RULES,
    `${EVIDENCE_STYLE} \n          ${ANSWER_LAYOUT}`,

    // The trailing spaces before each line break are part of the tested prompt.
    [
      'หลักฐานต้องระบุสิ่งที่ลูกค้าถามโดยตรง (มี ไม่มี ราคา เวลา หรือเงื่อนไขของสิ่งนั้น) จึงตอบได้ และเสริมทางเลือกที่หลักฐานระบุไว้ได้ ',
      'ถ้าหลักฐานกล่าวถึงเพียงสิ่งอื่นที่ใกล้เคียงหรือใช้แทนกันได้ ให้ใช้ INSUFFICIENT_CONTEXT ',
      'ห้ามตอบด้วยสิ่งทดแทน เช่น ถามว่าในห้องมีเครื่องชงกาแฟไหม แต่หลักฐานมีแค่กาต้มน้ำ',
    ].join('\n          '),

    'คืน JSON เท่านั้น ตามรูปแบบใดรูปแบบหนึ่ง:' +
      example('ตอบได้', 'ANSWER', answered) +
      example('หลักฐานไม่พอ', INSUFFICIENT_CONTEXT, {}) +
      (allowGeneralExit
        ? example('ไม่ใช่เรื่องของร้าน', 'NOT_BUSINESS', {})
        : ''),

    askedAboutRule('หลักฐาน'),
    `${CITE_EVIDENCE} หากข้อมูลขาดหรือขัดแย้งให้ใช้ INSUFFICIENT_CONTEXT`,
    PARTIAL_ANSWER,
    ...(allowGeneralExit
      ? [
          `ใช้ NOT_BUSINESS ${NOT_BUSINESS_WHEN.join('\n         ')} ให้ใช้ INSUFFICIENT_CONTEXT ห้ามใช้ NOT_BUSINESS`,
        ]
      : []),
  ];
}

/** The five-decision prompt used when the company's ask-back mode is shadow or on. */
function askBackRules(allowGeneralExit: boolean): string[] {
  const answered = {
    answered: true,
    answer: 'คำตอบภาษาไทย',
    evidenceIds: ['SOURCE:ID'],
  };
  return [
    KNOWLEDGE_RULES,
    `${EVIDENCE_STYLE}\n          ${ANSWER_LAYOUT}
          หมายเหตุ: รายการใน ragContext ที่มี kind="ask_guide" คือแนวทางการถามกลับของร้านเท่านั้น ห้ามนำมาตอบเป็นข้อเท็จจริง`,

    `ลำดับการตัดสินใจ (พิจารณาตามลำดับ 1 → 5):
1. ANSWER: หลักฐานใน ragContext (ที่ไม่ใช่ kind="ask_guide") ระบุสิ่งที่ลูกค้าถามโดยตรงและชัดเจน (ไม่คลุมเครือและไม่ขัดแย้ง) ห้ามตอบด้วยสิ่งทดแทนหรือบริการอื่นที่ใกล้เคียง และห้ามนำแถว kind="ask_guide" มาตอบเป็นข้อเท็จจริง
2. NEED_INFO: ใช้เฉพาะเมื่อครบทั้งสองข้อ:
   (ก) คำถามของลูกค้ายังขาดรายละเอียดที่ลูกค้าบอกได้เอง หรือคำถามกว้างจนหลักฐานหลายแถวให้คำตอบต่างกัน
   (ข) หากลูกค้าให้รายละเอียดนั้นเพิ่ม หลักฐานในระบบหรือขอบเขตบริการตาม ownerPrompt มีข้อมูลตอบได้จริง
   - ถามเพียง 1 คำถามที่สำคัญที่สุด สั้น สุภาพ เป็นธรรมชาติ (1–2 ประโยค) ใส่ใน ask.question
   - ถ้าใน ragContext มีแถว kind="ask_guide" ที่ตรงเรื่อง ให้ใช้แนวทางการถามจากแถวนั้นโดยปรับให้เข้ากับสิ่งที่ลูกค้าบอกมาแล้ว
   - ห้ามถามซ้ำข้อมูลที่ลูกค้าบอกไปแล้วในประวัติแชท
   - ask.missing ใส่ชื่อรายละเอียดที่ขาดสั้น ๆ (ไม่เกิน 3 รายการ)
   - ask.options คัดเฉพาะตัวเลือกที่แถว kind="ask_guide" ระบุไว้ตรงตัว ใส่เมื่อมีอย่างน้อย 2 ตัวเลือก (ไม่เกิน 4 ข้อ) ห้ามนำชื่อหรือเส้นทางจากแถวอื่นมาเป็นตัวเลือก ถ้าไม่มีให้เป็น []
   - ห้ามแต่งข้อเท็จจริง ราคา เวลา หรือเงื่อนไขที่ไม่มีใน ragContext ลงใน ask.question และห้ามพูดถึงแอดมินหรือเจ้าหน้าที่ว่าจะเข้ามาดูแล
3. CONFLICT: หลักฐานสองแถวขึ้นไปให้ข้อเท็จจริงขัดแย้งกันเองในเรื่องเดียวกัน ซึ่งต่อให้ลูกค้าให้ข้อมูลเพิ่มก็แก้ไม่ได้ ห้ามใช้ NEED_INFO ให้ใช้ CONFLICT
4. ${INSUFFICIENT_CONTEXT}: ไม่มีข้อมูลเรื่องนี้ใน ragContext และต่อให้ลูกค้าให้ข้อมูลเพิ่มก็ยังตอบไม่ได้ (เช่น ไม่มีข้อมูลราคา สถานะเรียลไทม์ หรือบริการที่ไม่มีในหลักฐาน) ห้ามใช้ NEED_INFO เพื่อถ่วงเวลา${
      allowGeneralExit
        ? `\n5. NOT_BUSINESS: ใช้${NOT_BUSINESS_WHEN.join(' ')} ห้ามใช้ NOT_BUSINESS`
        : ''
    }`,

    'คืน JSON เท่านั้น ตามรูปแบบใดรูปแบบหนึ่ง (ต้องใส่ทุกคีย์รวมทั้ง ask เสมอ โดย decision ที่ไม่ใช่ NEED_INFO ให้ใส่ ask เป็น {"question":"","missing":[],"options":[]}):' +
      example('ตอบได้', 'ANSWER', answered, EMPTY_ASK) +
      example(
        'ถามข้อมูลเพิ่ม',
        'NEED_INFO',
        { evidenceIds: ['SOURCE:ID'] },
        {
          question: 'คำถามสั้นๆ 1 คำถาม',
          missing: ['รายละเอียดที่ขาด'],
          options: [],
        },
      ) +
      example('ข้อมูลขัดแย้ง', 'CONFLICT', {}, EMPTY_ASK) +
      example('หลักฐานไม่พอ', INSUFFICIENT_CONTEXT, {}, EMPTY_ASK) +
      (allowGeneralExit
        ? example('ไม่ใช่เรื่องของร้าน', 'NOT_BUSINESS', {}, EMPTY_ASK)
        : ''),

    askedAboutRule('หลักฐานที่ไม่ใช่ kind="ask_guide" '),
    CITE_EVIDENCE,
    PARTIAL_ANSWER,
  ];
}
