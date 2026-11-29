import { Test } from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { User } from 'grammy/types';
import { PrismaService } from '../src/infra/prisma.service';
import { Clock } from '../src/infra/clock';
import { TelegramService } from '../src/telegram/telegram.service';
import { ParticipantsService } from '../src/participants/participants.service';
import { ReferralsService } from '../src/referrals/referrals.service';
import { ChatsService } from '../src/telegram/chats.service';
import { TelegramRouter } from '../src/telegram/router.service';
import { clearChat, testDatabase } from './helpers';

const db = testDatabase();
const chatId = -990002n;
const now = new Date('2026-12-02T12:00:00Z');
const api = {
  getChatMember: vi.fn().mockResolvedValue({ status: 'member' }),
  createChatInviteLink: vi.fn().mockImplementation(async () => ({
    invite_link: `https://t.me/+test-${crypto.randomUUID()}`,
  })),
  revokeChatInviteLink: vi.fn().mockResolvedValue({}),
};
let links: ParticipantsService;
let referrals: ReferralsService;
let router: TelegramRouter;
let eventId: string;
let inviteLink: string;
let participantId: string;
const user: User = { id: 8202, first_name: 'Invited member', is_bot: false };

beforeAll(async () => {
  const module = await Test.createTestingModule({
    providers: [
      { provide: PrismaService, useValue: db },
      { provide: TelegramService, useValue: { api } },
      { provide: Clock, useValue: { now: () => now } },
      ParticipantsService,
      ReferralsService,
      ChatsService,
      TelegramRouter,
    ],
  }).compile();
  links = module.get(ParticipantsService);
  referrals = module.get(ReferralsService);
  router = module.get(TelegramRouter);
});
beforeEach(async () => {
  vi.clearAllMocks();
  await clearChat(db, chatId);
  await db.chat.create({
    data: {
      id: chatId,
      title: 'Referral tests',
      type: 'supergroup',
      botStatus: 'active',
      canInvite: true,
      canPost: true,
    },
  });
  const event = await db.event.create({
    data: {
      shortId: 'referral-tests',
      chatId,
      createdById: 8201n,
      title: 'Test event',
      status: 'active',
      startsAt: new Date('2026-12-01'),
      endsAt: new Date('2026-12-03'),
      cutoffAt: new Date('2026-12-03'),
      minStayHours: 24,
      winnerCount: 3,
    },
  });
  eventId = event.id;
  const participant = await db.participant.create({
    data: { eventId, userId: 8201n, inviteLink: 'https://t.me/+test-personal' },
  });
  inviteLink = participant.inviteLink;
  participantId = participant.id;
});
afterAll(async () => {
  await clearChat(db, chatId);
  await db.tgUser.deleteMany({ where: { id: user.id } });
  await db.$disconnect();
});

describe('personal links and referral attribution', () => {
  it('corrects a stay check when delayed leave evidence proves the member left too soon', async () => {
    await referrals.record(chatId, user, now, 'join', inviteLink);
    await db.referral.updateMany({
      where: { eventId },
      data: {
        status: 'verified',
        verifiedAt: new Date(now.getTime() + 86400000),
      },
    });
    await referrals.leave(chatId, user.id, new Date(now.getTime() + 1000));
    expect(await db.referral.findFirst({ where: { eventId } })).toMatchObject({
      status: 'left',
      verifiedAt: null,
    });
  });
  it('creates one Telegram link under concurrent repeated requests', async () => {
    const results = await Promise.all([
      links.getLink('referral-tests', 8203),
      links.getLink('referral-tests', 8203),
      links.getLink('referral-tests', 8203),
    ]);
    expect(new Set(results.map((r) => r.inviteLink)).size).toBe(1);
    expect(api.createChatInviteLink).toHaveBeenCalledTimes(1);
  });
  it('uses the stored join request when the approval update omits the link', async () => {
    await referrals.record(chatId, user, now, 'request', inviteLink);
    await referrals.record(chatId, user, now, 'request', inviteLink);
    await referrals.record(
      chatId,
      user,
      new Date(now.getTime() + 1000),
      'join',
    );
    const referral = await db.referral.findUniqueOrThrow({
      where: {
        eventId_referredUserId: { eventId, referredUserId: BigInt(user.id) },
      },
    });
    expect(referral).toMatchObject({
      participantId,
      status: 'pending_stay',
      joinedAt: new Date(now.getTime() + 1000),
      eligibleAt: new Date(now.getTime() + 86401000),
    });
    expect(
      await db.outbox.count({
        where: {
          kind: 'approve',
          payload: { path: ['eventId'], equals: eventId },
        },
      }),
    ).toBe(1);
  });
  it('preserves first attribution and does not restart a leave/rejoin stay timer', async () => {
    const other = await db.participant.create({
      data: { eventId, userId: 8204n, inviteLink: 'https://t.me/+other' },
    });
    await referrals.record(chatId, user, now, 'join', inviteLink);
    await referrals.leave(chatId, user.id, new Date(now.getTime() + 1000));
    await referrals.record(
      chatId,
      user,
      new Date(now.getTime() + 2000),
      'join',
      other.inviteLink,
    );
    const rows = await db.referral.findMany({ where: { eventId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      participantId,
      joinedAt: now,
      status: 'left',
    });
  });
  it('rejects a previously observed member', async () => {
    await db.chatMemberSeen.create({
      data: {
        chatId,
        userId: BigInt(user.id),
        firstSeenAt: new Date('2026-12-01'),
      },
    });
    await referrals.record(chatId, user, now, 'join', inviteLink);
    expect(await db.referral.findFirst({ where: { eventId } })).toMatchObject({
      status: 'rejected',
      rejectReason: 'existing_member',
    });
  });
  it('rejects approval joins at the cutoff even if the request arrived earlier', async () => {
    await referrals.record(chatId, user, now, 'request', inviteLink);
    await referrals.record(chatId, user, new Date('2026-12-03'), 'join');
    expect(await db.referral.findFirst({ where: { eventId } })).toMatchObject({
      status: 'rejected',
      rejectReason: 'after_end',
    });
  });
  it('keeps earned credit after a later departure', async () => {
    await referrals.record(chatId, user, now, 'join', inviteLink);
    await db.referral.updateMany({
      where: { eventId },
      data: { status: 'verified' },
    });
    await referrals.leave(chatId, user.id, new Date(now.getTime() + 86401000));
    expect(await db.referral.findFirst({ where: { eventId } })).toMatchObject({
      status: 'verified',
      leftAt: new Date(now.getTime() + 86401000),
    });
  });
  it('awards credit when the member leaves after the deadline but before a delayed worker runs', async () => {
    await referrals.record(chatId, user, now, 'join', inviteLink);
    await referrals.leave(chatId, user.id, new Date(now.getTime() + 86401000));
    expect(await db.referral.findFirst({ where: { eventId } })).toMatchObject({
      status: 'verified',
      verifiedAt: new Date(now.getTime() + 86400000),
    });
  });
  it('does not treat an administrator promotion as another join', async () => {
    await router.handle({
      update_id: 9900200,
      chat_member: {
        chat: {
          id: Number(chatId),
          type: 'supergroup',
          title: 'Referral tests',
        },
        from: user,
        date: now.getTime() / 1000,
        old_chat_member: { status: 'member', user },
        new_chat_member: { status: 'creator', user, is_anonymous: false },
      },
    });
    expect(await db.referral.count({ where: { eventId } })).toBe(0);
    expect(
      await db.chatMemberSeen.count({
        where: { chatId, userId: BigInt(user.id) },
      }),
    ).toBe(1);
  });
});
