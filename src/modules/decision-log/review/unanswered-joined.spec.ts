/* eslint-disable @typescript-eslint/require-await */
// Hand-made fakes: untyped and async to match what they stand in for.
import { UnansweredQuestionService } from './unanswered-question.service';

const setup = (trace: unknown) => {
  const create = jest.fn(async (input: unknown) => {
    void input;
    return { id: 'k1' };
  });
  const decisionLog = {
    findFirst: async () => ({ inputText: 'ราคาเท่าไร\nรถออกกี่โมง', trace }),
    updateMany: async () => ({ count: 1 }),
    update: async () => ({}),
    findUniqueOrThrow: async () => ({ reviewStatus: 'RESOLVED' }),
  };
  const service = new UnansweredQuestionService(
    { decisionLog } as never,
    { getCompanyId: async () => 'c' } as never,
    { create } as never,
    {} as never,
    { get: () => undefined } as never,
  );
  return { service, create };
};

describe('a question made of several messages', () => {
  it('is not added to questionExamples', async () => {
    const { service, create } = setup([
      { stage: 'inbound', atMs: 0, data: { messages: 2 } },
    ]);
    const result = await service.createAnswerPattern('id', {
      questionExamples: ['ค่าตั๋ว'],
    } as never);
    expect(create.mock.calls[0][0]).toEqual({ questionExamples: ['ค่าตั๋ว'] });
    expect(result.questionAdded).toBe(false);
  });

  it.each([null, [{ stage: 'inbound', atMs: 0, data: { length: 3 } }]])(
    'leaves other rows as before (%j)',
    async (trace) => {
      const { service } = setup(trace);
      const result = await service.createAnswerPattern('id', {
        questionExamples: [],
      } as never);
      expect(result.questionAdded).toBe(true);
    },
  );
});
