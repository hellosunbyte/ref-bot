import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../infra/prisma.service';
import { TelegramService } from './telegram.service';
import { isAdmin } from './membership';
import type { Chat, ChatMember, User } from 'grammy/types';

@Injectable()
export class ChatsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
  ) {}

  async requireAdmin(chatId: bigint, userId: number) {
    // The cached list is for discovery; management requests check the actual
    // chat again so a removed admin immediately loses access.
    const member = await this.telegram.api.getChatMember(
      String(chatId),
      userId,
    );
    if (!isAdmin(member))
      throw new ForbiddenException(
        'You must be an administrator of this chat.',
      );
  }

  async ensureReady(chatId: bigint) {
    const chat = await this.db.chat.findUniqueOrThrow({
      where: { id: chatId },
    });
    const member = await this.telegram.api.getChatMember(
      String(chatId),
      this.telegram.botId,
    );
    const admin = member.status === 'administrator';
    const canInvite = admin && member.can_invite_users;
    const canPost =
      chat.type !== 'channel' || (admin && member.can_post_messages === true);
    await this.db.chat.update({
      where: { id: chatId },
      data: {
        canInvite,
        canPost,
        botStatus: canInvite && canPost ? 'active' : 'no_rights',
      },
    });
    if (!canInvite || !canPost)
      throw new ConflictException(
        'Restore the bot’s invite and posting permissions first.',
      );
  }

  async register(chat: Chat, member: ChatMember) {
    if (chat.type === 'private') return;
    const admin = member.status === 'administrator';
    const canInvite = admin && member.can_invite_users;
    const canPost =
      chat.type !== 'channel' || (admin && member.can_post_messages === true);
    const data = {
      type: chat.type,
      title: chat.title,
      username: 'username' in chat ? chat.username : undefined,
      canInvite,
      canPost,
      botStatus: admin
        ? canInvite && canPost
          ? 'active'
          : 'no_rights'
        : 'removed',
    };
    await this.db.chat.upsert({
      where: { id: BigInt(chat.id) },
      create: { id: BigInt(chat.id), ...data },
      update: data,
    });
    if (admin) await this.refreshAdmins(BigInt(chat.id));
  }

  async refreshAdmins(chatId: bigint) {
    const admins = await this.telegram.api.getChatAdministrators(
      String(chatId),
    );
    await this.db.$transaction(async (tx) => {
      await tx.chatAdmin.deleteMany({ where: { chatId } });
      await tx.chatAdmin.createMany({
        data: admins
          .filter((m) => !m.user.is_bot)
          .map((m) => ({ chatId, userId: BigInt(m.user.id) })),
      });
    });
  }

  async observe(chatId: bigint, user: User, at: Date) {
    if (user.is_bot) return;
    await this.saveUser(user);
    // LEAST preserves the earliest observation when delayed updates arrive.
    await this.db
      .$executeRaw`INSERT INTO chat_member_seen(chat_id, user_id, first_seen_at) VALUES (${chatId}, ${BigInt(user.id)}, ${at}) ON CONFLICT(chat_id, user_id) DO UPDATE SET first_seen_at = LEAST(chat_member_seen.first_seen_at, EXCLUDED.first_seen_at)`;
  }
  async saveUser(user: User) {
    await this.db.tgUser.upsert({
      where: { id: BigInt(user.id) },
      create: {
        id: BigInt(user.id),
        firstName: user.first_name,
        username: user.username,
      },
      update: {
        firstName: user.first_name,
        username: user.username ?? null,
        lastSeenAt: new Date(),
      },
    });
  }

  async migrate(oldId: bigint, newId: bigint) {
    await this.db.$transaction(async (tx) => {
      const old = await tx.chat.findUnique({ where: { id: oldId } });
      if (!old) return;
      const destination = await tx.chat.findUnique({ where: { id: newId } });
      if (!destination) {
        // Foreign keys use ON UPDATE CASCADE, so their chat IDs move too.
        await tx.chat.update({
          where: { id: oldId },
          data: { id: newId, type: 'supergroup' },
        });
      } else {
        await tx.event.updateMany({
          where: { chatId: oldId },
          data: { chatId: newId },
        });
        await tx.$executeRaw`INSERT INTO chat_member_seen(chat_id,user_id,first_seen_at) SELECT ${newId},user_id,first_seen_at FROM chat_member_seen WHERE chat_id=${oldId} ON CONFLICT(chat_id,user_id) DO UPDATE SET first_seen_at=LEAST(chat_member_seen.first_seen_at,EXCLUDED.first_seen_at)`;
        await tx.$executeRaw`INSERT INTO chat_admin(chat_id,user_id,refreshed_at) SELECT ${newId},user_id,refreshed_at FROM chat_admin WHERE chat_id=${oldId} ON CONFLICT DO NOTHING`;
        await tx.chat.delete({ where: { id: oldId } });
      }
    });
  }
}
