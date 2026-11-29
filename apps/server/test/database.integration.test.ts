import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const url =
  process.env.TEST_DATABASE_URL ??
  'postgresql://refbot:refbot_local@localhost:5433/refbot_test';
// Integration tests delete their fixtures, so require a dedicated test database.
if (!new URL(url).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must name a database ending in _test.');
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url }),
});
const chatId = -990001n;

beforeAll(async () => {
  await db.$connect();
  await db.chat.upsert({
    where: { id: chatId },
    create: {
      id: chatId,
      type: 'supergroup',
      title: 'Database test',
      botStatus: 'active',
    },
    update: {},
  });
});
afterAll(async () => {
  await db.event.deleteMany({ where: { chatId } });
  await db.chat.delete({ where: { id: chatId } });
  await db.$disconnect();
});

function event(shortId: string) {
  return {
    shortId,
    chatId,
    createdById: 1n,
    title: 'Constraint test',
    startsAt: new Date('2026-12-01'),
    endsAt: new Date('2026-12-03'),
    cutoffAt: new Date('2026-12-03'),
    minStayHours: 1,
    winnerCount: 1,
  };
}

describe('Postgres business rules', () => {
  it('allows drafts but only one concurrent published event per chat', async () => {
    const results = await Promise.allSettled([
      db.event.create({ data: { ...event('db-race-a'), status: 'scheduled' } }),
      db.event.create({ data: { ...event('db-race-b'), status: 'scheduled' } }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    await expect(
      db.event.create({ data: event('db-draft') }),
    ).resolves.toMatchObject({ status: 'draft' });
  });

  it('refuses invalid settings even when the form and API are bypassed', async () => {
    await expect(
      db.event.create({ data: { ...event('db-invalid'), minStayHours: 0 } }),
    ).rejects.toThrow();
  });

  it('durably deduplicates retried Telegram updates', async () => {
    const id = 99000001n;
    await db.telegramUpdate.deleteMany({ where: { id } });
    try {
      const results = await Promise.all([
        db.telegramUpdate.createMany({
          data: [{ id, payload: { update_id: Number(id) } }],
          skipDuplicates: true,
        }),
        db.telegramUpdate.createMany({
          data: [{ id, payload: { update_id: Number(id) } }],
          skipDuplicates: true,
        }),
      ]);
      expect(results.reduce((total, r) => total + r.count, 0)).toBe(1);
      expect(
        await db.telegramUpdate.count({ where: { id, processedAt: null } }),
      ).toBe(1);
    } finally {
      await db.telegramUpdate.deleteMany({ where: { id } });
    }
  });
});
