type ReferralRuleInput = {
  referrerId: bigint;
  referredId: bigint;
  at: Date;
  startsAt: Date;
  cutoffAt: Date;
  firstSeenAt?: Date | null;
  eventStatus: string;
  isBot: boolean;
};

// Pure rules require no database or Telegram connection. Rejected credit never
// changes whether a human is allowed to join the community.
export function rejectionReason(input: ReferralRuleInput): string | null {
  if (input.isBot) return 'bot_account';
  if (input.referrerId === input.referredId) return 'self_referral';
  if (['draft', 'cancelled', 'finalized'].includes(input.eventStatus))
    return 'event_closed';
  if (input.at < input.startsAt) return 'before_start';
  if (input.at >= input.cutoffAt) return 'after_end';
  if (input.firstSeenAt && input.firstSeenAt < input.at)
    return 'existing_member';
  return null;
}
export function eligibleAt(joinedAt: Date, minStayHours: number): Date {
  return new Date(joinedAt.getTime() + minStayHours * 3600000);
}
