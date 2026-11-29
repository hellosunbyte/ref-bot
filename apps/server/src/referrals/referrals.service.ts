import { Inject, Injectable } from '@nestjs/common';
import type { User } from 'grammy/types';
import { PrismaService } from '../infra/prisma.service';
import { rejectionReason, eligibleAt } from './rules';

@Injectable()
export class ReferralsService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async record(
    chatId: bigint,
    user: User,
    at: Date,
    mode: 'request' | 'join',
    link?: string,
  ) {
    // Approval updates can omit invite_link. Use the earlier join request's
    // saved attribution, rather than guessing from who approved the member.
    const pending =
      mode === 'join' && !link
        ? await this.db.referral.findFirst({
            where: {
              referredUserId: BigInt(user.id),
              status: 'pending_approval',
              requestedAt: { lte: at },
              event: { chatId },
            },
            orderBy: { requestedAt: 'desc' },
            include: { participant: true },
          })
        : null;
    const participant = link
      ? await this.db.participant.findUnique({ where: { inviteLink: link } })
      : pending?.participant;
    if (!participant) return;
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${participant.eventId}, 0))`;
      const event = await tx.event.findUniqueOrThrow({
        where: { id: participant.eventId },
      });
      if (event.chatId !== chatId) return;
      const existing = await tx.referral.findUnique({
        where: {
          eventId_referredUserId: {
            eventId: event.id,
            referredUserId: BigInt(user.id),
          },
        },
      });
      const seen = await tx.chatMemberSeen.findUnique({
        where: { chatId_userId: { chatId, userId: BigInt(user.id) } },
      });
      // First attribution stays fixed. Rejoining must not reset the stay timer.
      if (!existing) {
        const reason = rejectionReason({
          referrerId: participant.userId,
          referredId: BigInt(user.id),
          at,
          startsAt: event.startsAt,
          cutoffAt: event.cutoffAt,
          firstSeenAt: seen?.firstSeenAt,
          eventStatus: event.status,
          isBot: user.is_bot,
        });
        await tx.referral.createMany({
          data: [
            {
              eventId: event.id,
              participantId: participant.id,
              referredUserId: BigInt(user.id),
              status: reason
                ? 'rejected'
                : mode === 'request'
                  ? 'pending_approval'
                  : 'pending_stay',
              rejectReason: reason,
              requestedAt: mode === 'request' ? at : null,
              joinedAt: mode === 'join' ? at : null,
              eligibleAt:
                mode === 'join' && !reason
                  ? eligibleAt(at, event.minStayHours)
                  : null,
            },
          ],
          skipDuplicates: true,
        });
      } else if (mode === 'join' && existing.status === 'pending_approval') {
        const originalParticipant = await tx.participant.findUniqueOrThrow({
          where: { id: existing.participantId },
        });
        const reason = rejectionReason({
          referrerId: originalParticipant.userId,
          referredId: BigInt(user.id),
          at,
          startsAt: event.startsAt,
          cutoffAt: event.cutoffAt,
          eventStatus: event.status,
          isBot: user.is_bot,
        });
        await tx.referral.updateMany({
          where: { id: existing.id, status: 'pending_approval' },
          data: {
            joinedAt: at,
            eligibleAt: reason ? null : eligibleAt(at, event.minStayHours),
            status: reason ? 'rejected' : 'pending_stay',
            rejectReason: reason,
          },
        });
      }
      if (
        mode === 'request' &&
        !['cancelled', 'finalized', 'draft'].includes(event.status)
      ) {
        await tx.outbox.createMany({
          data: [
            {
              key: `approve-${event.id}-${user.id}-${at.getTime()}`,
              kind: 'approve',
              payload: {
                chatId: String(chatId),
                userId: user.id,
                eventId: event.id,
              },
            },
          ],
          skipDuplicates: true,
        });
      }
    });
  }
  async leave(chatId: bigint, userId: number, at: Date) {
    await this.db.referral.updateMany({
      where: {
        referredUserId: BigInt(userId),
        event: { chatId },
        status: 'pending_stay',
        joinedAt: { lte: at },
        eligibleAt: { gt: at },
      },
      data: { status: 'left', leftAt: at },
    });
    // A busy worker may not have run the stay check yet. Telegram's leave time
    // still proves that the member reached the deadline, so preserve credit.
    await this.db
      .$executeRaw`UPDATE referral SET status = 'verified', verified_at = eligible_at, left_at = ${at} WHERE status = 'pending_stay' AND referred_user_id = ${BigInt(userId)} AND eligible_at <= ${at} AND event_id IN (SELECT id FROM event WHERE chat_id = ${chatId} AND status <> 'cancelled')`;
    // Earned credit survives later departures; leftAt records retention data.
    await this.db.referral.updateMany({
      where: {
        referredUserId: BigInt(userId),
        event: { chatId },
        status: 'verified',
        joinedAt: { lte: at },
      },
      data: { leftAt: at },
    });
  }
}
