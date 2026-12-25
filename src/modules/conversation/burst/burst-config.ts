import type { ConfigService } from '@nestjs/config';

/**
 * Burst grouping: several texts a customer sends close together get one turn.
 * Off unless TURN_BURST_QUIET_MS is a positive number.
 */
export type BurstSettings = Readonly<{
  enabled: boolean;
  /** The room must be quiet this long before its texts are answered. */
  quietMs: number;
  /** The oldest waiting text never waits much longer than this. */
  maxMs: number;
}>;

const DEFAULT_MAX_MS = 6_000;
const QUIET_LIMIT_MS = 10_000;
const MAX_LIMIT_MS = 30_000;

const milliseconds = (raw: unknown): number => {
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) && value > 0 ? value : 0;
};

export function readBurstSettings(config: ConfigService): BurstSettings {
  const quietMs = Math.min(
    milliseconds(config.get('TURN_BURST_QUIET_MS')),
    QUIET_LIMIT_MS,
  );
  const maxMs = Math.min(
    Math.max(
      milliseconds(config.get('TURN_BURST_MAX_MS')) || DEFAULT_MAX_MS,
      quietMs,
    ),
    MAX_LIMIT_MS,
  );
  return { enabled: quietMs > 0, quietMs, maxMs };
}
