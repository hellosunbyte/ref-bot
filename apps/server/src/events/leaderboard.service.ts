import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../infra/prisma.service';
import type { Prisma } from '../generated/prisma/client';

export type RankedParticipant = {
  participantId: string;
  userId: bigint;
  name: string;
  username: string | null;
  rank: number;
  verified: number;
  pending: number;
  left: number;
  rejected: number;
  reachedAt: Date | null;
};

@Injectable()
export class LeaderboardService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async ranked(
    eventId: string,
    limit = 50,
    userId: bigint | null = null,
    client: Pick<Prisma.TransactionClient, '$queryRaw'> = this.db,
  ) {
    // Aggregate in Postgres, then rank before filtering to the current user.
    // Filtering first would incorrectly tell every participant they ranked #1.
    return client.$queryRaw<RankedParticipant[]>`
      WITH counts AS (
        SELECT p.id AS "participantId", p.user_id AS "userId", p.created_at,
          COALESCE(u.first_name, 'Member ' || p.user_id::text) AS name, u.username,
          (COUNT(r.id) FILTER (WHERE r.status = 'verified'))::int AS verified,
          (COUNT(r.id) FILTER (WHERE r.status IN ('pending_stay','pending_approval')))::int AS pending,
          (COUNT(r.id) FILTER (WHERE r.status = 'left'))::int AS "left",
          (COUNT(r.id) FILTER (WHERE r.status = 'rejected'))::int AS rejected,
          MAX(r.verified_at) FILTER (WHERE r.status = 'verified') AS "reachedAt"
        FROM participant p LEFT JOIN referral r ON r.participant_id=p.id
        LEFT JOIN tg_user u ON u.id=p.user_id
        WHERE p.event_id=${eventId}::uuid
        GROUP BY p.id,u.id
      ), ranked AS (
        SELECT *, (ROW_NUMBER() OVER (ORDER BY verified DESC, "reachedAt" ASC NULLS LAST, created_at ASC, "userId" ASC))::int AS rank
        FROM counts
      )
      SELECT "participantId","userId",name,username,verified,pending,"left",rejected,"reachedAt",rank
      FROM ranked WHERE (${userId}::bigint IS NULL OR "userId"=${userId}::bigint)
      ORDER BY rank LIMIT ${limit}`;
  }

  async winners(eventId: string) {
    return this.db.$queryRaw<
      { userId: bigint; rank: number; verifiedCount: number; name: string }[]
    >`
      SELECT w.user_id AS "userId",w.rank,w.verified_count AS "verifiedCount",
        COALESCE(u.first_name,'Member ' || w.user_id::text) AS name
      FROM winner w LEFT JOIN tg_user u ON u.id=w.user_id
      WHERE w.event_id=${eventId}::uuid ORDER BY w.rank`;
  }

  async summary(eventId: string) {
    const [counts, participants, winners, joinsByDay] = await Promise.all([
      this.db.referral.groupBy({
        by: ['status'],
        where: { eventId },
        _count: true,
      }),
      this.db.participant.count({ where: { eventId } }),
      this.winners(eventId),
      this.db.$queryRaw<
        { date: string; joins: number; verified: number }[]
      >`SELECT (joined_at AT TIME ZONE 'UTC')::date::text AS date, COUNT(*)::int AS joins, (COUNT(*) FILTER (WHERE status='verified'))::int AS verified FROM referral WHERE event_id=${eventId}::uuid AND joined_at IS NOT NULL GROUP BY date ORDER BY date`,
    ]);
    const count = (status: string) =>
      counts.find((r) => r.status === status)?._count ?? 0;
    return {
      participants,
      verified: count('verified'),
      pending: count('pending_stay') + count('pending_approval'),
      left: count('left'),
      rejected: count('rejected'),
      winners,
      joinsByDay,
    };
  }
}
