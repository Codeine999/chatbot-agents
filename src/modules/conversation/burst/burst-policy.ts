/** Which waiting messages of a room are answered together, and when. No I/O. */

export const MAX_GROUP_MESSAGES = 10;

export type WaitingMessage = Readonly<{
  key: string;
  standalone: boolean;
  length: number;
  receivedAt: Date;
}>;

export type BurstLimits = Readonly<{
  quietMs: number;
  maxMs: number;
}>;

/**
 * Splits a room's waiting messages (already in order) into the turns they will
 * become: a standalone one alone, consecutive texts together while they fit.
 */
export function splitRuns<T extends WaitingMessage>(
  waiting: readonly T[],
  maxChars: number,
): T[][] {
  const runs: T[][] = [];
  let open: T[] | undefined;
  let characters = 0;
  for (const message of waiting) {
    if (message.standalone) {
      runs.push([message]);
      open = undefined;
      continue;
    }
    // One separator per join.
    const joined = characters + 1 + message.length;
    if (open && open.length < MAX_GROUP_MESSAGES && joined <= maxChars) {
      open.push(message);
      characters = joined;
      continue;
    }
    open = [message];
    characters = message.length;
    runs.push(open);
  }
  return runs;
}

/**
 * How long the first run must still wait; 0 when it is ready to be fixed.
 * `followed` means another run is behind it, so nothing more can join.
 */
export function firstRunWaitMs(
  run: readonly WaitingMessage[],
  followed: boolean,
  limits: BurstLimits,
  now: number,
): number {
  if (followed || run.some((message) => message.standalone)) return 0;
  const received = run.map((message) => message.receivedAt.getTime());
  const readyAt = Math.min(
    Math.max(...received) + limits.quietMs,
    Math.min(...received) + limits.maxMs,
  );
  return Math.max(0, readyAt - now);
}
