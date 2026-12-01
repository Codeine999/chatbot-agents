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
    [190, 'token'],
    [10, 'permission'],
    [100, 'permission'],
    [200, 'permission'],
    [4, 'error'],
  ])('maps Graph error %i to %s', async (code, reason) => {
    fetchMock.mockResolvedValue(json({ error: { code } }, 400));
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
});
