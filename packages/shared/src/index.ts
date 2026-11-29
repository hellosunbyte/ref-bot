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
