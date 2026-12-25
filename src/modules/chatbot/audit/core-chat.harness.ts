/**
 * In-process harness for the core chat loop: LINE inbound text/postback ->
 * session/mute -> rule -> rich menu -> retrieval (lexical + micro + vector)
 * -> LLM -> ChatResponse.
 *
 * Everything inside the loop is the real service. Only the boundaries are
 * mocked: Prisma, Redis, the embedding adapter, the generation provider and
 * the LINE Messaging API. No outbound call can leave this process.
 */
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { NotificationService } from '../../admin/notification/notification.service';
import type { RegistrationFlowService } from '../../registration/registration-flow.service';
import type { AiBudgetService } from '../../usage/rate-limit/ai-budget.service';
import type { UsersAiProviderService } from '../../ai/users-ai-provider.service';
import type { EmbeddingService } from '../../ai/embedding/embedding.service';
import type { AnswerPatternVectorRepository } from '../../ai/embedding/answer-pattern-vector.repository';
import type { MicroKnowledgeVectorRepository } from '../../ai/embedding/micro-knowledge-vector.repository';
import type { AnswerPatternCacheService } from '../../knowledge/answer-pattern-cache.service';
import type { RichMenuReplyCacheService } from '../menu/rich-menu-reply-cache.service';
import type { KnowledgeRecord } from '../../knowledge/answer-pattern.service';

import { AnswerPatternService } from '../../knowledge/answer-pattern.service';
import { MicroKnowledgeService } from '../../knowledge/micro-knowledge.service';
import { SemanticSearchService } from '../../knowledge/semantic-search.service';
import { KnowledgeRetrievalService } from '../../knowledge/knowledge-retrieval.service';
import { RuleIntentService } from '../intent/rule-intent.service';
import { AiIntentClassifierService } from '../intent/ai-intent-classifier.service';
import { IntentRouterService } from '../intent/intent-router.service';
import { AiChatService } from '../answer/answer.service';
import { ChatbotService } from '../chatbot.service';
import { UserSessionService } from '../../session/user-session.service';
import { ChannelHandoffRegistry } from '../../session/channel-handoff.registry';
import { LineHandoffHandler } from '../../channels/line/handoff/line-handoff.handler';
import { ReplyTemplateService } from '../../../shared/templates/answer-template.service';
import { StickerIntentService } from '../intent/sticker-intent.service';
import { TurnMetaStore } from '../state/turn-meta.store';
import type { DecisionTraceService } from '../../decision-log/decision-trace.service';
import type { ChatResponse } from '../../../shared/contracts/chat.types';
import type { ConversationHistoryService } from '../context/conversation-history.service';

export type VectorRow = {
  id: string;
  title: string;
  description?: string | null;
  category?: string | null;
  intentKey?: string | null;
  entityKey?: string | null;
  topicKey?: string | null;
  answer: string;
  priority?: number;
  score: number;
  renderMode?: 'direct' | 'rewrite';
  tenantId?: string | null;
  language?: string;
  questionExamples?: string[];
};

export type HarnessOptions = {
  env?: Record<string, string>;
  patterns?: KnowledgeRecord[];
  micro?: KnowledgeRecord[];
  patternVectors?: VectorRow[];
  microVectors?: VectorRow[];
  /** Cache snapshot used by the zero-DB DIRECT path. Defaults to `patterns`. */
  cached?: KnowledgeRecord[] | null;
  menuReplies?: { key: string; label: string; replyText: string }[];
  /** Queue of provider replies, consumed in order. */
  generations?: string[];
  aiSetting?: Record<string, unknown> | null;
  budgetAllows?: boolean;
  /** Receives what a turn reports; absent means no trace, as in most audits. */
  decisionTrace?: DecisionTraceService;
  /** The room's stored messages (DB); absent means none, as before. */
  history?: Pick<ConversationHistoryService, 'recent'>;
};

