import type { SmallTalkReply } from '../../../../shared/contracts/chat.types';
import type { TurnMeta } from '../../state/turn-meta.store';
import type { PhaticKind } from './phatic';

/** Windows in seconds; env-backed in TurnUnderstandingConfig, defaults here. */
export type PhaticLimits = Readonly<{
  /** A question the assistant asked stays "open" this long. */
  recentWindowSec: number;
  /** An admin who just wrote is still the one being answered. */
  adminActiveWindowSec: number;
  /** One "staff were told" notice per this long while waiting. */
  handoffPingCooldownSec: number;
  /** After this long a waiting room no longer proves staff are coming. */
  handoffWaitingMaxAgeSec: number;
}>;

export const DEFAULT_PHATIC_LIMITS: PhaticLimits = {
  recentWindowSec: 1800,
  adminActiveWindowSec: 600,
  handoffPingCooldownSec: 900,
  handoffWaitingMaxAgeSec: 86400,
};

export type SmallTalkDecision = Readonly<{ reply: SmallTalkReply }>;

export type PhaticContext = Readonly<{
  meta: TurnMeta;
  /** The room is waiting for an admin. */
  handoffPending: boolean;
  /** Server clock, ms. Every stored time is server time too. */
  now: number;
  limits?: PhaticLimits;
}>;

const SILENT: SmallTalkDecision = { reply: 'SILENT' };

/**
 * What to do with a bare acknowledgement, given what happened before it.
 * Null means "not mine": the message answers something and takes the normal
 * route. The first row that applies wins.
 *
 * Code decides only where it is surer than a model: an admin's conversation,
 * a room waiting for staff, and a repeat of an acknowledgement. Everything
 * else goes to general chat, which reads the history (one call).
 */
export function decidePhatic(
  kind: PhaticKind,
  context: PhaticContext,
): SmallTalkDecision | null {
  const { meta, handoffPending, now } = context;
  const limits = context.limits ?? DEFAULT_PHATIC_LIMITS;
  const ageSec = (at: number) => (now - at) / 1000;
  const recent = (at: number | undefined) =>
    at !== undefined && ageSec(at) <= limits.recentWindowSec;

  // Waiting-queue nudges ("นานจังเลย รออยู่นะ") are fast-pathed ONLY when the
  // room is actually waiting for staff; open rooms route them normally.
  if (kind === 'WAITING_NUDGE') {
    if (!handoffPending) return null;
    if (
      meta.lastAdminAt !== undefined &&
      meta.lastAdminAt > (meta.lastActAt ?? 0) &&
      ageSec(meta.lastAdminAt) <= limits.adminActiveWindowSec
    ) {
      return SILENT;
    }
    if (meta.handoffNoticeAt !== undefined) {
      if (ageSec(meta.handoffNoticeAt) > limits.handoffWaitingMaxAgeSec) {
        return null;
      }
      if (ageSec(meta.handoffNoticeAt) <= limits.handoffPingCooldownSec) {
        return SILENT;
      }
    }
    return { reply: 'HANDOFF_WAITING_NUDGE' };
  }

  // 0. The assistant asked and is waiting: this is the answer, not small talk.
  if (meta.lastAct === 'ASKED' && recent(meta.lastActAt)) return null;

  // 1. An admin spoke last and recently: the message is for them.
  if (
    meta.lastAdminAt !== undefined &&
    meta.lastAdminAt > (meta.lastActAt ?? 0) &&
    ageSec(meta.lastAdminAt) <= limits.adminActiveWindowSec
  ) {
    return SILENT;
  }

  // 2. Never answer an acknowledgement of an acknowledgement, but only while
  //    it is recent: TurnMeta lives a day and a customer may come back.
  //    A ping ("ฮัลโหล", "ยังอยู่ไหม", "???") is calling for attention, not an ack.
  if (kind !== 'PING' && meta.lastAct === 'ACKED' && recent(meta.lastActAt)) {
    return SILENT;
  }

  // 3. Waiting for staff: say so once per cooldown, never invent progress.
  if (
    handoffPending &&
    meta.handoffNoticeAt !== undefined &&
    ageSec(meta.handoffNoticeAt) <= limits.handoffWaitingMaxAgeSec
  ) {
    return ageSec(meta.handoffNoticeAt) <= limits.handoffPingCooldownSec
      ? SILENT
      : { reply: 'HANDOFF_WAITING' };
  }

  // 4. Anything else: general chat answers it in context.
  return { reply: 'GENERAL' };
}

