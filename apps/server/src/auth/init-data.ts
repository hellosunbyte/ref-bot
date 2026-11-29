import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const telegramUserSchema = z.object({
  id: z.number().int().positive().safe(),
  first_name: z.string().min(1).max(256),
  username: z.string().max(64).optional(),
});
export type TelegramIdentity = z.infer<typeof telegramUserSchema>;

/** Telegram signs initData; the browser's user object alone is not proof.
 * See https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function validateInitData(
  raw: string,
  token: string,
  maxAgeSeconds: number,
  now = Date.now(),
): TelegramIdentity {
  if (!raw || raw.length > 16384) throw new Error('Invalid initData.');
  const params = new URLSearchParams(raw);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length)
    throw new Error('Duplicate initData fields.');
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) throw new Error('Invalid hash.');
  params.delete('hash');
  // The bot-token HMAC includes every field except hash, including signature
  // when present. The separate public-key validation scheme has different rules.
  const checkString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', secret).update(checkString).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex')))
    throw new Error('Invalid signature.');
  const authDate = Number(params.get('auth_date'));
  const age = now / 1000 - authDate;
  if (!Number.isSafeInteger(authDate) || age < -30 || age > maxAgeSeconds)
    throw new Error('Expired initData.');
  return telegramUserSchema.parse(JSON.parse(params.get('user') ?? 'null'));
}
