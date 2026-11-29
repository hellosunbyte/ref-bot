// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiFailure } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.Telegram;
});
describe('Mini App API boundary', () => {
  it('sends raw Telegram initData in the authorization header', async () => {
    Object.defineProperty(window, 'Telegram', {
      value: { WebApp: { initData: 'signed-by-telegram' } },
      configurable: true,
    });
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ id: '42' }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(await api('/me')).toEqual({ id: '42' });
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe(
      'tma signed-by-telegram',
    );
  });
  it('shows the server message for rejected or expired authentication', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: { message: 'Reopen Telegram.' } }),
            { status: 401 },
          ),
        ),
    );
    await expect(api('/me')).rejects.toMatchObject({
      message: 'Reopen Telegram.',
      status: 401,
    });
  });
  it('turns a network failure into an actionable error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );
    await expect(api('/me')).rejects.toBeInstanceOf(ApiFailure);
    await expect(api('/me')).rejects.toThrow('Check your connection');
  });
});
