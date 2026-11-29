import { useEffect } from 'react';
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  LayoutDashboard,
  Sprout,
} from 'lucide-react';
import { api } from './api';
import { ErrorNotice, Loading } from './components';
import { initialPath, telegram } from './platform';
import { Overview, EventDetail, EventForm } from './pages/admin';
import { Participant } from './pages/participant';

function Shell() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<{ firstName: string; username?: string }>('/me'),
  });
  const location = useLocation();
  const navigate = useNavigate();
  const participant = location.pathname.startsWith('/e/');
  useEffect(() => {
    const bridge = telegram();
    const back = () => navigate(-1);
    if (location.pathname === '/admin' || location.pathname.startsWith('/e/'))
      bridge?.BackButton?.hide();
    else bridge?.BackButton?.show();
    bridge?.BackButton?.onClick(back);
    return () => bridge?.BackButton?.offClick(back);
  }, [location.pathname, navigate]);
  return (
    <div className={`app-shell ${participant ? 'participant-shell' : ''}`}>
      <aside className="sidebar">
        <Link className="brand" to="/admin">
          <span>
            <Sprout size={24} />
          </span>
          ref-bot<span className="brand-period">.</span>
        </Link>
        <p className="sidebar-caption">GOOD PEOPLE. REAL GROWTH.</p>
        <nav aria-label="Main navigation">
          <NavLink to="/admin">
            <LayoutDashboard size={18} />
            Overview
            <ChevronRight size={15} />
          </NavLink>
          <NavLink to="/guide">
            <BookOpen size={18} />
            How it works
          </NavLink>
        </nav>
        <div className="sidebar-note">
          <span className="seed-mark">↗</span>
          <h3>
            Grow something
            <br />
            worth staying for.
          </h3>
          <p>Turn your community’s connections into lasting growth.</p>
        </div>
        <div className="sidebar-profile">
          <div className="avatar">{me.data?.firstName.slice(0, 1) ?? '?'}</div>
          <div>
            <strong>{me.data?.firstName ?? 'Your community'}</strong>
            <small>{me.data ? 'Connected with Telegram' : 'Connecting…'}</small>
          </div>
          <span className="connection-dot" />
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <Link className="mobile-brand" to="/admin">
            <Sprout size={22} />
            ref-bot.
          </Link>
          <span className="topbar-crumb">
            Your workspace <ChevronRight size={13} />
            <strong>
              {participant
                ? 'Invite event'
                : location.pathname.includes('/events/')
                  ? 'Event details'
                  : 'Community growth'}
            </strong>
          </span>
          <span className="topbar-tag">
            Made for communities <ArrowUpRight size={14} />
          </span>
        </header>
        <main className="main-content">
          {me.isPending ? (
            <Loading />
          ) : me.error ? (
            <ErrorNotice error={me.error} retry={() => void me.refetch()} />
          ) : (
            <Outlet />
          )}
        </main>
        <footer>
          Built for the people who bring people together.<span>ref-bot</span>
        </footer>
      </div>
    </div>
  );
}
function Guide() {
  return (
    <div className="guide">
      <p className="eyebrow">A LITTLE CLARITY</p>
      <h1>
        Good growth.
        <br />
        Clear rules.
      </h1>
      <p className="intro">
        An invite event gives your community a shared goal—and everyone a fair
        way to take part.
      </p>
      <div className="guide-steps">
        {[
          [
            '01',
            'Make room for new people',
            'Add the bot as an administrator with invite permission. Channels also need posting permission. Create an event, choose a minimum stay and prizes, then publish it.',
          ],
          [
            '02',
            'Give every connection a link',
            'Members open the event and get their own invite link. Friends who join through that link are attributed to them. The first attribution wins.',
          ],
          [
            '03',
            'Count the connections that last',
            'An invite becomes verified after the new member stays for the required time. Leaving and rejoining does not earn extra credit. Known existing members and self-invites do not count.',
          ],
          [
            '04',
            'Celebrate fairly',
            'The highest verified scores win. Equal scores go to whoever reached that score first. Results wait for final stay checks; verified credit survives a later departure.',
          ],
        ].map(([number, title, text]) => (
          <section key={number}>
            <span>{number}</span>
            <div>
              <h2>{title}</h2>
              <p>{text}</p>
            </div>
          </section>
        ))}
      </div>
      <p className="notice">
        The bot can only recognize members it has observed. It cannot
        reconstruct a community’s membership history from before it was added.
      </p>
      <Link className="button" to="/admin">
        Back to your community <ArrowUpRight size={16} />
      </Link>
    </div>
  );
}
export function App() {
  useEffect(() => {
    const bridge = telegram();
    bridge?.ready();
    bridge?.expand();
    const theme = () => {
      document.documentElement.dataset.theme = bridge?.colorScheme ?? 'light';
    };
    theme();
    bridge?.onEvent?.('themeChanged', theme);
    return () => bridge?.offEvent?.('themeChanged', theme);
  }, []);
  if (!telegram()?.initData)
    return (
      <div className="open-telegram">
        <span className="landing-symbol">
          <Sprout size={40} />
        </span>
        <p className="eyebrow">YOUR COMMUNITY, GROWING TOGETHER</p>
        <h1>
          Every connection
          <br />
          starts somewhere.
        </h1>
        <p>
          Open ref-bot in Telegram to create an invite event or get your
          personal link.
        </p>
        <a
          className="button"
          href={`https://t.me/${import.meta.env.VITE_BOT_USERNAME || ''}`}
        >
          Open in Telegram <ArrowUpRight size={17} />
        </a>
      </div>
    );
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route
          path="/"
          element={
            <Navigate
              replace
              to={initialPath(telegram()?.initDataUnsafe.start_param)}
            />
          }
        />
        <Route path="/admin" element={<Overview />} />
        <Route path="/admin/chats/:chatId/new" element={<EventForm />} />
        <Route path="/admin/events/:id" element={<EventDetail />} />
        <Route path="/admin/events/:id/edit" element={<EventForm />} />
        <Route path="/e/:shortId" element={<Participant />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Route>
    </Routes>
  );
}
