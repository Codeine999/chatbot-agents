import type { KnowledgeItem } from '../../../shared/contracts/chat.types';
import { NEED_INFO_INTENT_KEY } from '../../../shared/knowledge/knowledge-routing.constants';
import type { AiRuntimeSetting } from './ai-runtime.types';

export type AiAnswerPromptInput = Readonly<{
  setting: AiRuntimeSetting;
  ragContext?: readonly KnowledgeItem[];
  modeRules: string;
  /** Tag `need_info` rows as `kind: 'ask_guide'` in ragContext (only when ask-back is active). */
  tagAskGuides?: boolean;
  /** Extra grounded data blocks, escaped like ragContext and never rules. */
  dataSections?: Readonly<Record<string, unknown>>;
}>;

/** The composed prompt with the length of its fixed start, for prompt caching. */
export type AiAnswerPrompt = Readonly<{
  systemInstruction: string;
  cacheableSystemPrefixLength: number;
}>;

export function composeAiAnswerPrompt(input: AiAnswerPromptInput): string {
  return composeCacheableAiAnswerPrompt(input).systemInstruction;
}

/**
 * Same text as `composeAiAnswerPrompt`. Everything before `ragContext` depends
 * only on the setting and the mode; `ragContext` and the data sections change
 * per message.
 */
export function composeCacheableAiAnswerPrompt(
  input: AiAnswerPromptInput,
): AiAnswerPrompt {
  const { setting } = input;

  const fixed = [
    section('systemPrompt', setting.systemPrompt),
    section('ownerPrompt', escapeUntrusted(setting.ownerPrompt ?? '')),
    section('tone', escapeUntrusted(setting.tone ?? '')),
    section('skill', formatSkills(setting.skills)),
    section('responseStyle', formatResponseStyle(setting.responseStyle)),
    // section('promptVersion', String(setting.promptVersion)),
    section('modeRules', input.modeRules),
  ].join('\n\n');
  const perMessage = [
    section(
      'ragContext',
      safeJson(
        toRagContext(input.ragContext ?? [], input.tagAskGuides === true),
      ),
    ),
    ...Object.entries(input.dataSections ?? {}).map(([name, value]) =>
      section(name, safeJson(value)),
    ),
  ].join('\n\n');
  const prefix = `${fixed}\n\n`;

  return {
    systemInstruction: prefix + perMessage,
    cacheableSystemPrefixLength: prefix.length,
  };
}

function formatSkills(skills: AiRuntimeSetting['skills']): string {
  return skills
    .map(
      (skill) =>
        `- ${escapeUntrusted(skill.name)}:\n  ${escapeUntrusted(skill.prompt).replace(/\n/g, '\n  ')}`,
    )
    .join('\n\n');
}

function formatResponseStyle(style: AiRuntimeSetting['responseStyle']): string {
  const length = {
    short:
      'ตอบสั้นเป็นหลัก 1–3 ประโยค ขยายได้เมื่อจำเป็นต้องรักษาเงื่อนไขสำคัญ',
    medium: 'ตอบพร้อมรายละเอียดที่จำเป็น แบ่งย่อหน้าเมื่อเปลี่ยนประเด็น',
    long: 'ตอบแบบยาวอธิบายให้ชัดเจนแต่เฉพาะที่จำเป็นและตรงกับคำถาม',
    adaptive:
      'ปรับความยาวตามคำถาม คำถามสั้นตอบตรงประเด็น คำถามหลายส่วนตอบให้ครบ',
  };
  const emoji = {
    none: 'ไม่ใช้อีโมจิ',
    light: 'ใช้อีโมจิได้เล็กน้อยเมื่อเหมาะกับน้ำเสียง ไม่ต้องใส่ทุกคำตอบ',
    normal: 'ใช้อีโมจิเมื่อช่วยให้อ่านง่ายและเหมาะกับเรื่องที่คุย',
  };
  const particle = {
    ค่ะ: 'ใช้คำลงท้าย "ค่ะ/คะ" ทุกข้อความ ห้ามเปลี่ยนตามคำลงท้ายของลูกค้า',
    ครับ: 'ใช้คำลงท้าย "ครับ" ทุกข้อความ ห้ามเปลี่ยนตามคำลงท้ายของลูกค้า',
  };
  const acknowledgement =
    'ถ้าข้อความลูกค้าเป็นเพียงคำตอบรับสั้นๆ ห้ามขึ้นต้นด้วยคำทักทาย ให้ตอบรับสั้นๆ 1 ประโยค';
  return [
    length[style.targetLength],
    emoji[style.emojiLevel],
    particle[style.politeParticle],
    acknowledgement,
  ].join('\n');
}

function toRagContext(items: readonly KnowledgeItem[], tagAskGuides = false) {
  return items.map((item) => ({
    ref: `${item.source}:${item.id}`,
    source: item.source,
    id: item.id,
    ...(tagAskGuides && item.metadata?.intentKey === NEED_INFO_INTENT_KEY
      ? { kind: 'ask_guide' as const }
      : {}),
    title: item.title ?? '',
    category: item.category ?? '',
    entityKey:
      typeof item.metadata?.entityKey === 'string'
        ? item.metadata.entityKey
        : '',
    topicKey:
      typeof item.metadata?.topicKey === 'string' ? item.metadata.topicKey : '',
    content: item.content ?? '',
    answer: item.answer ?? '',
  }));
}

function section(name: string, content: string): string {
  return `<${name}>\n${content}\n</${name}>`;
}

function safeJson(value: unknown): string {
  return escapeUntrusted(JSON.stringify(value, null, 2));
}

/** Prevent untrusted data from closing or opening prompt section tags. */
function escapeUntrusted(value: string): string {
  return value
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}
