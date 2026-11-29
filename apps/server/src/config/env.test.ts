import { describe, expect, it } from 'vitest';
import { envSchema } from './env';

const local = {
  DATABASE_URL: 'postgresql://localhost/refbot',
  REDIS_URL: 'redis://localhost:6380',
  BOT_TOKEN: '123:test_token',
  BOT_USERNAME: 'test_bot',
  TMA_ORIGIN: 'http://localhost:5173',
};

describe('startup configuration', () => {
  it('rejects non-web Mini App URLs and normalizes a trailing slash', () => {
    expect(
      envSchema.safeParse({ ...local, TMA_ORIGIN: 'ftp://example.com' })
        .success,
    ).toBe(false);
    expect(
      envSchema.parse({ ...local, TMA_ORIGIN: 'https://example.com/' })
        .TMA_ORIGIN,
    ).toBe('https://example.com');
  });
  it('allows local polling and gives authentication a one-hour lifetime', () => {
    expect(envSchema.parse(local).AUTH_MAX_AGE_SECONDS).toBe(3600);
  });
  it('requires webhook HTTPS and a strong secret', () => {
    expect(
      envSchema.safeParse({
        ...local,
        BOT_MODE: 'webhook',
        WEBHOOK_URL: 'http://example.com',
        WEBHOOK_SECRET: 'short',
      }).success,
    ).toBe(false);
  });
  it('refuses a disabled production bot and an insecure app origin', () => {
    expect(
      envSchema.safeParse({
        ...local,
        NODE_ENV: 'production',
        BOT_MODE: 'disabled',
      }).success,
    ).toBe(false);
  });
});
