import { describe, expect, it } from 'vitest';
import { eventInputSchema } from './index';

const valid = {
  title: 'November invites',
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2026-12-03T00:00:00.000Z',
  minStayHours: 24,
  winnerCount: 3,
};

describe('event form contract', () => {
  it('fills safe defaults and removes unknown request fields', () => {
    expect(
      eventInputSchema.parse({ ...valid, createdById: 'someone-else' }),
    ).toEqual({ ...valid, prizeText: '', useJoinRequests: true });
  });

  it.each([
    { endsAt: valid.startsAt },
    { title: ' ' },
    { minStayHours: 0 },
    { winnerCount: 1.5 },
  ])('rejects invalid event settings: %o', (change) => {
    expect(eventInputSchema.safeParse({ ...valid, ...change }).success).toBe(
      false,
    );
  });
});
