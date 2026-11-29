import { useEffect, useRef, type ReactNode } from 'react';
import { AlertCircle, ArrowUpRight, Check, Users } from 'lucide-react';
import type { EventStatus, EventSummary, WinnerView } from '@refbot/shared';

export const statusLabels: Record<EventStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  active: 'Live now',
  ended: 'Final checks',
  finalized: 'Completed',
  cancelled: 'Cancelled',
};
export function Status({ value }: { value: EventStatus }) {
  return (
    <span className={`status status-${value}`}>
      <i />
      {statusLabels[value]}
    </span>
  );
}
export function ErrorNotice({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="notice error" role="alert">
      <AlertCircle size={18} />
      <span>
        {error instanceof Error
          ? error.message
          : 'Something went wrong. Please try again.'}
      </span>
      {retry && (
        <button className="text-button" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}
export function Loading({
  label = 'Loading your community…',
}: {
  label?: string;
}) {
  return (
    <div className="loading" role="status">
      <span className="loading-dot" />
      {label}
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Users size={28} />
      </span>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  );
}
export function PageTitle({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
export function Stat({
  label,
  value,
  detail,
  accent = false,
}: {
  label: string;
  value: number | string;
  detail: string;
  accent?: boolean;
}) {
  return (
    <div className={`stat ${accent ? 'accent' : ''}`}>
      <span>{label}</span>
      <strong>
        {typeof value === 'number' ? value.toLocaleString() : value}
      </strong>
      <small>
        {accent && <Check size={13} />}
        {detail}
      </small>
    </div>
  );
}
export function Winners({ winners }: { winners: WinnerView[] }) {
  return winners.length ? (
    <ol className="winner-list">
      {winners.map((winner) => (
        <li key={winner.userId}>
          <span className="winner-medal">{winner.rank}</span>
          <div>
            <strong>{winner.name}</strong>
            <small>{winner.verifiedCount} verified invites</small>
          </div>
          <Check size={18} />
        </li>
      ))}
    </ol>
  ) : (
    <p className="muted">
      No qualifying referrals this time. Your next event is a fresh start.
    </p>
  );
}
export function GrowthChart({ days }: { days: EventSummary['joinsByDay'] }) {
  const max = Math.max(1, ...days.map((day) => day.joins));
  return (
    <section className="card chart-card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">THE BIGGER PICTURE</p>
          <h2>New connections</h2>
        </div>
        <span className="chart-key">
          <i /> Joins
        </span>
      </div>
      {days.length ? (
        <div
          className="bar-chart"
          role="img"
          aria-label={days
            .map((day) => `${day.date}: ${day.joins} joins`)
            .join('; ')}
        >
          {days.slice(-14).map((day) => (
            <div className="bar-column" key={day.date}>
              <span>{day.joins}</span>
              <div className="bar-track">
                <i
                  style={{ height: `${Math.max(3, (day.joins / max) * 100)}%` }}
                />
              </div>
              <small>
                {new Date(`${day.date}T12:00:00Z`).toLocaleDateString(
                  undefined,
                  { month: 'short', day: 'numeric' },
                )}
              </small>
            </div>
          ))}
        </div>
      ) : (
        <div className="chart-empty">
          <ArrowUpRight size={30} />
          <p>Your growth story starts with the first invite.</p>
        </div>
      )}
      <p className="caption">Daily referred joins · UTC dates</p>
    </section>
  );
}
export function ConfirmDialog({
  title,
  children,
  confirm,
  close,
  pending,
}: {
  title: string;
  children: ReactNode;
  confirm: () => void;
  close: () => void;
  pending: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // Native dialog contains keyboard focus and makes the background inert.
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
      aria-labelledby="confirm-title"
    >
      <h2 id="confirm-title">{title}</h2>
      <p>{children}</p>
      <div className="actions">
        <button className="button secondary" onClick={close} disabled={pending}>
          Keep event
        </button>
        <button className="button danger" onClick={confirm} disabled={pending}>
          {pending ? 'Working…' : 'Confirm'}
        </button>
      </div>
    </dialog>
  );
}