export const pattern = (
  overrides: Partial<KnowledgeRecord> = {},
): KnowledgeRecord => ({
  id: 'pattern-1',
  tenantId: null,
  title: 'แพตเทิร์น',
  description: null,
  category: null,
  intentKey: null,
  entityKey: null,
  topicKey: null,
  keywords: [],
  questionExamples: [],
  answer: 'คำตอบ',
  language: 'th',
  renderMode: 'DIRECT',
  priority: 0,
  active: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

export const vector = (overrides: Partial<VectorRow> = {}): VectorRow => ({
  id: 'vector-1',
  title: 'เวกเตอร์',
  description: null,
  category: null,
  intentKey: null,
  entityKey: null,
  topicKey: null,
  answer: 'คำตอบเวกเตอร์',
  priority: 0,
  score: 0.8,
  renderMode: 'direct',
  tenantId: null,
  language: 'th',
  questionExamples: [],
  ...overrides,
});

/** The prompt's ragContext rows, with `source` and `id` split out of `ref`. */
function evidenceRows(instruction: string) {
  const block = /<ragContext>\n([\s\S]*?)\n<\/ragContext>/u.exec(instruction);
  const rows = block ? (JSON.parse(block[1]) as { ref: string }[]) : [];
  return rows.map((row) => {
    const at = row.ref.indexOf(':');
    return { ...row, source: row.ref.slice(0, at), id: row.ref.slice(at + 1) };
  });
}

/** Minimal Redis good enough for sessions, mute, context and TurnMeta keys. */
export function fakeRedis() {
  const store = new Map<string, string>();
  const hashes = new Map<string, Record<string, string>>();
  const multi = () => {
    const ops: (() => void)[] = [];
    const chain = {
      hset: (key: string, fields: Record<string, string>) => {
        ops.push(() => hashes.set(key, { ...hashes.get(key), ...fields }));
        return chain;
      },
      hdel: (key: string, field: string) => {
        ops.push(() => {
          const hash = { ...hashes.get(key) };
          delete hash[field];
          hashes.set(key, hash);
        });
        return chain;
      },
      expire: () => chain,
      exec: () => {
        ops.forEach((op) => op());
        return Promise.resolve([[null, 1]]);
      },
    };
    return chain;
  };
  return {
    store,
    hashes,
    multi,
    hgetall: jest.fn((key: string) =>
      Promise.resolve({ ...hashes.get(key) } as Record<string, string>),
    ),
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    getex: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    del: jest.fn((key: string) => {
      store.delete(key);
      hashes.delete(key);
      return Promise.resolve(1);
    }),
    lrange: jest.fn(() => Promise.resolve([] as string[])),
    eval: jest.fn(() => Promise.resolve(1)),
  };
}

export function buildHarness(options: HarnessOptions = {}) {
  const env: Record<string, string> = {
    AUTO_MUTE_WHEN_REPLY: '10m',
    // Most fixtures are keyword-only (no vector rows), so the vector
    // confidence gate is off unless a test sets the production threshold.
    KNOWLEDGE_RAG_MIN_VECTOR_SIMILARITY: '0',
    ...options.env,
  };
  const config = {
    get: (key: string) => env[key],
    getOrThrow: (key: string) => {
      if (env[key] === undefined) throw new Error(`missing ${key}`);
      return env[key];
    },
  } as unknown as ConfigService;

  const patterns = options.patterns ?? [];
  const micro = options.micro ?? [];
  const cached = options.cached === undefined ? patterns : options.cached;

  const answerPatternFindMany = jest.fn(({ take }: { take?: number } = {}) =>
    Promise.resolve(patterns.slice(0, take ?? patterns.length)),
  );
  const microFindMany = jest.fn(({ take }: { take?: number } = {}) =>
    Promise.resolve(micro.slice(0, take ?? micro.length)),
  );
  const conversationUpdateMany = jest.fn(() => Promise.resolve({ count: 1 }));
  const conversationCount = jest.fn(() => Promise.resolve(0));

  const prisma = {
    answerPattern: { findMany: answerPatternFindMany },
    microKnowledge: { findMany: microFindMany },
    aiSetting: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.aiSetting === undefined
            ? { systemPrompt: null, fallbackMessage: null, promptVersion: 1 }
            : options.aiSetting,
        ),
      ),
    },
    lineConversation: {
      updateMany: conversationUpdateMany,
      count: conversationCount,
    },
  } as unknown as PrismaService;

  // --- provider boundary ----------------------------------------------------
  const generations = [...(options.generations ?? [])];
  const generate = jest.fn((request: { systemInstruction?: string }) => {
    const text = generations.shift();
    if (text === undefined) {
      throw new Error('harness: provider called more times than scripted');
    }
    // Older audit fixtures script answer text. Represent that answer using the
    // grounded response contract while keeping classifier/general replies raw.
    if (
      request.systemInstruction?.includes('"decision":"ANSWER"') &&
      !text.trim().startsWith('{') &&
      text !== 'INSUFFICIENT_CONTEXT.'
    ) {
      const items = evidenceRows(request.systemInstruction);
      return Promise.resolve({
        text: JSON.stringify(
          text === 'INSUFFICIENT_CONTEXT'
            ? { decision: 'INSUFFICIENT_CONTEXT', answer: '', evidenceIds: [] }
            : {
                directlyAnswered: true,
                decision: 'ANSWER',
                answer: text,
                evidenceIds: items.map((item) => `${item.source}:${item.id}`),
              },
        ),
      });
    }
    return Promise.resolve({ text });
  });
  const provider = { generate } as unknown as UsersAiProviderService;

  const embedQuery = jest.fn(() =>
    Promise.resolve({ values: [0.1, 0.2, 0.3], model: 'test-embedding' }),
  );
  const embedding = { embedQuery } as unknown as EmbeddingService;

  const patternVectorSearch = jest.fn(() =>
    Promise.resolve(options.patternVectors ?? []),
  );
  const microVectorSearch = jest.fn(() =>
    Promise.resolve(options.microVectors ?? []),
  );

  const tryConsume = jest.fn(() =>
    Promise.resolve(options.budgetAllows ?? true),
  );
  const budget = { tryConsume } as unknown as AiBudgetService;

  // --- real services --------------------------------------------------------
  const answerPatterns = new AnswerPatternService(prisma, config);
  const cacheGetAll = jest.fn(() => cached ?? []);
  // null = no fresh snapshot, so lexical search reads the (mocked) database.
  const patternCache = {
    getAll: cacheGetAll,
    snapshot: () => null,
  } as unknown as AnswerPatternCacheService;
  const microKnowledge = new MicroKnowledgeService(
    prisma,
    answerPatterns,
    config,
  );
  const semantic = new SemanticSearchService(
    embedding,
    { search: patternVectorSearch } as unknown as AnswerPatternVectorRepository,
    { search: microVectorSearch } as unknown as MicroKnowledgeVectorRepository,
    config,
  );
  const retrieval = new KnowledgeRetrievalService(
    answerPatterns,
    patternCache,
    semantic,
    microKnowledge,
    config,
  );

  const menuRows = options.menuReplies ?? [];
  const menuCache = {
    byKey: (key: string) => {
      const row = menuRows.find((reply) => reply.key === key);
      return row ? { ...row, via: 'POSTBACK' as const } : null;
    },
    byLabel: (text: string) => {
      const row = menuRows.find(
        (reply) =>
          reply.label.trim().toLocaleLowerCase() ===
          text.trim().toLocaleLowerCase(),
      );
      return row ? { ...row, via: 'LABEL' as const } : null;
    },
    labels: () => menuRows.map((reply) => reply.label),
  } as unknown as RichMenuReplyCacheService;

  const classifier = new AiIntentClassifierService(budget, provider);
  const router = new IntentRouterService(
    new RuleIntentService(),
    retrieval,
    classifier,
    menuCache,
    undefined,
    config,
    options.history as ConversationHistoryService | undefined,
  );
  const aiChat = new AiChatService(prisma, retrieval, budget, provider, config);

  const redis = fakeRedis();
  const notifyAdminRequired = jest.fn(() => Promise.resolve(undefined));
  const handoffs = new ChannelHandoffRegistry();
  const sessions = new UserSessionService(redis as never, config, handoffs);
  new LineHandoffHandler(
    handoffs,
    prisma,
    { notifyAdminRequired } as unknown as NotificationService,
    sessions,
  ).onModuleInit();

  const registrationStart = jest.fn(() => Promise.resolve('เริ่มสมัคร'));
  const registrationHandle = jest.fn(() => Promise.resolve('กรอกต่อ'));
  const registration = {
    start: registrationStart,
    handle: registrationHandle,
  } as unknown as RegistrationFlowService;

  // Defaults to on unless the test sets PHATIC_FAST_PATH_ENABLED=false.
  const turnMeta = new TurnMetaStore(redis as never, config);

  const chatbot = new ChatbotService(
    router,
    sessions,
    registration,
    new ReplyTemplateService(),
    aiChat,
    new StickerIntentService(),
    menuCache,
    config,
    options.decisionTrace,
    turnMeta,
    options.history as ConversationHistoryService | undefined,
  );

  /**
   * What delivery finalization does once a reply is accepted: remember what
   * the assistant did. An empty reply is never delivered, so nothing is kept.
   */
  const deliver = async (conversationId: string, response: ChatResponse) => {
    if (!response.text || !response.assistantAct) return;
    await turnMeta.markAssistant(
      conversationId,
      response.assistantAct,
      response.askedText,
    );
  };

  /** System instruction of the nth (default: last) generation call. */
  const systemInstruction = (index = -1): string => {
    const calls = generate.mock.calls as unknown as {
      systemInstruction: string;
    }[][];
    const call = index < 0 ? calls.at(index) : calls[index];
    return call?.[0]?.systemInstruction ?? '';
  };

  const ragContext = (index = -1) => evidenceRows(systemInstruction(index));

  return {
    chatbot,
    router,
    turnMeta,
    deliver,
    retrieval,
    aiChat,
    sessions,
    answerPatterns,
    redis,
    spies: {
      generate,
      embedQuery,
      tryConsume,
      patternVectorSearch,
      microVectorSearch,
      answerPatternFindMany,
      microFindMany,
      cacheGetAll,
      conversationUpdateMany,
      conversationCount,
      notifyAdminRequired,
      registrationStart,
      registrationHandle,
    },
    /** System instruction of the nth (default: last) generation call. */
    systemInstruction,
    ragContext,
  };
}

export type Harness = ReturnType<typeof buildHarness>;
