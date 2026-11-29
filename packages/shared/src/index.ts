import { z } from 'zod';

// The browser and server share these rules. The server still validates every
// request: a caller can bypass a form and send HTTP requests directly.
export const eventInputSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    minStayHours: z.number().int().min(1).max(720),
    winnerCount: z.number().int().min(1).max(100),
    prizeText: z.string().trim().max(500).default(''),
    useJoinRequests: z.boolean().default(true),
  })
  .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
    message: 'End time must be after start time.',
    path: ['endsAt'],
  });

export type EventInput = z.infer<typeof eventInputSchema>;
export const eventStatuses = [
  'draft',
  'scheduled',
  'active',
  'ended',
  'finalized',
  'cancelled',
] as const;
export type EventStatus = (typeof eventStatuses)[number];

export type ApiError = { error: { code: string; message: string } };

// Response types describe JSON: dates and Telegram IDs arrive as strings.
export interface ChatView {
  id: string;
  title: string;
  type: string;
  username: string | null;
  botStatus: string;
  canInvite: boolean;
  canPost: boolean;
}
export interface EventView extends EventInput {
  id: string;
  shortId: string;
  chatId: string;
  status: EventStatus;
  cutoffAt: string;
  createdAt: string;
  finalizedAt: string | null;
  chat: ChatView;
  _count: { participants: number; referrals: number };
}
export interface PublicEvent {
  shortId: string;
  title: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  cutoffAt: string;
  minStayHours: number;
  winnerCount: number;
  prizeText: string;
  chat: Pick<ChatView, 'title' | 'username' | 'type' | 'botStatus'>;
  winners: WinnerView[];
}
export interface LeaderboardRow {
  participantId: string;
  userId: string;
  name: string;
  username: string | null;
  rank: number;
  verified: number;
  pending: number;
  left: number;
  rejected: number;
  reachedAt: string | null;
}
export interface WinnerView {
  userId: string;
  name: string;
  rank: number;
  verifiedCount: number;
}
export interface MyStats {
  inviteLink: string | null;
  rank: number | null;
  verified: number;
  pending: number;
  left: number;
  rejected: number;
  nextPrizeDistance: number | null;
}
export interface EventSummary {
  participants: number;
  verified: number;
  pending: number;
  left: number;
  rejected: number;
  winners: WinnerView[];
  joinsByDay: { date: string; joins: number; verified: number }[];
}
