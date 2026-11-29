import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AppModule } from '../src/app.module';
import { EnvService } from '../src/config/env';
import { Clock } from '../src/infra/clock';
import { PrismaService } from '../src/infra/prisma.service';
import { RedisService } from '../src/infra/infra.module';
import { configureHttp } from '../src/common/setup-http';
import { TelegramRouter } from '../src/telegram/router.service';
import { TelegramService } from '../src/telegram/telegram.service';
import { TelegramReceiver } from '../src/telegram/receiver.service';
import { WorkerRunner } from '../src/jobs/jobs.module';
import {
  WorkflowService,
  FINALIZATION_GRACE_MS,
} from '../src/jobs/workflow.service';
import { EventsService } from '../src/events/events.service';
import { LeaderboardService } from '../src/events/leaderboard.service';
import { clearChat, testDatabaseUrl } from './helpers';

const chatId = -990003n;
const adminId = 8301;
const friendId = 8302;
const token = '9999:integration_test_only';
const start = Date.parse('2026-12-02T12:00:00Z');
let time = start;
let app: INestApplication;
let db: PrismaService;
let workflow: WorkflowService;
let events: EventsService;
let staticDirectory: string;
const api = {
  getChatMember: vi
    .fn()
    .mockImplementation(async (_chat: string, id: number) => ({
      status: id === adminId ? 'creator' : 'member',
    })),
  createChatInviteLink: vi
    .fn()
    .mockResolvedValue({ invite_link: 'https://t.me/+product-test' }),
  revokeChatInviteLink: vi.fn().mockResolvedValue({}),
  savePreparedInlineMessage: vi.fn().mockResolvedValue({
    id: 'prepared-for-authenticated-user',
    expiration_date: 1800000000,
  }),
  approveChatJoinRequest: vi.fn().mockResolvedValue(true),
  sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
  pinChatMessage: vi.fn().mockResolvedValue(true),
};

function authorization(id = adminId) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id, first_name: `Test ${id}` }),
  });
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const data = [...params]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  params.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return `tma ${params}`;
}
const settings = () => ({
  title: 'Community invite week',
  startsAt: new Date(start).toISOString(),
  endsAt: new Date(start + 3600000).toISOString(),
  minStayHours: 1,
  winnerCount: 2,
  prizeText: 'Community recognition',
});
async function create() {
  const response = await request(app.getHttpServer())
    .post(`/api/chats/${chatId}/events`)
    .set('Authorization', authorization())
    .send(settings())
    .expect(201);
  return response.body as { id: string; shortId: string };
}

beforeAll(async () => {
  staticDirectory = mkdtempSync(join(tmpdir(), 'refbot-static-test-'));
  writeFileSync(
    join(staticDirectory, 'index.html'),
    '<!doctype html><html><body>Mini App fixture</body></html>',
  );
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EnvService)
    .useValue({
      values: {
        TMA_DIST: staticDirectory,
        NODE_ENV: 'test',
        TMA_ORIGIN: 'http://localhost:5173',
        DATABASE_URL: testDatabaseUrl,
        REDIS_URL: 'redis://localhost:6380/13',
        BOT_TOKEN: token,
        BOT_USERNAME: 'refbot_test',
        BOT_MODE: 'disabled',
        TMA_SHORT_NAME: 'app',
        AUTH_MAX_AGE_SECONDS: 3600,
        WEBHOOK_SECRET: 'x'.repeat(32),
      },
    })
    .overrideProvider(Clock)
    .useValue({ now: () => new Date(time) })
    .overrideProvider(TelegramService)
    .useValue({
      api,
      botId: 9999,
      appLink: (code?: string) =>
        `https://t.me/refbot_test/app?startapp=${code ? `e_${code}` : 'admin'}`,
    })
    .overrideProvider(WorkerRunner)
    .useValue({})
    .compile();
  app = module.createNestApplication({ logger: false });
  configureHttp(app, app.get(EnvService).values);
  await app.init();
  db = app.get(PrismaService);
  workflow = app.get(WorkflowService);
  events = app.get(EventsService);
});
beforeEach(async () => {
  time = start;
  await app.get(RedisService).client.del(`http:${adminId}`, `http:${friendId}`);
  vi.clearAllMocks();
  api.getChatMember.mockImplementation(async (_chat: string, id: number) =>
    id === 9999
      ? {
          status: 'administrator',
          can_invite_users: true,
          can_post_messages: true,
        }
      : { status: id === adminId ? 'creator' : 'member' },
  );
  await clearChat(db, chatId);
  await db.telegramUpdate.deleteMany({
    where: { id: { gte: 9900300n, lt: 9900400n } },
  });
  await db.chat.create({
    data: {
      id: chatId,
      title: 'Product test community',
      type: 'supergroup',
      botStatus: 'active',
      canInvite: true,
      canPost: true,
      admins: { create: { userId: BigInt(adminId) } },
    },
  });
});
afterAll(async () => {
  await clearChat(db, chatId);
  await db.telegramUpdate.deleteMany({
    where: { id: { gte: 9900300n, lt: 9900400n } },
  });
  await db.tgUser.deleteMany({
    where: { id: { in: [BigInt(adminId), BigInt(friendId), 8303n] } },
  });
  await app.close();
  rmSync(staticDirectory, { recursive: true, force: true });
});

