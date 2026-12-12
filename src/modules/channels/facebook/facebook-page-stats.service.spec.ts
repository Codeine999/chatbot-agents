import type { ConfigService } from '@nestjs/config';
import { FacebookConfig } from './facebook.config';
import type { FacebookCredentialService } from './facebook-credential.service';
import { FacebookPageStatsService } from './facebook-page-stats.service';

const TOKEN = 'secret-page-token';

function build(connected = true) {
  const forCompany = jest
    .fn()
    .mockResolvedValue(
      connected ? { pageId: '1001', pageAccessToken: TOKEN } : null,
    );
  return new FacebookPageStatsService(
    { forCompany } as unknown as FacebookCredentialService,
    new FacebookConfig({ get: () => undefined } as unknown as ConfigService),
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('FacebookPageStatsService.followers', () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  afterEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('is null and calls nothing when no Page is connected', async () => {
    await expect(build(false).followers('c')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads followers_count with the token in the header only', async () => {
    fetchMock.mockResolvedValue(json({ name: 'Shop', followers_count: 42 }));
    await expect(build().followers('c')).resolves.toEqual({
      pageId: '1001',
      status: 'ready',
      pageName: 'Shop',
      followers: 42,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://graph.facebook.com/v23.0/1001?fields=name,followers_count',
    );
    expect(init?.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it.each([
    [190, undefined, 'token'],
    [10, undefined, 'permission'],
    [200, undefined, 'permission'],
    [299, undefined, 'permission'],
    [100, 33, 'permission'],
    [100, undefined, 'error'],
    [100, 2018, 'error'],
    [4, undefined, 'error'],
  ])('maps Graph error %i/%s to %s', async (code, subcode, reason) => {
    fetchMock.mockResolvedValue(
      json({ error: { code, error_subcode: subcode } }, 400),
    );
    await expect(build().followers('c')).resolves.toMatchObject({
      status: 'unavailable',
      followers: null,
      reason,
    });
  });

  it('never invents a zero or throws', async () => {
    fetchMock.mockResolvedValueOnce(json({ name: 'Shop' }));
    await expect(build().followers('c')).resolves.toMatchObject({
      followers: null,
      reason: 'error',
    });
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(build().followers('c')).resolves.toMatchObject({
      followers: null,
      reason: 'error',
    });
  });

  it('caches ready follower counts briefly and refreshes after TTL', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      const service = build();
      fetchMock
        .mockResolvedValueOnce(json({ name: 'Shop', followers_count: 42 }))
        .mockResolvedValueOnce(json({ name: 'Shop', followers_count: 45 }));

      await expect(service.followers('c')).resolves.toMatchObject({
        status: 'ready',
        followers: 42,
      });
      nowSpy.mockReturnValue(1_060_000);
      await expect(service.followers('c')).resolves.toMatchObject({
        status: 'ready',
        followers: 42,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      nowSpy.mockReturnValue(1_120_001);
      await expect(service.followers('c')).resolves.toMatchObject({
        status: 'ready',
        followers: 45,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('never caches unavailable responses so a fixed token recovers immediately', async () => {
    const service = build();
    fetchMock
      .mockResolvedValueOnce(json({ error: { code: 190 } }, 400))
      .mockResolvedValueOnce(json({ name: 'Shop', followers_count: 42 }));

    await expect(service.followers('c')).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'token',
    });
    await expect(service.followers('c')).resolves.toMatchObject({
      status: 'ready',
      followers: 42,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
