import { describe, expect, it, vi } from 'vitest';
import { JsonLogger } from './json-logger';

describe('operational logging', () => {
  it('keeps safe missing-field instructions readable during startup', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = new Error('Invalid environment: BOT_USERNAME is required.');
    error.name = 'EnvironmentError';
    new JsonLogger().error(error);
    expect(String(log.mock.calls[0][0])).toContain('BOT_USERNAME is required');
    log.mockRestore();
  });
  it('emits JSON and redacts bot tokens and database credentials', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    new JsonLogger().log(
      'Connection postgresql://name:password@host/db and 123456:abcdefghijklmnopqr',
      'Test',
    );
    const text = String(log.mock.calls[0][0]);
    expect(JSON.parse(text)).toMatchObject({ level: 'info', context: 'Test' });
    expect(text).not.toContain('password');
    expect(text).not.toContain('abcdefghijklmnopqr');
    log.mockRestore();
  });
  it('omits raw objects that could contain authentication data', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    new JsonLogger().error({ headers: { authorization: 'private-init-data' } });
    expect(String(log.mock.calls[0][0])).not.toContain('private-init-data');
    log.mockRestore();
  });
});
