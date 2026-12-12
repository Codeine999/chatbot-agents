import type { ConfigService } from '@nestjs/config';
import { parseAutoMuteWhenReplySec } from '../../session/user-session.service';
import {
  DEFAULT_PHATIC_LIMITS,
  type PhaticLimits,
} from '../intent/utils/phatic-policy';

export type TurnUnderstandingConfig = Readonly<{
  /** `TURN_META_TTL_SEC`: how long a room's last-turn facts are kept. */
  turnMetaTtlSec: number;
  limits: PhaticLimits;
}>;

export const DEFAULT_TURN_UNDERSTANDING_CONFIG: TurnUnderstandingConfig = {
  turnMetaTtlSec: 86400,
  limits: DEFAULT_PHATIC_LIMITS,
};

export function readTurnUnderstandingConfig(
  config: ConfigService,
): TurnUnderstandingConfig {
  const autoMuteSec = parseAutoMuteWhenReplySec(
    config.get<unknown>('AUTO_MUTE_WHEN_REPLY'),
  );

  return {
    turnMetaTtlSec: positiveInteger(
      config.get<unknown>('TURN_META_TTL_SEC'),
      DEFAULT_TURN_UNDERSTANDING_CONFIG.turnMetaTtlSec,
    ),
    limits: {
      recentWindowSec: positiveInteger(
        config.get<unknown>('RECENT_WINDOW_SEC'),
        DEFAULT_PHATIC_LIMITS.recentWindowSec,
      ),
      adminActiveWindowSec: positiveInteger(
        config.get<unknown>('ADMIN_ACTIVE_WINDOW_SEC'),
        autoMuteSec,
      ),
      handoffPingCooldownSec: positiveInteger(
        config.get<unknown>('HANDOFF_PING_COOLDOWN_SEC'),
        DEFAULT_PHATIC_LIMITS.handoffPingCooldownSec,
      ),
      handoffWaitingMaxAgeSec: positiveInteger(
        config.get<unknown>('HANDOFF_WAITING_MAX_AGE_SEC'),
        DEFAULT_PHATIC_LIMITS.handoffWaitingMaxAgeSec,
      ),
    },
  };
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
