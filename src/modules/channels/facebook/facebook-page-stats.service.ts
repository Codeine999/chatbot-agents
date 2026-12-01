import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { FacebookConfig } from './facebook.config';
import { FacebookCredentialService } from './facebook-credential.service';

/**
 * Why Graph gave no number: `token` = expired or revoked, `permission` = the
 * Page token may not read the field (needs pages_read_engagement).
 */
export type FacebookStatsFailure = 'token' | 'permission' | 'error';

export type FacebookPageFollowers = { pageId: string } & (
  | { status: 'ready'; pageName: string | null; followers: number }
  | {
      status: 'unavailable';
      pageName: null;
      followers: null;
      reason: FacebookStatsFailure;
    }
);

const pageSchema = z.object({
  name: z.string().optional(),
  followers_count: z.number().int().nonnegative(),
});

const graphErrorSchema = z.object({ error: z.object({ code: z.number() }) });

function failureOf(code: number | undefined): FacebookStatsFailure {
  if (code === 190) return 'token';
  if (code === undefined) return 'error';
  return code === 10 || code === 100 || (code >= 200 && code < 300)
    ? 'permission'
    : 'error';
}

/** Public numbers of the company's connected Page, read live from Graph. */
@Injectable()
export class FacebookPageStatsService {
  private readonly logger = new Logger(FacebookPageStatsService.name);

  constructor(
    private readonly credentials: FacebookCredentialService,
    private readonly facebook: FacebookConfig,
  ) {}

  /**
   * Null when no Page is connected. A Graph failure comes back as
   * `unavailable` so the caller can still report its other channels.
   */
  async followers(companyId: string): Promise<FacebookPageFollowers | null> {
    const page = await this.credentials.forCompany(companyId);
    if (!page) return null;
    const { pageId } = page;
    const { graphBaseUrl, sendTimeoutMs } = this.facebook.transport;
    try {
      const response = await fetch(
        `${graphBaseUrl}/${pageId}?fields=name,followers_count`,
        {
          headers: { Authorization: `Bearer ${page.pageAccessToken}` },
          signal: AbortSignal.timeout(sendTimeoutMs),
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const code = graphErrorSchema.safeParse(body).data?.error.code;
        return this.unavailable(
          pageId,
          failureOf(code),
          `HTTP ${response.status}, Graph code ${code ?? 'none'}`,
        );
      }
      const parsed = pageSchema.safeParse(body);
      if (!parsed.success)
        return this.unavailable(pageId, 'error', 'no followers_count');
      return {
        pageId,
        status: 'ready',
        pageName: parsed.data.name ?? null,
        followers: parsed.data.followers_count,
      };
    } catch (error) {
      return this.unavailable(pageId, 'error', (error as Error).name);
    }
  }

  private unavailable(
    pageId: string,
    reason: FacebookStatsFailure,
    detail: string,
  ): FacebookPageFollowers {
    this.logger.warn(`Facebook followers of Page ${pageId}: ${detail}`);
    return {
      pageId,
      status: 'unavailable',
      pageName: null,
      followers: null,
      reason,
    };
  }
}
