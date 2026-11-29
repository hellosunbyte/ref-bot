import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Plus,
  Sprout,
  Users,
} from 'lucide-react';
import type { ChatView, EventView } from '@refbot/shared';
import { api } from '../api';
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Stat,
  Status,
} from '../components';
import { formatDate } from '../platform';

export function Overview() {
  // The selected community is UI state. Query keys isolate each community's
  // cached events, so switching communities cannot mix their dashboard data.
  const [selected, setSelected] = useState('');
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api<ChatView[]>('/chats'),
  });
  const chat =
    chats.data?.find((value) => value.id === selected) ?? chats.data?.[0];
  const events = useQuery({
    queryKey: ['events', chat?.id],
    queryFn: () => api<EventView[]>(`/chats/${chat!.id}/events`),
    enabled: !!chat,
    refetchInterval: 5000,
  });
  if (chats.isPending) return <Loading />;
  if (chats.error)
    return (
      <ErrorNotice error={chats.error} retry={() => void chats.refetch()} />
    );
  return (
    <>
      <PageTitle
        eyebrow="YOUR PEOPLE. YOUR POSSIBILITIES."
        title="A little connection. A lot of growth."
      >
        {chat && (
          <Link className="button" to={`/admin/chats/${chat.id}/new`}>
            <Plus size={17} />
            Create event
          </Link>
        )}
      </PageTitle>
      <section className="overview-hero">
        <div>
          <span className="hero-label">
            <span className="connection-dot" />A better way to grow together
          </span>
          <h2>
            Good communities
            <br />
            start with <em>good people.</em>
          </h2>
          <p>
            Give your members a reason to bring their favorite people.
            <br className="desktop-break" /> Keep every invite fair, and every
            result clear.
          </p>
          <Link to="/guide">
            See how invite events work <ArrowUpRight size={17} />
          </Link>
        </div>
        <div className="growth-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="art-node node-one">
            <Users size={23} />
          </div>
          <div className="art-node node-two">
            <Sprout size={23} />
          </div>
          <div className="art-center">
            <ArrowUpRight size={65} />
          </div>
          <span className="art-caption">A connection worth keeping.</span>
        </div>
      </section>
      {!chat ? (
        <section className="card">
          <Empty title="Your first community starts here">
            <p>
              Add your bot as an administrator to a group or channel with invite
              permission. Channels also need posting permission.
            </p>
            <p>Then reopen the Mini App to find your community here.</p>
            <Link className="button secondary" to="/guide">
              Setup guide <ArrowRight size={16} />
            </Link>
            <button
              className="text-button"
              onClick={() => void chats.refetch()}
            >
              Refresh communities
            </button>
          </Empty>
        </section>
      ) : (
        <>
          <div className="community-bar">
            <label htmlFor="community">YOUR COMMUNITY</label>
            <select
              id="community"
              value={chat.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {chats.data?.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.title}
                </option>
              ))}
            </select>
            <span className="muted">
              {chat.type === 'channel' ? 'Channel' : 'Group'}
            </span>
          </div>
          {chat.botStatus !== 'active' && (
            <div className="notice">
              The bot needs its administrator permissions restored before events
              can run. Invite permission is required; channels also need posting
              permission.
            </div>
          )}
          <div className="stats-grid overview-stats">
            <Stat
              label="Invite events"
              value={events.data?.length ?? '—'}
              detail="Ideas that bring people together"
            />
            <Stat
              label="Community connectors"
              value={
                events.data?.reduce((n, e) => n + e._count.participants, 0) ??
                '—'
              }
              detail="Participants across your events"
            />
            <Stat
              label="Tracked referrals"
              value={
                events.data?.reduce((n, e) => n + e._count.referrals, 0) ?? '—'
              }
              detail="Every referral has a clear origin"
              accent
            />
          </div>
          <div className="section-heading event-list-heading">
            <div>
              <p className="eyebrow">MAKE SOMETHING HAPPEN</p>
              <h2>Your invite events</h2>
            </div>
            <span className="muted">{chat.title}</span>
          </div>
          {events.isPending ? (
            <Loading label="Loading events…" />
          ) : events.error ? (
            <ErrorNotice
              error={events.error}
              retry={() => void events.refetch()}
            />
          ) : !events.data?.length ? (
            <section className="card">
              <Empty title="An open invitation to grow">
                <p>
                  Create your first event, choose your rules, and let your
                  community do what it does best: connect.
                </p>
                <Link className="button" to={`/admin/chats/${chat.id}/new`}>
                  <Plus size={16} />
                  Create your first event
                </Link>
              </Empty>
            </section>
          ) : (
            <div className="event-list">
              {events.data.map((event) => (
                <Link
                  className="event-row card"
                  key={event.id}
                  to={`/admin/events/${event.id}`}
                >
                  <span className="event-icon">
                    <CalendarDays size={24} />
                  </span>
                  <div className="event-row-title">
                    <h3>{event.title}</h3>
                    <p>
                      {formatDate(event.startsAt)} — {formatDate(event.endsAt)}
                    </p>
                  </div>
                  <Status value={event.status} />
                  <div className="event-row-count">
                    <strong>{event._count.participants}</strong>
                    <small>participants</small>
                  </div>
                  <ArrowUpRight size={20} />
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
