import { describe, expect, it } from 'vitest';
import { rejectionReason, eligibleAt } from './rules';
import { isMember } from '../telegram/membership';

const valid = {
  referrerId: 1n,
  referredId: 2n,
  at: new Date('2026-12-02'),
  startsAt: new Date('2026-12-01'),
  cutoffAt: new Date('2026-12-03'),
  eventStatus: 'active',
  isBot: false,
};
describe('referral eligibility', () => {
  it('accepts a new human member inside the event window', () =>
    expect(rejectionReason(valid)).toBeNull());
  it.each([
    [{ referredId: 1n }, 'self_referral'],
    [{ isBot: true }, 'bot_account'],
    [{ at: valid.cutoffAt }, 'after_end'],
    [{ at: new Date('2026-11-30') }, 'before_start'],
    [{ eventStatus: 'finalized' }, 'event_closed'],
    [{ firstSeenAt: valid.startsAt }, 'existing_member'],
  ])('rejects %o with %s', (change, reason) =>
    expect(rejectionReason({ ...valid, ...change })).toBe(reason),
  );
  it('accepts delayed pre-cutoff updates while awaiting finalization', () =>
    expect(rejectionReason({ ...valid, eventStatus: 'ended' })).toBeNull());
  it('bases the stay deadline on Telegram join time', () =>
    expect(eligibleAt(valid.at, 24)).toEqual(valid.cutoffAt));
});
describe('membership states', () => {
  it('recognizes restricted members and administrator promotions', () => {
    expect(isMember({ status: 'restricted', is_member: true })).toBe(true);
    expect(isMember({ status: 'restricted', is_member: false })).toBe(false);
    expect(isMember({ status: 'administrator' })).toBe(true);
    expect(isMember({ status: 'left' })).toBe(false);
  });
});
