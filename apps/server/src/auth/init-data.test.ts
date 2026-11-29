import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateInitData } from './init-data';

const token = '123:testing_only';
const now = Date.parse('2026-12-01T12:00:00Z');
const user = { id: 42, first_name: 'Learning together' };

function signed(fields: Record<string, string> = {}) {
  const params = new URLSearchParams({
    auth_date: String(now / 1000),
    user: JSON.stringify(user),
    ...fields,
  });
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const data = [...params]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  params.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return params.toString();
}

describe('Telegram initData authentication', () => {
  it('accepts a valid identity and includes optional signature in HMAC', () => {
    expect(
      validateInitData(
        signed({ signature: 'optional-public-key-signature' }),
        token,
        3600,
        now,
      ),
    ).toEqual(user);
  });
  it('rejects a modified user', () => {
    const tampered = new URLSearchParams(signed());
    tampered.set('user', JSON.stringify({ ...user, id: 99 }));
    expect(() =>
      validateInitData(tampered.toString(), token, 3600, now),
    ).toThrow();
  });
  it('rejects another bot token', () =>
    expect(() => validateInitData(signed(), '999:wrong', 3600, now)).toThrow());
  it('rejects expired and future authentication dates', () => {
    for (const delta of [-3601000, 60000]) {
      expect(() =>
        validateInitData(
          signed({ auth_date: String((now + delta) / 1000) }),
          token,
          3600,
          now,
        ),
      ).toThrow();
    }
  });
  it('rejects duplicate fields and malformed hashes', () => {
    expect(() =>
      validateInitData(`${signed()}&user=other`, token, 3600, now),
    ).toThrow();
    expect(() => validateInitData('hash=abc', token, 3600, now)).toThrow();
  });
});
