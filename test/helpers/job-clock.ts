import { DelayedError, type Job } from 'bullmq';

/**
 * A queue on a virtual clock: delayed jobs run in time order, `Date.now()`
 * follows them. Needs jest fake timers.
 */
export class JobClock {
  readonly jobs: {
    job: Job;
    runAt: number;
    done: boolean;
    running: boolean;
    error?: unknown;
  }[] = [];
  runs = 0;

  constructor(
    private readonly process: (job: Job, token: string) => Promise<void>,
  ) {}

  add = (name: string, data: unknown, opts: { jobId?: string } = {}) => {
    const id = opts.jobId ?? `job-${this.jobs.length}`;
    if (this.jobs.some((entry) => entry.job.id === id))
      return Promise.resolve();
    const entry = {
      runAt: Date.now(),
      done: false,
      running: false,
    } as JobClock['jobs'][number];
    entry.job = {
      id,
      name,
      data,
      opts,
      attemptsMade: 0,
      timestamp: Date.now(),
      updateData(this: { data: unknown }, next: unknown) {
        this.data = next;
        return Promise.resolve();
      },
      moveToDelayed: (at: number) => {
        entry.runAt = at;
        return Promise.resolve();
      },
    } as unknown as Job;
    this.jobs.push(entry);
    return Promise.resolve();
  };

  /** Runs everything due up to `until` (ms from now), then moves there. */
  async advance(ms: number): Promise<void> {
    const until = Date.now() + ms;
    for (;;) {
      const next = this.jobs
        .filter((e) => !e.done && !e.running && e.runAt <= until)
        .sort((a, b) => a.runAt - b.runAt)[0];
      if (!next) break;
      if (next.runAt > Date.now()) jest.setSystemTime(next.runAt);
      next.running = true;
      this.runs++;
      if (this.runs > 2_000) throw new Error('jobs never settle');
      try {
        await this.process(next.job, 'token');
        next.done = true;
      } catch (error) {
        if (!(error instanceof DelayedError)) {
          next.done = true;
          next.error = error;
        }
      } finally {
        next.running = false;
      }
    }
    if (until > Date.now()) jest.setSystemTime(until);
  }

  get pending() {
    return this.jobs.filter((entry) => !entry.done).length;
  }
}
