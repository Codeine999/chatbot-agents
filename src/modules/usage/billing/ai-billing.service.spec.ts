import type { AiGenerateRequest } from '../../../ai-provider/types/ai-provider.types';
import type { CreditService } from '../credit-point/credit.service';
import { AiBillingService } from './ai-billing.service';
import type { AiPricingService } from './ai-pricing.service';

describe('AiBillingService idempotency key', () => {
  // A settled replay ends the call right after the key is looked up.
  const findSettledAiResult = jest.fn<Promise<unknown>, [string]>(() =>
    Promise.resolve({}),
  );
  const billing = new AiBillingService(
    { findSettledAiResult } as unknown as CreditService,
    {} as AiPricingService,
  );

  async function keyFor(request: AiGenerateRequest): Promise<string> {
    await billing.runBilled({
      kind: 'LINE_AI_REPLY',
      provider: 'OPENROUTER',
      model: 'anthropic/claude-haiku-5.5',
      turnId: 'turn-1',
      request,
      call: jest.fn(),
    });
    return findSettledAiResult.mock.calls.at(-1)![0];
  }

  it('ignores how much of the system instruction is cacheable', async () => {
    const request: AiGenerateRequest = {
      systemInstruction: 'fixed rules, then data',
      messages: [{ role: 'user', text: 'q' }],
    };
    const key = await keyFor(request);

    await expect(
      keyFor({ ...request, cacheableSystemPrefixLength: 11 }),
    ).resolves.toBe(key);
    await expect(
      keyFor({ ...request, systemInstruction: 'other rules' }),
    ).resolves.not.toBe(key);
  });
});
