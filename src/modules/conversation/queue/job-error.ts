import { UnrecoverableError } from 'bullmq';

/** A final failure whose message is built from safe parts only, so it may be logged. */
export class LabelledJobError extends UnrecoverableError {}

const SAFE_CODE = /^[A-Z0-9_]{1,40}$/;

/**
 * What a log may say about a failed job: the error's type and its code (such
 * as Prisma's P2022). Never the message of an arbitrary error, which can echo
 * the customer's text.
 */
export function describeJobError(error: unknown): string {
  if (error instanceof LabelledJobError) return error.message;
  if (!(error instanceof Error)) return 'unknown';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && SAFE_CODE.test(code)
    ? `${error.name} ${code}`
    : error.name;
}