/**
 * The customer asked for staff again (or matched the handoff knowledge row)
 * while the room already waits for them. The first-handoff text is never
 * repeated: say staff were told at most once per cooldown, and nothing while
 * an admin is the one talking. Same windows as the waiting-room notice above.
 */
export function repeatHandoffNotice(
  meta: TurnMeta,
  now: number,
  limits: PhaticLimits = DEFAULT_PHATIC_LIMITS,
): 'SILENT' | 'HANDOFF_WAITING' {
  const ageSec = (at: number) => (now - at) / 1000;
  if (
    meta.lastAdminAt !== undefined &&
    meta.lastAdminAt > (meta.lastActAt ?? 0) &&
    ageSec(meta.lastAdminAt) <= limits.adminActiveWindowSec
  ) {
    return 'SILENT';
  }
  if (
    meta.handoffNoticeAt !== undefined &&
    ageSec(meta.handoffNoticeAt) <= limits.handoffPingCooldownSec
  ) {
    return 'SILENT';
  }
  return 'HANDOFF_WAITING';
}

export type FallbackSpeech = 'SILENT_REPEAT' | 'REPEAT_ACK' | 'CONTEXTUAL';

/**
 * What an unanswerable question gets (`FALLBACK_CONTEXTUAL`): the same subject
 * within the cooldown is noted once, then silent.
 */
export function decideFallbackSpeech(input: {
  meta: TurnMeta;
  now: number;
  sameAsBefore?: boolean;
  limits?: PhaticLimits;
}): FallbackSpeech {
  const { meta, now } = input;
  if (input.sameAsBefore && reportedRecently(meta, now, input.limits)) {
    return meta.repeatNoticeAt !== undefined &&
      meta.repeatNoticeAt >= meta.fallbackNoticeAt!
      ? 'SILENT_REPEAT'
      : 'REPEAT_ACK';
  }
  return 'CONTEXTUAL';
}

export function adminIsTalking(
  meta: TurnMeta,
  now: number,
  limits: PhaticLimits = DEFAULT_PHATIC_LIMITS,
): boolean {
  return (
    meta.lastAdminAt !== undefined &&
    meta.lastAdminAt > (meta.lastActAt ?? 0) &&
    (now - meta.lastAdminAt) / 1000 <= limits.adminActiveWindowSec
  );
}

/** A fallback reply went out within the cooldown and no admin wrote since. */
export function reportedRecently(
  meta: TurnMeta,
  now: number,
  limits: PhaticLimits = DEFAULT_PHATIC_LIMITS,
): boolean {
  const at = meta.fallbackNoticeAt;
  return (
    at !== undefined &&
    (meta.lastAdminAt ?? 0) <= at &&
    (now - at) / 1000 <= limits.handoffPingCooldownSec
  );
}

/**
 * Subjects staff were already told about and have not answered. Depends only on
 * stored facts, never the clock: it goes into a prompt, and a retry must send
 * the same one.
 */
export function reportedTopics(meta: TurnMeta): readonly string[] {
  const at = meta.fallbackNoticeAt;
  if (at === undefined) return [];
  if ((meta.lastAdminAt ?? 0) > at || (meta.contextResetAt ?? 0) > at)
    return [];
  return meta.fallbackTopics ?? [];
}
