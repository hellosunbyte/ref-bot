import { config } from 'dotenv';
import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://refbot:refbot_local@localhost:5433/refbot',
  }),
});
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6380', {
  maxRetriesPerRequest: 1,
});
redis.on('error', () => {
  /* A sanitized summary is printed below. */
});

async function diagnose() {
  try {
    await db.$queryRaw`SELECT 1`;
    const [
      ping,
      unprocessedUpdates,
      oldestUpdate,
      retryingUpdates,
      pendingDeliveries,
      retryingDeliveries,
      overdueStayChecks,
      eventsByStatus,
    ] = await Promise.all([
      redis.ping(),
      db.telegramUpdate.count({ where: { processedAt: null } }),
      db.telegramUpdate.findFirst({
        where: { processedAt: null },
        orderBy: { receivedAt: 'asc' },
        select: { receivedAt: true, attempts: true, lastError: true },
      }),
      db.telegramUpdate.count({
        where: { processedAt: null, attempts: { gt: 0 } },
      }),
      db.outbox.count({ where: { completedAt: null } }),
      db.outbox.count({ where: { completedAt: null, attempts: { gt: 0 } } }),
      db.referral.count({
        where: { status: 'pending_stay', eligibleAt: { lt: new Date() } },
      }),
      db.event.groupBy({ by: ['status'], _count: true }),
    ]);
    // Report useful counts without invite URLs, raw updates, or credentials.
    console.log(
      JSON.stringify(
        {
          database: 'ok',
          redis: ping === 'PONG' ? 'ok' : 'unavailable',
          unprocessedUpdates,
          oldestUpdate,
          retryingUpdates,
          pendingDeliveries,
          retryingDeliveries,
          overdueStayChecks,
          eventsByStatus,
        },
        null,
        2,
      ),
    );
  } finally {
    await db.$disconnect();
    await redis.quit();
  }
}
void diagnose().catch((error: unknown) => {
  console.error(
    `Diagnostics failed: ${error instanceof Error ? error.name : 'UnknownError'}`,
  );
  process.exitCode = 1;
});
