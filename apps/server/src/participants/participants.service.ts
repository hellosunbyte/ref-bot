import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../infra/prisma.service';
import { Clock } from '../infra/clock';
import { TelegramService } from '../telegram/telegram.service';
import { isMember } from '../telegram/membership';

@Injectable()
export class ParticipantsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async getLink(shortId: string, userId: number) {
    const event = await this.db.event.findUnique({ where: { shortId } });
    if (!event) throw new NotFoundException('Event not found.');
    const member = await this.telegram.api.getChatMember(
      String(event.chatId),
      userId,
    );
    if (!isMember(member))
      throw new ForbiddenException(
        'Join this community before getting your referral link.',
      );
    let createdLink: string | undefined;
    try {
      return await this.db.$transaction(
        async (tx) => {
          // Lifecycle transitions take the same lock. Ending cannot race with
          // creating a link, and repeated taps cannot create duplicate links.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${event.id}, 0))`;
          const current = await tx.event.findUniqueOrThrow({
            where: { id: event.id },
            include: { chat: true },
          });
          const now = this.clock.now();
          if (
            current.status !== 'active' ||
            current.startsAt > now ||
            current.cutoffAt <= now
          )
            throw new ConflictException(
              'This event is not accepting referrals.',
            );
          if (current.chat.botStatus !== 'active')
            throw new ConflictException(
              'The bot needs its administrator permissions restored.',
            );
          const existing = await tx.participant.findUnique({
            where: {
              eventId_userId: { eventId: event.id, userId: BigInt(userId) },
            },
          });
          if (existing) return existing;
          const link = await this.telegram.api.createChatInviteLink(
            String(event.chatId),
            {
              name: `e${event.shortId}:u${userId}`.slice(0, 32),
              expire_date: Math.floor(current.cutoffAt.getTime() / 1000),
              creates_join_request: current.useJoinRequests,
            },
          );
          createdLink = link.invite_link;
          return tx.participant.create({
            data: {
              eventId: event.id,
              userId: BigInt(userId),
              inviteLink: createdLink,
            },
          });
        },
        { timeout: 60000 },
      );
    } catch (error) {
      // SQL may fail after Telegram created a link. Clean up that untracked
      // link when possible; automatic expiry provides a further safety net.
      if (createdLink)
        await this.telegram.api
          .revokeChatInviteLink(String(event.chatId), createdLink)
          .catch(() => undefined);
      throw error;
    }
  }

  async prepareShare(shortId: string, userId: number) {
    const participant = await this.getLink(shortId, userId);
    const event = await this.db.event.findUniqueOrThrow({
      where: { shortId },
      include: { chat: true },
    });
    // Prepared messages are bound to the authenticated Telegram user. The
    // Mini App receives only an opaque share ID, never the bot token.
    return this.telegram.api.savePreparedInlineMessage(
      userId,
      {
        type: 'article',
        id: `invite-${participant.id}`,
        title: event.title,
        description: `Join ${event.chat.title}`,
        input_message_content: {
          message_text: `${event.title}\n\nJoin me in ${event.chat.title}:\n${participant.inviteLink}`,
        },
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Join the community', url: participant.inviteLink }],
          ],
        },
      },
      {
        allow_user_chats: true,
        allow_group_chats: true,
        allow_channel_chats: true,
      },
    );
  }
}
