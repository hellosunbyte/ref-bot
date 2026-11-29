import { Inject, Injectable, Logger } from '@nestjs/common';
import { GrammyError } from 'grammy';
import { z } from 'zod';
import type { Update } from 'grammy/types';
import { PrismaService } from '../infra/prisma.service';
import { Clock } from '../infra/clock';
import { TelegramRouter } from '../telegram/router.service';
import { TelegramService } from '../telegram/telegram.service';
import { isMember } from '../telegram/membership';
import { EventsService } from '../events/events.service';
import { LeaderboardService } from '../events/leaderboard.service';
import type { Outbox } from '../generated/prisma/client';

const eventAction = z.object({ eventId: z.string().uuid() });
const approvalAction = eventAction.extend({
  chatId: z.string(),
  userId: z.number().int(),
});
const revokeAction = eventAction.extend({
  participantId: z.string().uuid(),
  chatId: z.string(),
});
const messageAction = z.object({
  chatId: z.string(),
  text: z.string(),
  appUrl: z.string().url(),
});
export const FINALIZATION_GRACE_MS = 10 * 60000;

@Injectable()
export class WorkflowService {
  private readonly startedAt: Date;
  private readonly logger = new Logger(WorkflowService.name);
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(TelegramRouter) private readonly router: TelegramRouter,
    @Inject(TelegramService) private readonly telegram: TelegramService,
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(LeaderboardService)
    private readonly leaderboard: LeaderboardService,
  ) {
    this.startedAt = this.clock.now();
  }

  async run() {
    // Process membership evidence before making scoring decisions. If there is
    // still a backlog, the next sweep drains it before any winner is finalized.
    if (!(await this.drainInbox())) return;
    const now = this.clock.now();
    const dueEvents = await this.db.event.findMany({
      where: { status: { in: ['scheduled', 'active', 'ended'] } },
      orderBy: { startsAt: 'asc' },
      take: 500,
    });
    for (const event of dueEvents)
      await this.attempt('event', event.id, async () => {
        await this.events.locked(event.id, async (tx, current) => {
          if (
            current.status === 'scheduled' &&
            current.startsAt <= now &&
            current.cutoffAt > now
          ) {
            const chat = await tx.chat.findUniqueOrThrow({
              where: { id: current.chatId },
            });
            if (chat.botStatus !== 'active') return;
            await tx.event.update({
              where: { id: current.id },
              data: { status: 'active' },
            });
            await tx.outbox.createMany({
              data: [
                {
                  key: `announce-${current.id}`,
                  kind: 'announce',
                  payload: { eventId: current.id },
                },
              ],
              skipDuplicates: true,
            });
          }
          if (
            ['scheduled', 'active'].includes(current.status) &&
            current.cutoffAt <= now
          ) {
            await tx.event.update({
              where: { id: current.id },
              data: { status: 'ended' },
            });
            await this.events.queueRevocations(tx, current.id, current.chatId);
          }
        });
      });

    const dueReferrals = await this.db.referral.findMany({
      where: {
        status: 'pending_stay',
        eligibleAt: { lte: now },
        event: {
          status: { in: ['active', 'ended'] },
          chat: { botStatus: 'active' },
        },
      },
      include: { event: true },
      orderBy: { eligibleAt: 'asc' },
      take: 100,
    });
    for (const referral of dueReferrals)
      await this.attempt('stay-check', referral.id, async () => {
        const membership = await this.telegram.api.getChatMember(
          String(referral.event.chatId),
          Number(referral.referredUserId),
        );
        await this.events.locked(referral.eventId, async (tx, event) => {
          if (
            !['active', 'ended'].includes(event.status) ||
            (await tx.telegramUpdate.count({ where: { processedAt: null } }))
          )
            return;
          const member = isMember(membership);
          await tx.referral.updateMany({
            where: { id: referral.id, status: 'pending_stay' },
            data: member
              ? { status: 'verified', verifiedAt: referral.eligibleAt }
              : { status: 'left', leftAt: now },
          });
        });
      });

    const ended = await this.db.event.findMany({
      where: { status: 'ended' },
      take: 500,
    });
    for (const event of ended)
      await this.attempt('finalize', event.id, async () => {
        await this.events.locked(event.id, async (tx, current) => {
          const readyAt =
            current.cutoffAt.getTime() +
            current.minStayHours * 3600000 +
            FINALIZATION_GRACE_MS;
          // After a restart, allow Telegram's pending deliveries to catch up
          // before finalizing an event whose original grace period already passed.
          const caughtUpAt = this.startedAt.getTime() + FINALIZATION_GRACE_MS;
          if (
            current.status !== 'ended' ||
            now.getTime() < Math.max(readyAt, caughtUpAt)
          )
            return;
          if (await tx.telegramUpdate.count({ where: { processedAt: null } }))
            return;
          if (
            await tx.referral.count({
              where: { eventId: current.id, status: 'pending_stay' },
            })
          )
            return;
          await tx.referral.updateMany({
            where: { eventId: current.id, status: 'pending_approval' },
            data: { status: 'rejected', rejectReason: 'never_joined' },
          });
          const ranked = await this.leaderboard.ranked(
            current.id,
            current.winnerCount,
            null,
            tx,
          );
          const winners = ranked.filter((r) => r.verified > 0);
          if (winners.length)
            await tx.winner.createMany({
              data: winners.map((r) => ({
                eventId: current.id,
                userId: r.userId,
                rank: r.rank,
                verifiedCount: r.verified,
              })),
            });
          await tx.event.update({
            where: { id: current.id },
            data: { status: 'finalized', finalizedAt: now },
          });
          await tx.outbox.createMany({
            data: [
              {
                key: `results-${current.id}`,
                kind: 'results',
                payload: { eventId: current.id },
              },
            ],
            skipDuplicates: true,
          });
        });
      });
    await this.deliverOutbox();
  }

  async drainInbox() {
    const updates = await this.db.telegramUpdate.findMany({
      where: { processedAt: null },
      orderBy: { id: 'asc' },
      take: 100,
    });
    for (const update of updates) {
      try {
        await this.router.handle(update.payload as unknown as Update);
        await this.db.telegramUpdate.update({
          where: { id: update.id },
          data: { processedAt: this.clock.now(), lastError: null },
        });
      } catch (error) {
        await this.db.telegramUpdate.update({
          where: { id: update.id },
          data: {
            attempts: { increment: 1 },
            lastError: error instanceof Error ? error.name : 'UnknownError',
          },
        });
        this.logger.error(
          `Update ${update.id} will retry; later scoring is waiting.`,
        );
        return false;
      }
    }
    return (
      (await this.db.telegramUpdate.count({ where: { processedAt: null } })) ===
      0
    );
  }

  async deliverOutbox() {
    const actions = await this.db.outbox.findMany({
      where: { completedAt: null, nextAttemptAt: { lte: this.clock.now() } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    for (const action of actions) {
      try {
        await this.deliver(action);
        await this.db.outbox.update({
          where: { id: action.id },
          data: { completedAt: this.clock.now() },
        });
      } catch (error) {
        // The intention remains in Postgres even if Redis is lost. Retry with
        // backoff; never turn a Telegram outage into a rejected referral.
        const delay = Math.min(
          900000,
          1000 * 2 ** Math.min(action.attempts, 10),
        );
        await this.db.outbox.update({
          where: { id: action.id },
          data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(this.clock.now().getTime() + delay),
          },
        });
        this.logger.warn(
          `Action ${action.id} (${action.kind}) will retry: ${error instanceof Error ? error.name : 'UnknownError'}`,
        );
      }
    }
  }

  private async deliver(action: Outbox) {
    if (action.kind === 'approve') {
      const payload = approvalAction.parse(action.payload);
      const event = await this.db.event.findUnique({
        where: { id: payload.eventId },
      });
      if (!event || ['cancelled', 'finalized'].includes(event.status)) return;
      try {
        await this.telegram.api.approveChatJoinRequest(
          payload.chatId,
          payload.userId,
        );
      } catch (error) {
        // An admin may already have processed the request, or the user may
        // have withdrawn it. These responses mean there is nothing left to do.
        if (!(
          error instanceof GrammyError &&
          error.error_code === 400 &&
          /HIDE_REQUESTER_MISSING|USER_ALREADY_PARTICIPANT|CHAT_JOIN_REQUEST_NOT_FOUND/.test(
            error.description,
          )
        ))
          throw error;
      }
    } else if (action.kind === 'revoke') {
      const payload = revokeAction.parse(action.payload);
      const participant = await this.db.participant.findUnique({
        where: { id: payload.participantId },
      });
      if (!participant || participant.revokedAt) return;
      try {
        await this.telegram.api.revokeChatInviteLink(
          payload.chatId,
          participant.inviteLink,
        );
      } catch (error) {
        if (!(
          error instanceof GrammyError &&
          error.error_code === 400 &&
          /INVITE_HASH_EXPIRED|INVITE_HASH_INVALID|INVITE_REVOKED/.test(
            error.description,
          )
        ))
          throw error;
      }
      await this.db.participant.update({
        where: { id: participant.id },
        data: { revokedAt: this.clock.now() },
      });
    } else if (action.kind === 'announce' || action.kind === 'results') {
      const { eventId } = eventAction.parse(action.payload);
      const event = await this.db.event.findUnique({ where: { id: eventId } });
      if (!event) return;
      if (
        action.kind === 'announce' &&
        (event.status !== 'active' ||
          event.cutoffAt <= this.clock.now() ||
          event.announceMessageId !== null)
      )
        return;
      if (action.kind === 'results' && event.status !== 'finalized') return;
      const winners =
        action.kind === 'results'
          ? await this.leaderboard.winners(eventId)
          : [];
      const text =
        action.kind === 'announce'
          ? `${event.title}\n\nInvite friends and earn credit after they stay ${event.minStayHours} hours. Existing members and rejoins don’t count. Verified credit stays earned after later departures. Ties go to whoever reached the score first.\n\n${event.prizeText ? `Prizes: ${event.prizeText}\n` : ''}Ends: ${event.cutoffAt.toISOString()}\nEvent code: ${event.shortId}\n\nGet your personal link below, or send /mylink ${event.shortId} to the bot.`
          : `${event.title} — final results\n\n${winners.length ? winners.map((w) => `${w.rank}. ${w.name}: ${w.verifiedCount} verified invites`).join('\n') : 'No qualifying referrals this time.'}\n\nThank you for growing the community.`;
      const boundedText =
        text.length > 4000
          ? `${text.slice(0, 3900)}\n\nSee the complete results in the Mini App.`
          : text;
      const sent = await this.telegram.api.sendMessage(
        String(event.chatId),
        boundedText,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text:
                    action.kind === 'announce' ? 'Get my link' : 'View results',
                  url: this.telegram.appLink(event.shortId),
                },
              ],
            ],
          },
        },
      );
      if (action.kind === 'announce') {
        await this.db.event.update({
          where: { id: eventId },
          data: { announceMessageId: sent.message_id },
        });
        await this.telegram.api
          .pinChatMessage(String(event.chatId), sent.message_id, {
            disable_notification: true,
          })
          .catch(() => undefined);
      }
    } else if (action.kind === 'message') {
      const payload = messageAction.parse(action.payload);
      await this.telegram.api.sendMessage(payload.chatId, payload.text, {
        reply_markup: {
          inline_keyboard: [[{ text: 'Open ref-bot', url: payload.appUrl }]],
        },
      });
    } else throw new Error('Unknown outbox action.');
  }

  private async attempt(kind: string, id: string, action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      this.logger.warn(
        `${kind} ${id} will retry: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    }
  }
}
