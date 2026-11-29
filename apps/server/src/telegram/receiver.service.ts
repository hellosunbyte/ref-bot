import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Update } from 'grammy/types';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../infra/prisma.service';
import { EnvService } from '../config/env';
import { TelegramService } from './telegram.service';

export const allowedUpdates = [
  'message',
  'my_chat_member',
  'chat_member',
  'chat_join_request',
] as const;

@Injectable()
export class TelegramReceiver
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TelegramReceiver.name);
  private polling = false;
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(TelegramService) private readonly telegram: TelegramService,
  ) {}

  async capture(update: Update) {
    // A successful webhook response means Postgres has the update. A retried
    // delivery inserts zero rows; it cannot erase work or create a second join.
    await this.db.telegramUpdate.createMany({
      data: [
        {
          id: BigInt(update.update_id),
          payload: JSON.parse(JSON.stringify(update)) as Prisma.InputJsonValue,
        },
      ],
      skipDuplicates: true,
    });
  }
  async onApplicationBootstrap() {
    if (this.env.values.BOT_MODE === 'disabled') return;
    const { bot } = this.telegram;
    if (this.env.values.BOT_MODE === 'webhook') {
      await bot.api.setWebhook(this.env.values.WEBHOOK_URL!, {
        secret_token: this.env.values.WEBHOOK_SECRET,
        max_connections: 1,
        allowed_updates: [...allowedUpdates],
        drop_pending_updates: false,
      });
      return;
    }
    await bot.api.deleteWebhook({ drop_pending_updates: false });
    bot.use(async (ctx) => {
      await this.capture(ctx.update);
    });
    this.polling = true;
    // Keep grammY's default error behavior: failed storage must stop polling,
    // rather than silently advancing past an update that was never saved.
    void bot.start({ allowed_updates: [...allowedUpdates] }).catch(() => {
      this.logger.error('Telegram polling stopped; the server will restart.');
      process.kill(process.pid, 'SIGTERM');
    });
  }
  async onModuleDestroy() {
    if (this.polling && this.telegram.bot.isRunning())
      await this.telegram.bot.stop();
  }
}
