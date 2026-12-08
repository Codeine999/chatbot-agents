import {
  BadGatewayException,
  Injectable,
  InternalServerErrorException,
  Logger,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { AiProviderImage } from '../../../../ai-provider/types/ai-provider.types';
import { RateLimitService } from '../../../usage/rate-limit/rate-limit.service';
import { CompanyService } from '../../../admin/company/company.service';
import { LineDeliveryError } from './line-delivery.error';
import { LineCredentialService } from '../connection/line-credential.service';
import { resolveImageMediaType } from '../../../../shared/media/image-media-type';
import {
  CUSTOMER_FILE_TIMEOUT_MS,
  MAX_CUSTOMER_FILE_BYTES,
} from '../../../../shared/media/customer-file';
import { readCapped } from '../../../../shared/media/read-capped';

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

export type LineFollowerInsight = {
  status: 'ready' | 'unready' | 'out_of_service';
  followers?: number;
  targetedReaches?: number;
  blocks?: number;
};

export type LineMessageQuotaConsumption = {
  totalUsage: number;
};

@Injectable()
export class LineService {
  private readonly logger = new Logger(LineService.name);
  private readonly globalReplyLimitPerSec: number;
  private readonly httpTimeoutMs: number;
  private readonly maxImageBytes: number;
  private readonly loadingSeconds: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly rateLimitService: RateLimitService,
    private readonly companyService: CompanyService,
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
    // LINE accepts 5–60 in steps of 5; 0 turns the indicator off.
    this.loadingSeconds = z.coerce
      .number()
      .int()
      .min(0)
      .max(60)
      .multipleOf(5)
      .parse(configService.get('LINE_LOADING_SECONDS') ?? 30);
  }

  /**
   * Shows the typing indicator in a one-on-one chat. LINE clears it when the
   * next bot message arrives. It is not a message and uses no message quota.
   */
  async startLoading(chatId: string): Promise<void> {
    if (!this.loadingSeconds) return;

    const response = await fetch(
      'https://api.line.me/v2/bot/chat/loading/start',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.getAccessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chatId,
          loadingSeconds: this.loadingSeconds,
        }),
        signal: AbortSignal.timeout(this.httpTimeoutMs),
      },
    );

    if (!response.ok) {
      throw new Error(`LINE loading animation HTTP ${response.status}`);
    }
  }

  async getImageContent(messageId: string): Promise<AiProviderImage> {
    const response = await fetch(
      `https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${await this.getAccessToken()}`,
        },
        signal: AbortSignal.timeout(this.httpTimeoutMs),
      },
    );

    if (!response.ok) {
      throw new BadGatewayException(
        `Failed to download LINE image status=${response.status}`,
      );
    }

    const declaredLength = Number(response.headers.get('content-length'));
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > this.maxImageBytes
    ) {
      throw new PayloadTooLargeException('LINE image is too large for AI');
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > this.maxImageBytes) {
      throw new PayloadTooLargeException('LINE image is empty or too large');
    }

    const mediaType = resolveImageMediaType(
      response.headers.get('content-type'),
      bytes,
    );

    if (!mediaType) {
      throw new UnsupportedMediaTypeException(
        'Unsupported LINE image media type',
      );
    }

    return {
      mediaType,
      data: bytes.toString('base64'),
    };
  }

  /** A customer's file, refused past MAX_CUSTOMER_FILE_BYTES. */
  async getFileContent(messageId: string): Promise<Buffer> {
    const response = await fetch(
      `https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`,
      {
        headers: { Authorization: `Bearer ${await this.getAccessToken()}` },
        signal: AbortSignal.timeout(CUSTOMER_FILE_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new BadGatewayException(
        `Failed to download LINE file status=${response.status}`,
      );
    }
    return readCapped(response, MAX_CUSTOMER_FILE_BYTES, 'LINE file');
  }

  async replyText(replyToken: string, text: string): Promise<boolean> {
    // Resolved before the budget and the request: a failure here never spends
    // the single-use reply token, so delivery may treat it as not sent.
    let accessToken: string;
    try {
      accessToken = await this.getAccessToken();
    } catch (error) {
      throw new LineDeliveryError(
        `LINE credentials unavailable: ${(error as Error).message}`,
        'REJECTED',
        true,
      );
    }

    const replyBudget = await this.rateLimitService.consume(
      'rl:line:global:reply',
      this.globalReplyLimitPerSec,
      1,
    );

    if (!replyBudget.allowed) {
      this.logger.warn(
        `global reply limit exceeded: ${replyBudget.current}/${replyBudget.limit} per sec, dropping reply`,
      );
      return false;
    }

    const response = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        replyToken,
        messages: [
          {
            type: 'text',
            text,
          },
        ],
      }),
      signal: AbortSignal.timeout(this.httpTimeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('LINE reply error:', errorText);
      throw new LineDeliveryError(
        `LINE reply HTTP ${response.status}: ${errorText.slice(0, 500)}`,
        response.status >= 500 ? 'UNKNOWN' : 'REJECTED',
        false,
        response.status === 400 && /invalid reply token/i.test(errorText),
      );
    }

    await this.companyService.recordOutboundMessage().catch((error: unknown) =>
      this.logger.error(`LINE accepted reply; outbound counter failed: ${String(error)}`),
    );
    return true;
  }

  private async getAccessToken(): Promise<string> {
    return (await this.credentials.forDeployment()).accessToken;
  }
}
