import { MessageProcessorService } from './message-processor.service';
import type { ChatbotService } from '../../chatbot/chatbot.service';
import type { LoadContextService } from '../../chatbot/context/load-context.service';
import type { TurnMetaStore } from '../../chatbot/state/turn-meta.store';
import type { DecisionTurnRecorder } from '../../decision-log/decision-turn.recorder';
import type { PipelineSwitchService } from './pipeline-switch.service';
import type {
  ChatContextPolicy,
  ChatResponse,
} from '../../../shared/contracts/chat.types';
import type { ChannelAdapter } from '../../../shared/contracts/channel-adapter';

function build(contextPolicy: ChatContextPolicy) {
  const calls: string[] = [];
  const response = {
    text: 'ตอบ',
    source: 'RULE',
    contextPolicy,
  } as unknown as ChatResponse;
  const chatbot = {
    handleTextMessage: jest.fn().mockResolvedValue(response),
  } as unknown as ChatbotService;
  const clear = jest.fn<Promise<void>, [string]>(() => {
    calls.push('clear');
    return Promise.resolve();
  });
  const markContextReset = jest.fn<Promise<void>, [string]>(() => {
    calls.push('markContextReset');
    return Promise.resolve();
  });
  const context = {
    load: jest.fn().mockResolvedValue([]),
    clear,
  } as unknown as LoadContextService;
  const turnMeta = { markContextReset } as unknown as TurnMetaStore;
  const turns = {
    record: jest.fn(
      (_turn: unknown, _thread: unknown, work: (o: unknown) => Promise<void>) =>
        work({}),
    ),
    replied: jest.fn(),
  } as unknown as DecisionTurnRecorder;
  const adapter = {
    findDelivery: jest.fn().mockResolvedValue(null),
    saveIncomingEvent: jest.fn().mockResolvedValue({ conversationId: 'c1' }),
    toChatTurn: jest.fn().mockResolvedValue({ kind: 'text', request: {} }),
    saveReply: jest.fn().mockResolvedValue(null),
  } as unknown as ChannelAdapter<unknown, { conversationId: string }>;
  const processor = new MessageProcessorService(
    chatbot,
    context,
    turns,
    {
      isPaused: () => Promise.resolve(false),
    } as unknown as PipelineSwitchService,
    turnMeta,
  );
  return { processor, adapter, clear, markContextReset, calls };
}

describe('MessageProcessorService context reset', () => {
  it('records when a reply cleared the room context, right after clearing it', async () => {
    const { processor, adapter, clear, markContextReset, calls } =
      build('CLEAR');

    await processor.process({}, adapter);

    expect(clear).toHaveBeenCalledWith('c1');
    expect(markContextReset).toHaveBeenCalledWith('c1');
    expect(calls).toEqual(['clear', 'markContextReset']);
  });

  it.each(['INCLUDE', 'EXCLUDE'] as const)(
    'leaves the reset time alone for %s',
    async (policy) => {
      const { processor, adapter, clear, markContextReset } = build(policy);

      await processor.process({}, adapter);

      expect(clear).not.toHaveBeenCalled();
      expect(markContextReset).not.toHaveBeenCalled();
    },
  );

  it('still works where no turn meta store is provided', async () => {
    const { processor, adapter, clear } = build('CLEAR');
    (processor as unknown as { turnMeta?: unknown }).turnMeta = undefined;

    await expect(processor.process({}, adapter)).resolves.toBeUndefined();
    expect(clear).toHaveBeenCalled();
  });
});