describe('authenticated product API and worker lifecycle', () => {
  it('serves UI routes with Telegram-compatible security headers while preserving API 404s', async () => {
    const ui = await request(app.getHttpServer())
      .get('/admin/events/00000000-0000-4000-8000-000000000001')
      .expect(200);
    expect(ui.headers['content-type']).toContain('text/html');
    expect(ui.headers['content-security-policy']).toContain(
      'https://telegram.org',
    );
    expect(ui.headers['x-frame-options']).toBeUndefined();
    await request(app.getHttpServer()).get('/api/does-not-exist').expect(404);
  });
  it('validates changed settings and returns 404 for an unknown community', async () => {
    const event = await create();
    await request(app.getHttpServer())
      .patch(`/api/events/${event.id}`)
      .set('Authorization', authorization())
      .send([])
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/chats/-999999999/events')
      .set('Authorization', authorization())
      .send(settings())
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/api/events/${event.id}`)
      .set('Authorization', authorization())
      .send({ title: 'A better title' })
      .expect(200);
    expect((await events.get(event.id)).title).toBe('A better title');
  });
  it('refuses to publish when the bot has lost invite permission', async () => {
    const event = await create();
    api.getChatMember.mockImplementation(async (_chat: string, id: number) => ({
      status: id === adminId ? 'creator' : 'member',
    }));
    await request(app.getHttpServer())
      .post(`/api/events/${event.id}/publish`)
      .set('Authorization', authorization())
      .expect(409);
    expect((await events.get(event.id)).status).toBe('draft');
  });
  it('waits for startup catch-up before finalizing an overdue event after a restart', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'ended' },
    });
    time = start + 8 * 3600000;
    // A new instance represents a restarted process while keeping the same
    // persistent database. The clock is the only input that moves forward.
    const restarted = new WorkflowService(
      db,
      app.get(Clock),
      app.get(TelegramRouter),
      app.get(TelegramService),
      events,
      app.get(LeaderboardService),
    );
    await restarted.run();
    expect((await events.get(event.id)).status).toBe('ended');
    time += FINALIZATION_GRACE_MS;
    await restarted.run();
    expect((await events.get(event.id)).status).toBe('finalized');
  });
  it('holds finalization behind a failed inbox update and recovers on retry', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'ended' },
    });
    time = start + 8 * 3600000;
    await app.get(TelegramReceiver).capture({ update_id: 9900390 });
    const handler = vi
      .spyOn(app.get(TelegramRouter), 'handle')
      .mockRejectedValueOnce(new Error('Temporary processing failure'));
    try {
      await workflow.run();
      expect((await events.get(event.id)).status).toBe('ended');
      expect(
        await db.telegramUpdate.findUnique({ where: { id: 9900390n } }),
      ).toMatchObject({ processedAt: null, attempts: 1 });
      await workflow.run();
      expect((await events.get(event.id)).status).toBe('finalized');
    } finally {
      handler.mockRestore();
    }
  });
  it('retries a failed announcement without repeating the event transition', async () => {
    const event = await create();
    await events.publish(event.id);
    api.sendMessage.mockRejectedValueOnce(new Error('Network unavailable'));
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('active');
    expect(
      await db.outbox.findFirst({ where: { key: `announce-${event.id}` } }),
    ).toMatchObject({ completedAt: null, attempts: 1 });
    time += 1001;
    await workflow.run();
    await workflow.run();
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect((await events.get(event.id)).announceMessageId).toBe(100);
  });
  it('checks the webhook secret and stores a retried delivery once', async () => {
    const env = app.get(EnvService).values;
    env.BOT_MODE = 'webhook';
    try {
      await request(app.getHttpServer())
        .post('/api/telegram/webhook')
        .set('X-Telegram-Bot-Api-Secret-Token', 'wrong')
        .send({ update_id: 9900391 })
        .expect(401);
      for (let i = 0; i < 2; i++)
        await request(app.getHttpServer())
          .post('/api/telegram/webhook')
          .set('X-Telegram-Bot-Api-Secret-Token', env.WEBHOOK_SECRET)
          .send({ update_id: 9900391 })
          .expect(201);
      expect(await db.telegramUpdate.count({ where: { id: 9900391n } })).toBe(
        1,
      );
    } finally {
      env.BOT_MODE = 'disabled';
    }
  });
  it('binds a prepared share card to the authenticated participant, ignoring a forged body user ID', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'active' },
    });
    const response = await request(app.getHttpServer())
      .post(`/api/e/${event.shortId}/share`)
      .set('Authorization', authorization())
      .send({ userId: friendId })
      .expect(201);
    expect(response.body.id).toBe('prepared-for-authenticated-user');
    expect(api.savePreparedInlineMessage.mock.calls[0][0]).toBe(adminId);
  });
  it('rejects anonymous users, members managing events, and forged resource access', async () => {
    await request(app.getHttpServer()).get('/api/chats').expect(401);
    await request(app.getHttpServer())
      .post(`/api/chats/${chatId}/events`)
      .set('Authorization', authorization(friendId))
      .send(settings())
      .expect(403);
    const event = await create();
    await request(app.getHttpServer())
      .get(`/api/events/${event.id}`)
      .set('Authorization', authorization(friendId))
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/events/not-a-uuid')
      .set('Authorization', authorization())
      .expect(400);
  });

  it('runs draft → active → attributed join → verified → finalized once', async () => {
    const event = await create();
    await request(app.getHttpServer())
      .post(`/api/events/${event.id}/publish`)
      .set('Authorization', authorization())
      .expect(201);
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('active');
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const link = await request(app.getHttpServer())
      .post(`/api/e/${event.shortId}/link`)
      .set('Authorization', authorization())
      .expect(201);
    const invite = {
      invite_link: link.body.inviteLink,
      creator: { id: 9999, first_name: 'Bot', is_bot: true },
      creates_join_request: true,
      is_primary: false,
      is_revoked: false,
    };
    const chat = {
      id: Number(chatId),
      type: 'supergroup' as const,
      title: 'Product test community',
    };
    const user = { id: friendId, first_name: 'Friend', is_bot: false };
    const receiver = app.get(TelegramReceiver);
    await receiver.capture({
      update_id: 9900301,
      chat_join_request: {
        chat,
        from: user,
        user_chat_id: friendId,
        date: start / 1000 + 5,
        invite_link: invite,
      },
    });
    await workflow.run();
    expect(api.approveChatJoinRequest).toHaveBeenCalledTimes(1);
    await receiver.capture({
      update_id: 9900302,
      chat_member: {
        chat,
        from: user,
        date: start / 1000 + 10,
        old_chat_member: { status: 'left', user },
        new_chat_member: { status: 'member', user },
      },
    });
    await workflow.run();
    const before = await request(app.getHttpServer())
      .get(`/api/e/${event.shortId}/me`)
      .set('Authorization', authorization())
      .expect(200);
    expect(before.body).toMatchObject({ pending: 1, verified: 0, rank: 1 });
    time = start + 3610001;
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('ended');
    expect(
      await db.referral.findFirst({ where: { eventId: event.id } }),
    ).toMatchObject({
      status: 'verified',
      verifiedAt: new Date(start + 3610000),
    });
    time = start + 7200000 + FINALIZATION_GRACE_MS;
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('finalized');
    expect(await db.winner.count({ where: { eventId: event.id } })).toBe(1);
    await workflow.run();
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('recovers due work without Redis job records and finalizes with deterministic winners', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'ended' },
    });
    const participant = await db.participant.create({
      data: {
        eventId: event.id,
        userId: BigInt(adminId),
        inviteLink: 'https://t.me/+due-work',
      },
    });
    await db.referral.create({
      data: {
        eventId: event.id,
        participantId: participant.id,
        referredUserId: BigInt(friendId),
        status: 'pending_stay',
        joinedAt: new Date(start + 10000),
        eligibleAt: new Date(start + 3610000),
      },
    });
    time = start + 7200000 + FINALIZATION_GRACE_MS;
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('finalized');
    expect(
      await db.winner.findMany({ where: { eventId: event.id } }),
    ).toMatchObject([{ userId: BigInt(adminId), rank: 1, verifiedCount: 1 }]);
    await workflow.run();
    expect(await db.winner.count({ where: { eventId: event.id } })).toBe(1);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const publicResult = await request(app.getHttpServer())
      .get(`/api/e/${event.shortId}`)
      .set('Authorization', authorization(friendId))
      .expect(200);
    expect(publicResult.body.winners[0].userId).toBe(String(adminId));
  });

  it('keeps a failed membership check pending and retries before finalization', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'ended' },
    });
    const participant = await db.participant.create({
      data: {
        eventId: event.id,
        userId: BigInt(adminId),
        inviteLink: 'https://t.me/+retry-work',
      },
    });
    await db.referral.create({
      data: {
        eventId: event.id,
        participantId: participant.id,
        referredUserId: BigInt(friendId),
        status: 'pending_stay',
        joinedAt: new Date(start),
        eligibleAt: new Date(start + 3600000),
      },
    });
    time = start + 7200000 + FINALIZATION_GRACE_MS;
    api.getChatMember.mockRejectedValueOnce(new Error('Telegram unavailable'));
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('ended');
    expect(
      await db.referral.findFirst({ where: { eventId: event.id } }),
    ).toMatchObject({ status: 'pending_stay' });
    await workflow.run();
    expect((await events.get(event.id)).status).toBe('finalized');
  });

  it('ranks equal scores by the time earned, then by stable participant order', async () => {
    const event = await create();
    for (const [index, userId] of [adminId, 8303].entries()) {
      const participant = await db.participant.create({
        data: {
          eventId: event.id,
          userId: BigInt(userId),
          inviteLink: `https://t.me/+rank-${index}`,
        },
      });
      await db.referral.create({
        data: {
          eventId: event.id,
          participantId: participant.id,
          referredUserId: BigInt(8310 + index),
          status: 'verified',
          joinedAt: new Date(start),
          verifiedAt: new Date(start + (index === 0 ? 2000 : 1000)),
        },
      });
    }
    const leaderboard = await app.get(LeaderboardService).ranked(event.id);
    expect(leaderboard.map((r) => r.userId)).toEqual([8303n, BigInt(adminId)]);
    const mine = await app
      .get(LeaderboardService)
      .ranked(event.id, 1, BigInt(adminId));
    expect(mine[0].rank).toBe(2);
  });

  it('cancels pending credit and revokes links without awarding winners', async () => {
    const event = await create();
    await db.event.update({
      where: { id: event.id },
      data: { status: 'active' },
    });
    const participant = await db.participant.create({
      data: {
        eventId: event.id,
        userId: BigInt(adminId),
        inviteLink: 'https://t.me/+cancel',
      },
    });
    await db.referral.create({
      data: {
        eventId: event.id,
        participantId: participant.id,
        referredUserId: BigInt(friendId),
        status: 'pending_stay',
      },
    });
    await request(app.getHttpServer())
      .post(`/api/events/${event.id}/cancel`)
      .set('Authorization', authorization())
      .expect(201);
    await workflow.run();
    expect(
      await db.referral.findFirst({ where: { eventId: event.id } }),
    ).toMatchObject({ status: 'rejected', rejectReason: 'event_cancelled' });
    expect(api.revokeChatInviteLink).toHaveBeenCalledTimes(1);
    expect(await db.winner.count({ where: { eventId: event.id } })).toBe(0);
  });

  it('rejects webhook requests in disabled mode instead of trusting an arbitrary payload', async () => {
    await request(app.getHttpServer())
      .post('/api/telegram/webhook')
      .send({ update_id: 9900399 })
      .expect(401);
    expect(await db.telegramUpdate.count({ where: { id: 9900399n } })).toBe(0);
  });
});
