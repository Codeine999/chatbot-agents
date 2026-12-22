import type { ConfigService } from '@nestjs/config';

export type QueryRewriteConfig = Readonly<{
  /** `KNOWLEDGE_QUERY_REWRITE`: off is today's behavior, byte for byte. */
  enabled: boolean;
  /** `KNOWLEDGE_QUERY_REWRITE_WINDOW_SEC`: history older than this is another visit. */
  windowSec: number;
}>;

export const DEFAULT_QUERY_REWRITE_CONFIG: QueryRewriteConfig = {
  enabled: false,
  windowSec: 1800,
};

/** Read once at boot; anything unreadable means off. */
export function readQueryRewriteConfig(
  config: ConfigService,
): QueryRewriteConfig {
  const rawFlag = config.get<unknown>('KNOWLEDGE_QUERY_REWRITE');
  const flag = typeof rawFlag === 'string' ? rawFlag.trim().toLowerCase() : '';
  const windowSec = Number(
    config.get<unknown>('KNOWLEDGE_QUERY_REWRITE_WINDOW_SEC'),
  );

  return {
    enabled: flag === 'on',
    windowSec:
      Number.isInteger(windowSec) && windowSec > 0
        ? windowSec
        : DEFAULT_QUERY_REWRITE_CONFIG.windowSec,
  };
}
