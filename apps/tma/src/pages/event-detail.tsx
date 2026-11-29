import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpRight,
  Clock3,
  Pencil,
  Send,
  ShieldCheck,
  Trophy,
  Users,
} from 'lucide-react';
import type { EventSummary, EventView, LeaderboardRow } from '@refbot/shared';
import { api } from '../api';
import {
  ConfirmDialog,
  Empty,
  ErrorNotice,
  GrowthChart,
  Loading,
  PageTitle,
  Stat,
  Status,
  Winners,
} from '../components';
import { formatDate } from '../platform';

export function EventDetail() {
  // Reads poll for live data; mutations invalidate the affected cached reads
  // immediately after success, instead of waiting for the next polling cycle.
  const { id } = useParams();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<'end' | 'cancel' | null>(null);
  const event = useQuery({
    queryKey: ['event', id],
    queryFn: () => api<EventView>(`/events/${id}`),
    refetchInterval: 5000,
  });
  const summary = useQuery({
    queryKey: ['summary', id],
    queryFn: () => api<EventSummary>(`/events/${id}/summary`),
    refetchInterval: 5000,
  });
  const ranked = useQuery({
    queryKey: ['leaderboard', id],
    queryFn: () => api<LeaderboardRow[]>(`/events/${id}/leaderboard`),
    refetchInterval: 5000,
  });
  const action = useMutation({
    mutationFn: (name: 'publish' | 'end' | 'cancel') =>
      api(`/events/${id}/${name}`, 'POST'),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['event', id] }),
        client.invalidateQueries({ queryKey: ['summary', id] }),
        client.invalidateQueries({ queryKey: ['events'] }),
      ]);
    },
    onSettled: () => setConfirm(null),
  });
  if (event.isPending || summary.isPending || ranked.isPending)
    return <Loading label="Opening your event…" />;
  const error = event.error ?? summary.error ?? ranked.error;
  if (error)
    return (
      <ErrorNotice
        error={error}
        retry={() => {
          void event.refetch();
          void summary.refetch();
          void ranked.refetch();
        }}
      />
    );
  const e = event.data!;
  const stats = summary.data!;
  return (
    <>
      <Link className="back-link" to="/admin">
        <ArrowLeft size={15} />
        All events
      </Link>
      <PageTitle eyebrow={e.chat.title} title={e.title}>
        <Status value={e.status} />
      </PageTitle>
      {e.chat.botStatus !== 'active' && (
        <div className="notice">
          Restore the bot’s administrator permissions. New links and
          verification are paused while access is unavailable.
        </div>
      )}
      {action.error && <ErrorNotice error={action.error} />}
      {e.status === 'ended' && (
        <div className="notice">
          <Clock3 size={18} />
          <span>
            Invites are closed. Final results wait for all minimum-stay checks
            and a short delivery grace period.
          </span>
        </div>
      )}
      {e.status === 'cancelled' && (
        <div className="notice">
          This event was cancelled. No winners will be selected.
        </div>
      )}
      <div className="stats-grid">
        <Stat
          label="Verified invites"
          value={stats.verified}
          detail="Minimum stay completed"
          accent
        />
        <Stat
          label="Awaiting verification"
          value={stats.pending}
          detail="Good connections take a little time"
        />
        <Stat
          label="Participants"
          value={stats.participants}
          detail="People sharing their own link"
        />
        <Stat
          label="Left before qualifying"
          value={stats.left}
          detail="Not included in verified scores"
        />
      </div>
      <div className="dashboard-grid">
        <div className="dashboard-main">
          {e.status === 'finalized' && (
            <section className="card">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">A WELL-EARNED MOMENT</p>
                  <h2>The community’s connectors</h2>
                </div>
                <Trophy size={24} />
              </div>
              <Winners winners={stats.winners} />
            </section>
          )}
          <section className="card leaderboard-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">PEOPLE MAKING IT HAPPEN</p>
                <h2>Leaderboard</h2>
              </div>
              <span className="live-caption">
                <i />
                Updates every 5s
              </span>
            </div>
            {ranked.data?.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Participant</th>
                      <th scope="col">Verified</th>
                      <th scope="col">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.data.map((row) => (
                      <tr key={row.participantId}>
                        <td>
                          <span
                            className={`rank ${row.rank <= e.winnerCount && row.verified > 0 ? 'prize-rank' : ''}`}
                          >
                            {String(row.rank).padStart(2, '0')}
                          </span>
                        </td>
                        <td>
                          <div className="person">
                            <span className="avatar small">
                              {row.name.slice(0, 1)}
                            </span>
                            <div>
                              <strong>{row.name}</strong>
                              <small>
                                {row.username
                                  ? `@${row.username}`
                                  : 'Community member'}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td className="verified-count">{row.verified}</td>
                        <td className="pending-count">{row.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="Meet your next community connectors">
                <p>
                  The leaderboard appears when members get their personal invite
                  links.
                </p>
              </Empty>
            )}
            <p className="caption">
              Showing up to 50 participants. Equal scores use the earlier time
              earned.
            </p>
          </section>
          <GrowthChart days={stats.joinsByDay} />
        </div>
        <aside className="dashboard-side">
          <section className="card event-settings">
            <p className="eyebrow">THE PLAN</p>
            <h2>Event at a glance</h2>
            <dl>
              <div>
                <dt>
                  <Clock3 size={16} />
                  Starts
                </dt>
                <dd>{formatDate(e.startsAt)}</dd>
              </div>
              <div>
                <dt>
                  <Clock3 size={16} />
                  Invites close
                </dt>
                <dd>{formatDate(e.cutoffAt)}</dd>
              </div>
              <div>
                <dt>
                  <ShieldCheck size={16} />
                  Minimum stay
                </dt>
                <dd>{e.minStayHours} hours</dd>
              </div>
              <div>
                <dt>
                  <Trophy size={16} />
                  Winners
                </dt>
                <dd>Top {e.winnerCount}</dd>
              </div>
              <div>
                <dt>
                  <Users size={16} />
                  Join mode
                </dt>
                <dd>
                  {e.useJoinRequests
                    ? 'Auto-approved requests'
                    : 'Direct joins'}
                </dd>
              </div>
            </dl>
            {e.prizeText && (
              <div className="prize-note">
                <Trophy size={18} />
                <p>{e.prizeText}</p>
              </div>
            )}
            <div className="event-actions">
              {['draft', 'scheduled'].includes(e.status) && (
                <Link
                  className="button secondary"
                  to={`/admin/events/${id}/edit`}
                >
                  <Pencil size={15} />
                  Edit event
                </Link>
              )}
              {e.status === 'draft' && (
                <button
                  className="button"
                  disabled={action.isPending}
                  onClick={() => action.mutate('publish')}
                >
                  <Send size={15} />
                  {action.isPending ? 'Publishing…' : 'Publish event'}
                </button>
              )}
              {e.status === 'active' && (
                <button
                  className="button secondary"
                  disabled={action.isPending}
                  onClick={() => setConfirm('end')}
                >
                  End invites early
                </button>
              )}
              {['draft', 'scheduled', 'active'].includes(e.status) && (
                <button
                  className="text-button danger-text"
                  disabled={action.isPending}
                  onClick={() => setConfirm('cancel')}
                >
                  Cancel event
                </button>
              )}
              {e.status !== 'draft' && (
                <Link className="text-button" to={`/e/${e.shortId}`}>
                  Open participant view <ArrowUpRight size={15} />
                </Link>
              )}
            </div>
          </section>
          <section className="fair-note">
            <ShieldCheck size={23} />
            <h3>A fair chance to grow.</h3>
            <p>
              First attribution wins. Known existing members, self-invites, and
              rejoins don’t earn credit. Earned credit stays earned.
            </p>
          </section>
        </aside>
      </div>
      {confirm && (
        <ConfirmDialog
          title={
            confirm === 'end' ? 'Close invites early?' : 'Cancel this event?'
          }
          pending={action.isPending}
          close={() => setConfirm(null)}
          confirm={() => action.mutate(confirm)}
        >
          {confirm === 'end'
            ? 'Personal links will be revoked. Existing referrals can still complete their minimum stay before winners are selected.'
            : 'Personal links will be revoked and no winners will be selected. This cannot be undone.'}
        </ConfirmDialog>
      )}
    </>
  );
}
