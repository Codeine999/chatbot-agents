import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Job, UnrecoverableError } from 'bullmq';
import {
  describeJobError,
  LabelledJobError,
} from '../conversation/queue/job-error';
import { ChatEventsProcessor } from './chat-events.processor';
import { ChannelRoomBusyError } from './core/channel-inbound.service';

const job = (attemptsMade: number, attempts = 8) =>
  ({
    name: 'process-channel-event',
    id: 'facebook-abc',
    attemptsMade,
    opts: { attempts },
  }) as unknown as Job;

const prismaError = Object.assign(new Error('secret customer text'), {
  name: 'PrismaClientKnownRequestError',
  code: 'P2022',
});

describe('ChatEventsProcessor failure log', () => {
  const processor = new ChatEventsProcessor(
    {} as never,
    {} as never,
    { get: () => undefined } as unknown as ConfigService,
  );
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('reports a final failure with the labelled reason', () => {
    processor.onFailed(
      job(1),
      new LabelledJobError(
        `FACEBOOK event failed: ${describeJobError(prismaError)}`,
      ),
    );
    expect(error).toHaveBeenCalledWith(
      'Job process-channel-event facebook-abc failed (attempt 1/8, final): FACEBOOK event failed: PrismaClientKnownRequestError P2022',
    );
  });

  it('never prints the message of an arbitrary error', () => {
    processor.onFailed(job(1), prismaError);
    processor.onFailed(job(1), new UnrecoverableError('secret customer text'));
    const printed = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(printed).toContain('PrismaClientKnownRequestError P2022');
    expect(printed).toContain('UnrecoverableError');
    expect(printed).not.toContain('secret');
  });

  it('drops a code that is not a plain identifier', () => {
    const odd = Object.assign(new Error('x'), { code: 'secret customer text' });
    expect(describeJobError(odd)).toBe('Error');
  });

  it('stays quiet while a busy room still has retries, then reports', () => {
    processor.onFailed(job(1), new ChannelRoomBusyError());
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    processor.onFailed(job(8), new ChannelRoomBusyError());
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('keeps a labelled failure unrecoverable for the queue', () => {
    expect(new LabelledJobError('x')).toBeInstanceOf(UnrecoverableError);
  });
});
