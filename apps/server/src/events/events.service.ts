import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { eventInputSchema } from '@refbot/shared';
import { Prisma, type Event } from '../generated/prisma/client';
import { PrismaService } from '../infra/prisma.service';
import { Clock } from '../infra/clock';
import { parseInput } from '../common/http';
import { LeaderboardService } from './leaderboard.service';
import { ChatsService } from '../telegram/chats.service';

const includeEvent = {
  chat: true,
  _count: { select: { participants: true, referrals: true } },
} as const;

@Injectable()
export class EventsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(LeaderboardService)
    private readonly leaderboard: LeaderboardService,
    @Inject(ChatsService) private readonly chats: ChatsService,
  ) {}

  async get(id: string) {
    const event = await this.db.event.findUnique({
      where: { id },
      include: includeEvent,
    });
    if (!event) throw new NotFoundException('Event not found.');
    return event;
  }
  list(chatId: bigint) {
    return this.db.event.findMany({
      where: { chatId },
      include: includeEvent,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  async create(chatId: bigint, userId: number, body: unknown) {
    const input = parseInput(eventInputSchema, body);
    if (Date.parse(input.startsAt) < this.clock.now().getTime() - 60000)
      throw new ConflictException('Start time must be now or in the future.');
    return this.db.event.create({
      data: {
        ...input,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        cutoffAt: new Date(input.endsAt),
        shortId: randomBytes(6).toString('base64url'),
        chatId,
        createdById: BigInt(userId),
      },
      include: includeEvent,
    });
  }

  async locked<T>(
    id: string,
    action: (tx: Prisma.TransactionClient, event: Event) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
        const event = await tx.event.findUnique({ where: { id } });
        if (!event) throw new NotFoundException('Event not found.');
        return action(tx, event);
      },
      { timeout: 30000 },
    );
  }

  async edit(id: string, body: unknown) {
    const changes = parseInput(z.record(z.unknown()), body);
    return this.locked(id, async (tx, event) => {
      if (!['draft', 'scheduled'].includes(event.status))
        throw new ConflictException(
          'Only draft or scheduled events can be edited.',
        );
      const input = parseInput(eventInputSchema, {
        title: event.title,
        startsAt: event.startsAt.toISOString(),
        endsAt: event.endsAt.toISOString(),
        minStayHours: event.minStayHours,
        winnerCount: event.winnerCount,
        prizeText: event.prizeText,
        useJoinRequests: event.useJoinRequests,
        ...changes,
      });
      if (Date.parse(input.startsAt) < this.clock.now().getTime() - 60000)
        throw new ConflictException('Start time must be now or in the future.');
      return tx.event.update({
        where: { id },
        data: {
          ...input,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          cutoffAt: new Date(input.endsAt),
        },
        include: includeEvent,
      });
    });
  }
  async publish(id: string) {
    const event = await this.get(id);
    await this.chats.ensureReady(event.chatId);
    try {
      return await this.locked(id, async (tx, event) => {
        if (event.status !== 'draft')
          throw new ConflictException('Only drafts can be published.');
        if (event.endsAt <= this.clock.now())
          throw new ConflictException(
            'This event has already expired. Edit its dates first.',
          );
        const chat = await tx.chat.findUniqueOrThrow({
          where: { id: event.chatId },
        });
        if (chat.botStatus !== 'active')
          throw new ConflictException(
            'Restore the bot’s invite and posting permissions first.',
          );
        return tx.event.update({
          where: { id },
          data: { status: 'scheduled' },
          include: includeEvent,
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          'This community already has a scheduled or active event.',
        );
      throw error;
    }
  }

  async close(id: string, cancel: boolean) {
    return this.locked(id, async (tx, event) => {
      if (
        cancel
          ? !['draft', 'scheduled', 'active'].includes(event.status)
          : event.status !== 'active'
      )
        throw new ConflictException(
          'This action is not available in the event’s current state.',
        );
      const cutoffAt = new Date(
        Math.min(this.clock.now().getTime(), event.cutoffAt.getTime()),
      );
      const updated = await tx.event.update({
        where: { id },
        data: { status: cancel ? 'cancelled' : 'ended', cutoffAt },
        include: includeEvent,
      });
      if (cancel)
        await tx.referral.updateMany({
          where: {
            eventId: id,
            status: { in: ['pending_approval', 'pending_stay'] },
          },
          data: { status: 'rejected', rejectReason: 'event_cancelled' },
        });
      await this.queueRevocations(tx, id, event.chatId);
      return updated;
    });
  }
  async queueRevocations(
    tx: Prisma.TransactionClient,
    eventId: string,
    chatId: bigint,
  ) {
    const participants = await tx.participant.findMany({
      where: { eventId, revokedAt: null },
    });
    if (participants.length)
      await tx.outbox.createMany({
        data: participants.map((p) => ({
          key: `revoke-${p.id}`,
          kind: 'revoke',
          payload: { participantId: p.id, chatId: String(chatId), eventId },
        })),
        skipDuplicates: true,
      });
  }
  async publicEvent(shortId: string) {
    const event = await this.db.event.findUnique({
      where: { shortId },
      include: { chat: true },
    });
    if (!event || event.status === 'draft')
      throw new NotFoundException('Event not found.');
    return {
      shortId,
      title: event.title,
      status: event.status,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      cutoffAt: event.cutoffAt,
      minStayHours: event.minStayHours,
      winnerCount: event.winnerCount,
      prizeText: event.prizeText,
      chat: {
        title: event.chat.title,
        username: event.chat.username,
        type: event.chat.type,
        botStatus: event.chat.botStatus,
      },
      winners:
        event.status === 'finalized'
          ? await this.leaderboard.winners(event.id)
          : [],
    };
  }
  async myStats(shortId: string, userId: number) {
    const event = await this.db.event.findUnique({ where: { shortId } });
    if (!event || event.status === 'draft')
      throw new NotFoundException('Event not found.');
    const [participant, [row], tier] = await Promise.all([
      this.db.participant.findUnique({
        where: {
          eventId_userId: { eventId: event.id, userId: BigInt(userId) },
        },
      }),
      this.leaderboard.ranked(event.id, 1, BigInt(userId)),
      this.leaderboard.ranked(event.id, event.winnerCount),
    ]);
    const threshold = tier[event.winnerCount - 1]?.verified ?? 0;
    return {
      inviteLink: participant?.inviteLink ?? null,
      rank: row?.rank ?? null,
      verified: row?.verified ?? 0,
      pending: row?.pending ?? 0,
      left: row?.left ?? 0,
      rejected: row?.rejected ?? 0,
      nextPrizeDistance:
        row && row.rank <= event.winnerCount && row.verified > 0
          ? 0
          : Math.max(1, threshold + 1 - (row?.verified ?? 0)),
    };
  }
}
