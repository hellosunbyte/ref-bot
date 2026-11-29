import { Inject, Injectable } from '@nestjs/common';
import type { Update } from 'grammy/types';
import { ChatsService } from './chats.service';
import { PrismaService } from '../infra/prisma.service';
import { ReferralsService } from '../referrals/referrals.service';
import { ParticipantsService } from '../participants/participants.service';
import { TelegramService } from './telegram.service';
import { isAdmin, isMember } from './membership';

@Injectable()
export class TelegramRouter {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ChatsService) private readonly chats: ChatsService,
    @Inject(ReferralsService) private readonly referrals: ReferralsService,
    @Inject(ParticipantsService)
    private readonly participants: ParticipantsService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
  ) {}

  async handle(update: Update) {
    if (update.my_chat_member)
      await this.chats.register(
        update.my_chat_member.chat,
        update.my_chat_member.new_chat_member,
      );
    if (update.chat_join_request) {
      const request = update.chat_join_request;
      await this.chats.saveUser(request.from);
      await this.referrals.record(
        BigInt(request.chat.id),
        request.from,
        new Date(request.date * 1000),
        'request',
        request.invite_link?.invite_link,
      );
    }
    if (update.chat_member) {
      const change = update.chat_member;
      const chatId = BigInt(change.chat.id);
      if (!(await this.db.chat.count({ where: { id: chatId } }))) return;
      const at = new Date(change.date * 1000);
      const user = change.new_chat_member.user;
      const before = isMember(change.old_chat_member);
      const after = isMember(change.new_chat_member);
      await this.chats.saveUser(user);
      if (!before && after)
        await this.referrals.record(
          chatId,
          user,
          at,
          'join',
          change.invite_link?.invite_link,
        );
      if (before && !after) await this.referrals.leave(chatId, user.id, at);
      // Observe after attribution; otherwise this new arrival would already
      // appear to be an existing member during its own referral check.
      await this.chats.observe(chatId, user, at);
      if (isAdmin(change.new_chat_member) && !user.is_bot) {
        await this.db.chatAdmin.upsert({
          where: { chatId_userId: { chatId, userId: BigInt(user.id) } },
          create: { chatId, userId: BigInt(user.id) },
          update: { refreshedAt: at },
        });
      } else
        await this.db.chatAdmin.deleteMany({
          where: { chatId, userId: BigInt(user.id) },
        });
    }
    if (update.message) {
      const message = update.message;
      if (message.migrate_to_chat_id)
        await this.chats.migrate(
          BigInt(message.chat.id),
          BigInt(message.migrate_to_chat_id),
        );
      if (
        message.chat.type !== 'private' &&
        message.from &&
        (await this.db.chat.count({ where: { id: BigInt(message.chat.id) } }))
      )
        await this.chats.observe(
          BigInt(message.chat.id),
          message.from,
          new Date(message.date * 1000),
        );
      if (
        message.chat.type === 'private' &&
        message.from &&
        /^\/(start|mylink)(?:@\w+)?(?:\s|$)/.test(message.text ?? '')
      ) {
        await this.chats.saveUser(message.from);
        let text =
          'Welcome to ref-bot. Run fair invite events for your community. Open the Mini App to set up an event or use your community’s announcement to get your link.';
        if (message.text?.startsWith('/mylink')) {
          const code = message.text.split(/\s+/)[1];
          if (code && /^[A-Za-z0-9_-]{1,32}$/.test(code)) {
            try {
              text = `Your personal invite link:\n${(await this.participants.getLink(code, message.from.id)).inviteLink}`;
            } catch {
              text =
                'Your link is not available. Check that the event is active and you are a member of its community.';
            }
          } else
            text =
              'Use /mylink followed by the event code in the announcement. Example: /mylink AbC123';
        }
        await this.db.outbox.createMany({
          data: [
            {
              key: `command-${update.update_id}`,
              kind: 'message',
              payload: {
                chatId: String(message.chat.id),
                text,
                appUrl: this.telegram.appLink(),
              },
            },
          ],
          skipDuplicates: true,
        });
      }
    }
  }
}
