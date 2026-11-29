import { Inject, Injectable } from '@nestjs/common';
import { Bot } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import { apiThrottler } from '@grammyjs/transformer-throttler';
import { EnvService } from '../config/env';

@Injectable()
export class TelegramService {
  readonly bot: Bot;
  constructor(@Inject(EnvService) private readonly env: EnvService) {
    this.bot = new Bot(env.values.BOT_TOKEN);
    // One API client gives all features the same rate-limit and retry behavior.
    this.bot.api.config.use(apiThrottler());
    this.bot.api.config.use(
      autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 10 }),
    );
  }
  get api() {
    return this.bot.api;
  }
  get botId() {
    return Number(this.env.values.BOT_TOKEN.split(':')[0]);
  }
  appLink(shortId?: string) {
    const { BOT_USERNAME, TMA_SHORT_NAME } = this.env.values;
    return `https://t.me/${BOT_USERNAME}/${TMA_SHORT_NAME}?startapp=${shortId ? `e_${shortId}` : 'admin'}`;
  }
}
