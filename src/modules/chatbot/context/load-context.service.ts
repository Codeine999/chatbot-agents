import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../../infra/redis/redis.module';
import {
  ChatContextMessage,
  ChatResponse,
  ChatResponseSource,
} from '../../../shared/contracts/chat.types';
import { redactBotReply, redactPii } from '../../../utils/text.utils';
import type { CatalogRef } from '../../products/search/product-search.types';
import { z } from 'zod';

const CONTEXT_KEY_PREFIX = 'chat:context:';
const CONTEXT_TTL_SEC = 30 * 60;
const MAX_CONTEXT_MESSAGES = 6;
const MAX_CONTEXT_TURNS = MAX_CONTEXT_MESSAGES / 2;
const MAX_STORED_MESSAGE_CHARACTERS = 4_000;

type StoredChatTurn = {
  version: 1;
  eventId: string;
  createdAt: number;
  userText: string;
  assistantText: string;
  assistantSource: ChatResponseSource;
  catalogRefs?: readonly CatalogRef[];
  /** Optional: turns stored before the flag existed read as not clarifying. */
  clarifying?: true;
};

export type AppendContextTurnParams = Readonly<{
  conversationId: string;
  eventId: string;
  userText: string;
  response: ChatResponse;
  createdAt?: number;
}>;

@Injectable()
export class LoadContextService {
  private readonly logger = new Logger(LoadContextService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /**
   * Loads at most six previously delivered messages in chronological order.
   * Reading does not extend the TTL; only a successfully delivered new turn
   * starts another 30-minute context window.
   */
  async load(conversationId: string): Promise<ChatContextMessage[]> {
    if (!conversationId) return [];

    try {
      const values = await this.redis.lrange(
        this.contextKey(conversationId),
        -MAX_CONTEXT_TURNS,
        -1,
      );

      const messages: ChatContextMessage[] = [];

      for (const value of values) {
        const turn = this.parseTurn(value);
        if (!turn) continue;

        messages.push(
          {
            role: 'user',
            text: turn.userText,
            source: 'USER',
            createdAt: turn.createdAt,
          },
          {
            role: 'assistant',
            text: turn.assistantText,
            source: turn.assistantSource,
            createdAt: turn.createdAt,
            catalogRefs: this.catalogRefs(turn.catalogRefs),
            ...(turn.clarifying === true ? { clarifying: true as const } : {}),
          },
        );
      }

      return messages.slice(-MAX_CONTEXT_MESSAGES);
    } catch (error) {
      // Context is an optional cache. Redis trouble must not stop a LINE reply.
      this.logger.warn(
        `failed to load chat context for conversation=${conversationId}: ${String(error)}`,
      );
      return [];
    }
  }

  /**
   * Stores one complete delivered turn atomically, keeps only three turns
   * (six role messages), and applies a sliding 30-minute TTL.
   */
  async appendTurn(params: AppendContextTurnParams): Promise<boolean> {
    const { conversationId, eventId, response } = params;
    const userText = this.prepareText(redactPii(params.userText));
    // The bot's reply keeps KB phone numbers (call center) so a follow-up can
    // repeat them; only numbers the customer typed in this turn are removed.
    const assistantText = this.prepareText(
      redactBotReply(response.text, params.userText),
    );

    if (
      response.contextPolicy !== 'INCLUDE' ||
      !conversationId ||
      !eventId ||
      !userText ||
      !assistantText
    ) {
      return false;
    }

    const turn: StoredChatTurn = {
      version: 1,
      eventId,
      createdAt: params.createdAt ?? Date.now(),
      userText,
      assistantText,
      assistantSource: response.source,
      catalogRefs: this.catalogRefs(response.catalogRefs),
      ...(response.clarifying === true ? { clarifying: true as const } : {}),
    };

    const key = this.contextKey(conversationId);

    try {
      // Delivery repair can replay a turn; keep it once and preserve event order.
      await this.redis.eval(
        `
        local turns = {}
        local incoming = cjson.decode(ARGV[1])
        for _, raw in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do
          local ok, item = pcall(cjson.decode, raw)
          if ok and item.eventId ~= incoming.eventId then table.insert(turns, item) end
        end
        table.insert(turns, incoming)
        table.sort(turns, function(a,b) return a.createdAt < b.createdAt end)
        redis.call('DEL', KEYS[1])
        for i = math.max(1, #turns - tonumber(ARGV[2]) + 1), #turns do
          redis.call('RPUSH', KEYS[1], cjson.encode(turns[i]))
        end
        redis.call('EXPIRE', KEYS[1], ARGV[3])
        return 1
      `,
        1,
        key,
        JSON.stringify(turn),
        MAX_CONTEXT_TURNS,
        CONTEXT_TTL_SEC,
      );

      return true;
    } catch (error) {
      // The LINE reply has already been delivered at this point. Never throw,
      // because retrying the webhook could send the same reply twice.
      this.logger.warn(
        `failed to append chat context for conversation=${conversationId}: ${String(error)}`,
      );
      return false;
    }
  }

  async clear(conversationId: string): Promise<boolean> {
    if (!conversationId) return false;

    try {
      await this.redis.del(this.contextKey(conversationId));
      return true;
    } catch (error) {
      this.logger.warn(
        `failed to clear chat context for conversation=${conversationId}: ${String(error)}`,
      );
      return false;
    }
  }

  private contextKey(conversationId: string): string {
    return `${CONTEXT_KEY_PREFIX}${conversationId}`;
  }

  private catalogRefs(value: unknown): CatalogRef[] | undefined {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === 0
    )
      return [];
    const parsed = z
      .array(
        z
          .object({
            companyId: z.string().uuid(),
            productId: z.string().uuid(),
            variantId: z.string().uuid().optional(),
            slotId: z.string().uuid().optional(),
          })
          .strict(),
      )
      .max(12)
      .safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }

  /** Caps an already-redacted value to the stored length. */
  private prepareText(value: string): string {
    return Array.from(value).slice(0, MAX_STORED_MESSAGE_CHARACTERS).join('');
  }

  private parseTurn(value: string): StoredChatTurn | null {
    try {
      const parsed: unknown = JSON.parse(value);

      if (!this.isStoredChatTurn(parsed)) {
        throw new Error('invalid stored turn');
      }

      return parsed;
    } catch (error) {
      this.logger.warn(
        `ignoring invalid Redis chat context turn: ${String(error)}`,
      );
      return null;
    }
  }

  private isStoredChatTurn(value: unknown): value is StoredChatTurn {
    if (!value || typeof value !== 'object') return false;

    const turn = value as Partial<StoredChatTurn>;

    return (
      turn.version === 1 &&
      typeof turn.eventId === 'string' &&
      turn.eventId.length > 0 &&
      typeof turn.createdAt === 'number' &&
      Number.isFinite(turn.createdAt) &&
      typeof turn.userText === 'string' &&
      turn.userText.trim().length > 0 &&
      typeof turn.assistantText === 'string' &&
      turn.assistantText.trim().length > 0 &&
      this.isChatResponseSource(turn.assistantSource)
    );
  }

  private isChatResponseSource(value: unknown): value is ChatResponseSource {
    return (
      value === 'SYSTEM' ||
      value === 'RULE' ||
      value === 'KNOWLEDGE' ||
      value === 'AI' ||
      value === 'REGISTRATION'
    );
  }
}
