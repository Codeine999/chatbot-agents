import type { AiResponseStyle, AiSkill } from '../ai-setting/ai-setting-config';
import type { AskBackMode } from '../../chatbot/ask-back/ask-back-mode';

export type AiRuntimeSetting = {
  systemPrompt: string;
  ownerPrompt?: string;
  tone?: string;
  skills: AiSkill[];
  responseStyle: AiResponseStyle;
  promptVersion: number;
  fallbackMessage: string;
  askBackMode?: AskBackMode;
};
