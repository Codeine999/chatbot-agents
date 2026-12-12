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

const graphErrorSchema = z.object({
  error: z.object({
    code: z.number(),
    error_subcode: z.number().optional(),
  }),
});

/** Graph code 100 + subcode 33: the object can't be loaded for this token. */
const UNREADABLE_OBJECT_SUBCODE = 33;

/** Short TTL so dashboard refreshes do not hammer Graph API or hit rate limits. */
const FOLLOWERS_CACHE_TTL_MS = 120_000;

/**
 * 190 = token, 10 and 200–299 = permission. 100 is "invalid parameter" and is
 * a permission problem only with subcode 33; any other 100 (e.g. a field
 * Graph no longer has) is our request, so it is `error`.
 */
function failureOf(
  code: number | undefined,
  subcode: number | undefined,
): FacebookStatsFailure {
  if (code === undefined) return 'error';
  if (code === 190) return 'token';
  if (code === 10 || (code >= 200 && code < 300)) return 'permission';
  if (code === 100 && subcode === UNREADABLE_OBJECT_SUBCODE)
    return 'permission';
  return 'error';
}

/** Public numbers of the company's connected Page, read live from Graph. */
@Injectable()
export class FacebookPageStatsService {
  private readonly logger = new Logger(FacebookPageStatsService.name);
  private readonly cache = new Map<
    string,
    { value: FacebookPageFollowers; expiresAt: number }
  >();

  constructor(
    private readonly credentials: FacebookCredentialService,
    private readonly facebook: FacebookConfig,
  ) {}

  /**
   * Null when no Page is connected. A Graph failure comes back as
   * `unavailable` so the caller can still report its other channels.
   * Ready responses are cached briefly per `(companyId, pageId)`; failures are
   * never cached so a fixed token or transient Graph error recovers immediately.
   */
  async followers(companyId: string): Promise<FacebookPageFollowers | null> {
    const page = await this.credentials.forCompany(companyId);
    if (!page) return null;
    const { pageId } = page;
    const cacheKey = `${companyId}:${pageId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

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
        const error = graphErrorSchema.safeParse(body).data?.error;
        return this.unavailable(
          pageId,
          failureOf(error?.code, error?.error_subcode),
          `HTTP ${response.status}, Graph code ${error?.code ?? 'none'}` +
            `/${error?.error_subcode ?? '-'}`,
        );
      }
      const parsed = pageSchema.safeParse(body);
      if (!parsed.success)
        return this.unavailable(pageId, 'error', 'no followers_count');
      const result: FacebookPageFollowers = {
        pageId,
        status: 'ready',
        pageName: parsed.data.name ?? null,
        followers: parsed.data.followers_count,
      };
      this.cache.set(cacheKey, {
        value: result,
        expiresAt: Date.now() + FOLLOWERS_CACHE_TTL_MS,
      });
      return result;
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
