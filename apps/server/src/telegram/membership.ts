import type { ChatMember } from 'grammy/types';

// A restricted member can still belong to the chat. A promotion is not a join.
export function isMember(
  member: Pick<ChatMember, 'status'> & { is_member?: boolean },
): boolean {
  return (
    ['member', 'administrator', 'creator'].includes(member.status) ||
    (member.status === 'restricted' && member.is_member === true)
  );
}
export function isAdmin(member: Pick<ChatMember, 'status'>): boolean {
  return member.status === 'creator' || member.status === 'administrator';
}
