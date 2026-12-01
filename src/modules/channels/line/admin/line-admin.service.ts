import {
  BadGatewayException,
  Injectable,
  InternalServerErrorException,
  Logger,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getJson, getLineJson, LineApiError } from './line-api.utils';
import { RateLimitService } from '../../../usage/rate-limit/rate-limit.service';
import { CompanyService } from '../../../admin/company/company.service';
import { AiProviderSettingsService } from '../../../ai/ai-provider-settings.service';
import type { AiProviderRuntimeSetting } from '../../../../ai-provider/types/ai-provider.types';
import { LineDeliveryError } from '../delivery/line-delivery.error';
import { LineCredentialService } from '../connection/line-credential.service';
import { randomUUID } from 'node:crypto';

export type LineProfile = {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
};

export type LineBotInfo = {
  userId: string;
  basicId: string;
  premiumId?: string;
  displayName: string;
  pictureUrl?: string;
  chatMode: 'chat' | 'bot';
  markAsReadMode: 'auto' | 'manual';
};

export type LineBotInfoWithAiProviderSettings = LineBotInfo & {
  aiProviderSettings: readonly AiProviderRuntimeSetting[];
};

export type LineFollowerInsight = {
  status: 'ready' | 'unready' | 'out_of_service';
  followers?: number;
  targetedReaches?: number;
  blocks?: number;
};

export type LineMessageQuotaConsumption = {
  totalUsage: number;
};

export type LineMessageQuota = {
  /** `none` means the plan has no push-message cap, so `value` is absent. */
  type: 'none' | 'limited';
  value?: number;
};

/** "anthropic/claude-haiku-5.5" -> "anthropic/claude", "gpt-5-mini" -> "gpt". */
export function modelFamily(model: string): string {
  const slash = model.lastIndexOf('/');
  const name = model.slice(slash + 1);
  const family = /^[a-z]+/i.exec(name)?.[0] ?? name;
  return `${model.slice(0, slash + 1)}${family}`;
}

@Injectable()
export class LineAdminService {
  private readonly logger = new Logger(LineAdminService.name);
  private readonly globalReplyLimitPerSec: number;
  private readonly httpTimeoutMs: number;
  private readonly maxImageBytes: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly rateLimitService: RateLimitService,
    private readonly companyService: CompanyService,
    private readonly aiProviderSettingsService: AiProviderSettingsService,
    private readonly credentials: LineCredentialService,
  ) {
    this.globalReplyLimitPerSec = Number(
      configService.get('LINE_GLOBAL_REPLY_LIMIT_PER_SEC') ?? 30,
    );
    this.httpTimeoutMs = Number(
      configService.get('LINE_HTTP_TIMEOUT_MS') ?? 8_000,
    );
    this.maxImageBytes = Number(
      configService.get('LINE_AI_IMAGE_MAX_BYTES') ?? 8 * 1024 * 1024,
    );
  }

  async getProfile(lineUserId: string): Promise<LineProfile> {
    return getJson<LineProfile>(
      `/v2/bot/profile/${encodeURIComponent(lineUserId)}`,
      'LINE profile',
      await this.getAccessToken(),
      this.httpTimeoutMs,
    );
  }

  /**
   * Profile for the chat history import: null when the user blocked the OA or
   * deleted their account (404). Other failures throw `LineApiError`.
   */
  async findProfile(lineUserId: string): Promise<LineProfile | null> {
    try {
      return await getLineJson<LineProfile>(
        `/v2/bot/profile/${encodeURIComponent(lineUserId)}`,
        'LINE profile',
        await this.getAccessToken(),
        this.httpTimeoutMs,
      );
    } catch (error) {
      if (error instanceof LineApiError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * One page of follower user ids (verified/premium OAs only; others get 403,
   * thrown as `LineApiError`). Blocked users are not included.
   */
  async getFollowerIds(
    start?: string,
  ): Promise<{ userIds: string[]; next?: string }> {
    const query = new URLSearchParams({ limit: '1000' });
    if (start) query.set('start', start);
    return getLineJson<{ userIds: string[]; next?: string }>(
      `/v2/bot/followers/ids?${query.toString()}`,
      'LINE follower ids',
      await this.getAccessToken(),
      this.httpTimeoutMs,
    );
  }

  /** Non-dev callers see the model family only ("anthropic/claude"), not the exact model. */
  async getBotInfo(
    revealModels = false,
  ): Promise<LineBotInfoWithAiProviderSettings> {
    const [botInfo, aiProviderSettings] = await Promise.all([
      getJson<LineBotInfo>(
        '/v2/bot/info',
        'LINE bot info',
        await this.getAccessToken(),
        this.httpTimeoutMs,
      ),
      this.aiProviderSettingsService.getAll(),
    ]);

    return {
      ...botInfo,
      aiProviderSettings: revealModels
        ? aiProviderSettings
        : aiProviderSettings.map((setting) => ({
            ...setting,
            model: modelFamily(setting.model),
          })),
    };
  }

  async getFollowerInsight(date: string): Promise<LineFollowerInsight> {
    return getJson<LineFollowerInsight>(
      `/v2/bot/insight/followers?date=${encodeURIComponent(date)}`,
      'LINE follower insight',
      await this.getAccessToken(),
      this.httpTimeoutMs,
    );
  }

  /** Monthly push-message allowance of the LINE plan. */
  async getMessageQuota(): Promise<LineMessageQuota> {
    return getJson<LineMessageQuota>(
      '/v2/bot/message/quota',
      'LINE message quota',
      await this.getAccessToken(),
      this.httpTimeoutMs,
    );
  }

  async getMessageQuotaConsumption(): Promise<LineMessageQuotaConsumption> {
    return getJson<LineMessageQuotaConsumption>(
      '/v2/bot/message/quota/consumption',
      'LINE message quota consumption',
      await this.getAccessToken(),
      this.httpTimeoutMs,
    );
  }

  async pushText(lineUserId: string, text: string, retryKey: string = randomUUID()): Promise<void> {
    await this.push(lineUserId, [{ type: 'text', text }], retryKey);
  }

  /** Both URLs must be https and stay reachable: LINE fetches them, not us. */
  async pushImage(
    lineUserId: string,
    image: Readonly<{ originalContentUrl: string; previewImageUrl: string }>,
    retryKey: string = randomUUID(),
  ): Promise<void> {
    await this.push(lineUserId, [{ type: 'image', ...image }], retryKey);
  }

  private async push(
    lineUserId: string,
    messages: readonly Record<string, string>[],
    retryKey: string,
  ): Promise<void> {
    // A failure here happens before LINE is called, so the push stays retryable.
    const accessToken = await this.getAccessToken();

    const response = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'X-Line-Retry-Key': retryKey,
      },
      body: JSON.stringify({ to: lineUserId, messages }),
      signal: AbortSignal.timeout(this.httpTimeoutMs),
    });

    if (response.status === 409 && response.headers.get('x-line-accepted-request-id')) return;
    if (!response.ok) {
      const errorText = await response.text();
      console.error('LINE push error:', errorText);
      throw new LineDeliveryError(
        `LINE push HTTP ${response.status}: ${errorText.slice(0, 500)}`,
        response.status >= 500 ? 'UNKNOWN' : 'REJECTED',
        response.status >= 500,
      );
    }

    await this.companyService.recordOutboundMessage().catch((error: unknown) =>
      this.logger.error(`LINE accepted push; outbound counter failed: ${String(error)}`),
    );
  }

  private async getAccessToken(): Promise<string> {
    return (await this.credentials.forDeployment()).accessToken;
  }

}
