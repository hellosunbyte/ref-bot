import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  Copy,
  Link2,
  Send,
  ShieldCheck,
  Sprout,
  Trophy,
} from 'lucide-react';
import type { MyStats, PublicEvent } from '@refbot/shared';
import { api } from '../api';
import { ErrorNotice, Loading, Stat, Status, Winners } from '../components';
import { formatDate, shareUrl, telegram, timeLeft } from '../platform';

export function Participant() {
  // Link creation is a user action, not a render effect. React can rerender
  // freely without issuing new invite links or opening Telegram's share UI.
  const { shortId } = useParams();
  const client = useQueryClient();
  const [message, setMessage] = useState('');
  const event = useQuery({
    queryKey: ['public-event', shortId],
    queryFn: () => api<PublicEvent>(`/e/${shortId}`),
    refetchInterval: 5000,
  });
  const mine = useQuery({
    queryKey: ['my-stats', shortId],
    queryFn: () => api<MyStats>(`/e/${shortId}/me`),
    refetchInterval: 5000,
  });
  const link = useMutation({
    mutationFn: () => api<{ inviteLink: string }>(`/e/${shortId}/link`, 'POST'),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ['my-stats', shortId] }),
  });
  const share = useMutation({
    mutationFn: async () => {
      const url = link.data?.inviteLink ?? mine.data?.inviteLink;
      if (!url || !event.data) return;
      const bridge = telegram();
      if (bridge?.shareMessage) {
        try {
          const prepared = await api<{ id: string }>(
            `/e/${shortId}/share`,
            'POST',
          );
          bridge.shareMessage(prepared.id, (success) =>
            setMessage(
              success
                ? 'Your invite is on its way.'
                : 'Sharing closed. Your link is ready whenever you are.',
            ),
          );
          return;
        } catch {
          /* Older clients can still share the regular invite link. */
        }
      }
      bridge?.openTelegramLink(shareUrl(url, event.data.title));
    },
  });
  if (event.isPending || mine.isPending)
    return <Loading label="Finding your invitation…" />;
  if (event.error || mine.error)
    return (
      <ErrorNotice
        error={event.error ?? mine.error}
        retry={() => {
          void event.refetch();
          void mine.refetch();
        }}
      />
    );
  const e = event.data!;
  const stats = mine.data!;
  const inviteLink = link.data?.inviteLink ?? stats.inviteLink;
  const active = e.status === 'active' && e.chat.botStatus === 'active';
  async function copy() {
    try {
      await navigator.clipboard.writeText(inviteLink!);
      setMessage('Link copied. A new connection is one share away.');
    } catch {
      setMessage(
        'Copy is unavailable. Select and copy your link from the field below.',
      );
    }
  }
  return (
    <div className="participant-page">
      <div className="participant-meta">
        <span>
          <Sprout size={17} />
          {e.chat.title}
        </span>
        <Status value={e.status} />
      </div>
      <section className="participant-hero">
        <div className="participant-hero-copy">
          <p className="eyebrow">YOUR PEOPLE KNOW GOOD PEOPLE.</p>
          <h1>
            Grow your circle.
            <br />
            <em>Bring someone good.</em>
          </h1>
          <p>{e.title}</p>
          <span className="participant-deadline">
            {e.status === 'active'
              ? timeLeft(e.cutoffAt)
              : e.status === 'scheduled'
                ? `Starts ${formatDate(e.startsAt)}`
                : e.status === 'ended'
                  ? 'Invites closed · final checks in progress'
                  : e.status === 'finalized'
                    ? 'The final results are here'
                    : 'This event has been cancelled'}
          </span>
        </div>
        <div className="participant-symbol" aria-hidden="true">
          <Sprout size={90} />
        </div>
      </section>
      {e.chat.botStatus !== 'active' && (
        <div className="notice">
          This event is temporarily unavailable. Your community admin needs to
          restore the bot’s permissions.
        </div>
      )}
      <div className="participant-stats">
        <Stat
          label="Your position"
          value={stats.rank ? `#${stats.rank}` : '—'}
          detail={
            stats.rank
              ? 'Among your community connectors'
              : 'Get your link to join the event'
          }
        />
        <Stat
          label="Verified invites"
          value={stats.verified}
          detail="Good connections that stayed"
          accent
        />
        <Stat
          label="On their way"
          value={stats.pending}
          detail="Waiting to complete the minimum stay"
        />
      </div>
      {e.status === 'finalized' ? (
        <section className="card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">CONNECTIONS WORTH CELEBRATING</p>
              <h2>The final winners</h2>
            </div>
            <Trophy size={24} />
          </div>
          <Winners winners={e.winners} />
        </section>
      ) : (
        <section className="card invite-card">
          <div className="invite-icon">
            <Link2 size={25} />
          </div>
          <div className="invite-content">
            <p className="eyebrow">ONE LINK. YOUR CONNECTIONS.</p>
            <h2>
              {inviteLink
                ? 'Your invitation to share.'
                : 'Make the first connection.'}
            </h2>
            <p>
              {active
                ? 'Every friend who joins through your link and stays counts toward your score.'
                : e.status === 'scheduled'
                  ? 'Your personal link will be available when the event starts.'
                  : e.status === 'cancelled'
                    ? 'This event was cancelled. No winners will be selected.'
                    : 'New invites are closed. Your existing referrals can still complete their stay checks.'}
            </p>
            {inviteLink && (
              <>
                <label className="sr-only" htmlFor="invite-link">
                  Your invite link
                </label>
                <input
                  id="invite-link"
                  readOnly
                  value={inviteLink}
                  onFocus={(event) => event.target.select()}
                />
              </>
            )}
            <div className="actions">
              {!inviteLink && active && (
                <button
                  className="button"
                  onClick={() => link.mutate()}
                  disabled={link.isPending}
                >
                  {link.isPending
                    ? 'Creating your link…'
                    : 'Get my invite link'}
                  <ArrowUpRight size={17} />
                </button>
              )}
              {inviteLink && active && (
                <>
                  <button
                    className="button"
                    onClick={() => share.mutate()}
                    disabled={share.isPending}
                  >
                    <Send size={16} />
                    {share.isPending ? 'Preparing…' : 'Share invite'}
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => void copy()}
                  >
                    <Copy size={16} />
                    Copy link
                  </button>
                </>
              )}
            </div>
            {link.error && <ErrorNotice error={link.error} />}
            {share.error && <ErrorNotice error={share.error} />}
            <p className="copy-message" role="status">
              {message}
            </p>
          </div>
        </section>
      )}
      <div className="participant-bottom">
        <section className="card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">SOMETHING TO GROW TOWARD</p>
              <h2>
                {e.prizeText
                  ? 'A little well-earned recognition.'
                  : `Top ${e.winnerCount} community connectors`}
              </h2>
            </div>
            <Trophy size={25} />
          </div>
          {e.prizeText && <p className="prize-description">{e.prizeText}</p>}
          {active && (
            <p className="prize-progress">
              {stats.nextPrizeDistance === 0 ? (
                <>
                  <Check size={17} />
                  You’re currently in a prize position.
                </>
              ) : (
                <>
                  <ArrowUpRight size={17} />
                  {stats.nextPrizeDistance ?? 1} more verified{' '}
                  {(stats.nextPrizeDistance ?? 1) === 1
                    ? 'invite puts'
                    : 'invites put'}{' '}
                  you ahead of the current prize cutoff.
                </>
              )}
            </p>
          )}
          <p className="caption">
            Top {e.winnerCount} verified scores win. Ties use the earlier time
            earned. Rewards are arranged by your community admin.
          </p>
        </section>
        <section className="participant-rules">
          <ShieldCheck size={23} />
          <h3>A fair chance for everyone.</h3>
          <p>
            Friends need to stay at least{' '}
            <strong>{e.minStayHours} hours</strong>. Known existing members,
            self-invites, and rejoins don’t count. Verified credit stays earned.
          </p>
          <Link to="/guide">
            The simple rules <ArrowUpRight size={14} />
          </Link>
        </section>
      </div>
      <p className="participant-footnote">
        {stats.left > 0
          ? `${stats.left} invited ${stats.left === 1 ? 'member left' : 'members left'} before qualifying. `
          : ''}
        {stats.rejected > 0
          ? `${stats.rejected} referrals did not meet the event rules. `
          : ''}
        <Link to="/admin">Manage a community</Link>
      </p>
    </div>
  );
}
