import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Clock3, ShieldCheck } from 'lucide-react';
import {
  eventInputSchema,
  type ChatView,
  type EventInput,
  type EventView,
} from '@refbot/shared';
import { api } from '../api';
import { ErrorNotice, Loading, PageTitle } from '../components';
import { toLocalInput } from '../platform';

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
export function EventForm() {
  // Load permissions and initial data before mounting the editor. Its React
  // key resets form state for a different event without overwriting typing.
  const { id, chatId } = useParams();
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api<ChatView[]>('/chats'),
  });
  const event = useQuery({
    queryKey: ['event', id],
    queryFn: () => api<EventView>(`/events/${id}`),
    enabled: !!id,
  });
  if (chats.isPending || (id && event.isPending))
    return <Loading label="Preparing your event…" />;
  if (chats.error || event.error)
    return <ErrorNotice error={chats.error ?? event.error} />;
  const chat =
    event.data?.chat ?? chats.data?.find((value) => value.id === chatId);
  if (!chat)
    return (
      <ErrorNotice
        error={
          new Error(
            'Community not found. Return to the overview and choose a community.',
          )
        }
      />
    );
  return <EventEditor key={id ?? chatId} initial={event.data} chat={chat} />;
}

function EventEditor({
  initial,
  chat,
}: {
  initial?: EventView;
  chat: ChatView;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [form, setForm] = useState(() => ({
    title: initial?.title ?? '',
    startsAt: toLocalInput(
      initial ? new Date(initial.startsAt) : new Date(Date.now() + 300000),
    ),
    endsAt: toLocalInput(
      initial ? new Date(initial.endsAt) : new Date(Date.now() + 7 * 86400000),
    ),
    minStayHours: String(initial?.minStayHours ?? 24),
    winnerCount: String(initial?.winnerCount ?? 3),
    prizeText: initial?.prizeText ?? '',
    useJoinRequests: initial?.useJoinRequests ?? true,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (input: EventInput) =>
      api<EventView>(
        initial ? `/events/${initial.id}` : `/chats/${chat.id}/events`,
        initial ? 'PATCH' : 'POST',
        input,
      ),
    onSuccess: async (saved) => {
      await client.invalidateQueries({ queryKey: ['events'] });
      await client.invalidateQueries({ queryKey: ['event', saved.id] });
      navigate(`/admin/events/${saved.id}`, { replace: true });
    },
  });
  const change = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));
  function submit(event: FormEvent) {
    event.preventDefault();
    const starts = new Date(form.startsAt);
    const ends = new Date(form.endsAt);
    if (
      !Number.isFinite(starts.getTime()) ||
      !Number.isFinite(ends.getTime())
    ) {
      setErrors({ startsAt: 'Choose valid start and end times.' });
      return;
    }
    // Convert local wall-clock values to UTC before crossing the API boundary.
    const parsed = eventInputSchema.safeParse({
      ...form,
      startsAt: starts.toISOString(),
      endsAt: ends.toISOString(),
      minStayHours: Number(form.minStayHours),
      winnerCount: Number(form.winnerCount),
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [
            String(issue.path[0]),
            issue.message,
          ]),
        ),
      );
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  }
  return (
    <>
      <Link
        className="back-link"
        to={initial ? `/admin/events/${initial.id}` : '/admin'}
      >
        <ArrowLeft size={15} />
        {initial ? 'Back to event' : 'All events'}
      </Link>
      <PageTitle
        eyebrow={chat.title}
        title={
          initial
            ? 'A few thoughtful details.'
            : 'An invitation to something good.'
        }
      />
      <div className="form-layout">
        <form className="card event-form" onSubmit={submit}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">LET’S MAKE IT YOURS</p>
              <h2>{initial ? 'Edit your event' : 'Create an invite event'}</h2>
            </div>
            <span className="form-step">01 / 01</span>
          </div>
          {save.error && <ErrorNotice error={save.error} />}
          <fieldset disabled={save.isPending}>
            <Field id="title" label="Event name" error={errors.title}>
              <input
                id="title"
                maxLength={80}
                placeholder="A name your community will remember"
                value={form.title}
                onChange={(e) => change('title', e.target.value)}
                required
              />
            </Field>
            <div className="form-grid">
              <Field id="startsAt" label="Starts" error={errors.startsAt}>
                <input
                  id="startsAt"
                  type="datetime-local"
                  value={form.startsAt}
                  onChange={(e) => change('startsAt', e.target.value)}
                  required
                />
              </Field>
              <Field id="endsAt" label="Ends" error={errors.endsAt}>
                <input
                  id="endsAt"
                  type="datetime-local"
                  value={form.endsAt}
                  onChange={(e) => change('endsAt', e.target.value)}
                  required
                />
              </Field>
            </div>
            <p className="timezone">
              <Clock3 size={13} />
              Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </p>
            <div className="form-divider" />
            <div className="form-grid">
              <Field
                id="minStayHours"
                label="Minimum stay (hours)"
                hint="An invite counts after a new member stays this long."
                error={errors.minStayHours}
              >
                <input
                  id="minStayHours"
                  type="number"
                  min="1"
                  max="720"
                  step="1"
                  value={form.minStayHours}
                  onChange={(e) => change('minStayHours', e.target.value)}
                  aria-describedby="minStayHours-hint"
                  required
                />
              </Field>
              <Field
                id="winnerCount"
                label="Number of winners"
                hint="The highest verified scores win. At least one invite is required."
                error={errors.winnerCount}
              >
                <input
                  id="winnerCount"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={form.winnerCount}
                  onChange={(e) => change('winnerCount', e.target.value)}
                  aria-describedby="winnerCount-hint"
                  required
                />
              </Field>
            </div>
            <Field
              id="prizeText"
              label="What are they growing toward?"
              hint="Optional. Describe the prizes or recognition. You arrange any rewards yourself."
              error={errors.prizeText}
            >
              <textarea
                id="prizeText"
                rows={3}
                maxLength={500}
                placeholder="A little appreciation goes a long way…"
                value={form.prizeText}
                onChange={(e) => change('prizeText', e.target.value)}
                aria-describedby="prizeText-hint"
              />
            </Field>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={form.useJoinRequests}
                onChange={(e) => change('useJoinRequests', e.target.checked)}
              />
              <span>
                <strong>Use join requests</strong>
                <small>
                  Friends request to join and are approved automatically.
                  Recommended for reliable attribution.
                </small>
              </span>
            </label>
          </fieldset>
          <div className="form-footer">
            <p>
              {initial
                ? 'Your changes apply before the event starts.'
                : 'Save a draft first. Your event goes live only after you publish it.'}
            </p>
            <button className="button" type="submit" disabled={save.isPending}>
              {save.isPending
                ? 'Saving…'
                : initial
                  ? 'Save changes'
                  : 'Save draft'}
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
        <aside>
          <section className="fair-note">
            <ShieldCheck size={28} />
            <h3>
              Simple rules.
              <br />A fair starting line.
            </h3>
            <p>
              Each member gets one personal link. Every new member can count
              once. A minimum stay helps you reward lasting connections.
            </p>
            <p>
              Set expectations clearly before publishing. Active event settings
              stay fixed so everyone plays by the same rules.
            </p>
          </section>
          <p className="form-side-note">
            Make sure the bot has invite permission. Channels also need
            permission to post the event announcement.
          </p>
        </aside>
      </div>
    </>
  );
}
