import { defaultAiMaxOutputTokens } from './ai-provider.constants';

export const AI_GENERATION_CONFIG = {
  temperature: Number(process.env.GEMINI_TEMPERATURE || 0.5),
  get maxOutputTokens() {
    return defaultAiMaxOutputTokens();
  },
  httpOptions: {
    timeout: Number(process.env.GEMINI_ANSWER_TIMEOUT_MS || 12_000),
  },
};
