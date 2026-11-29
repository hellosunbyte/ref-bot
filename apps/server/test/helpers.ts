import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

export const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://refbot:refbot_local@localhost:5433/refbot_test';
if (!new URL(testDatabaseUrl).pathname.endsWith('_test'))
  throw new Error('Tests require a database ending in _test.');

export function testDatabase() {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: testDatabaseUrl }),
  });
}

// Delete only the chat owned by this test, never a shared database-wide truncate.
export async function clearChat(db: PrismaClient, chatId: bigint) {
  const events = await db.event.findMany({
    where: { chatId },
    select: { id: true },
  });
  const ids = events.map((e) => e.id);
  await db.outbox.deleteMany({
    where: {
      OR: [
        { payload: { path: ['chatId'], equals: String(chatId) } },
        ...ids.map((id) => ({ key: { contains: id } })),
      ],
    },
  });
  await db.winner.deleteMany({ where: { eventId: { in: ids } } });
  await db.referral.deleteMany({ where: { eventId: { in: ids } } });
  await db.participant.deleteMany({ where: { eventId: { in: ids } } });
  await db.event.deleteMany({ where: { chatId } });
  await db.chat.deleteMany({ where: { id: chatId } });
}
