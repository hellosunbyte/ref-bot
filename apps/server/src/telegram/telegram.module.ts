import {
  Controller,
  Get,
  Post,
  Param,
  Headers,
  Body,
  Inject,
  Module,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Update } from 'grammy/types';
import { AuthModule, CurrentUser, TmaAuthGuard } from '../auth/auth.module';
import type { TelegramIdentity } from '../auth/init-data';
import { PrismaService } from '../infra/prisma.service';
import { EnvService } from '../config/env';
import { parseInput } from '../common/http';
import { TelegramService } from './telegram.service';
import { TelegramReceiver } from './receiver.service';
import { TelegramRouter } from './router.service';
import { ChatsService } from './chats.service';
import { ParticipantsService } from '../participants/participants.service';
import { ReferralsService } from '../referrals/referrals.service';

@Controller('telegram')
class WebhookController {
  constructor(
    @Inject(TelegramReceiver) private readonly receiver: TelegramReceiver,
    @Inject(EnvService) private readonly env: EnvService,
  ) {}
  @Post('webhook')
  async webhook(
    @Headers('x-telegram-bot-api-secret-token') supplied: string | undefined,
    @Body() body: unknown,
  ) {
    const secret = this.env.values.WEBHOOK_SECRET;
    if (
      this.env.values.BOT_MODE !== 'webhook' ||
      !supplied ||
      !secret ||
      Buffer.byteLength(supplied) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))
    )
      throw new UnauthorizedException('Invalid webhook secret.');
    const update = parseInput(
      z
        .object({ update_id: z.number().int().nonnegative().safe() })
        .passthrough(),
      body,
    );
    await this.receiver.capture(update as Update);
    return { ok: true };
  }
}

@Controller()
@UseGuards(TmaAuthGuard)
class CommunityController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ParticipantsService)
    private readonly participants: ParticipantsService,
  ) {}
  @Get('chats')
  async chats(@CurrentUser() user: TelegramIdentity) {
    return this.db.chat.findMany({
      where: { admins: { some: { userId: BigInt(user.id) } } },
      orderBy: { title: 'asc' },
      include: { _count: { select: { events: true } } },
    });
  }
  @Post('e/:shortId/link')
  link(@Param('shortId') code: string, @CurrentUser() user: TelegramIdentity) {
    return this.participants.getLink(
      parseInput(z.string().regex(/^[A-Za-z0-9_-]{1,32}$/), code),
      user.id,
    );
  }
  @Post('e/:shortId/share')
  share(@Param('shortId') code: string, @CurrentUser() user: TelegramIdentity) {
    return this.participants.prepareShare(
      parseInput(z.string().regex(/^[A-Za-z0-9_-]{1,32}$/), code),
      user.id,
    );
  }
}

@Module({
  imports: [AuthModule],
  controllers: [WebhookController, CommunityController],
  providers: [
    TelegramService,
    TelegramReceiver,
    TelegramRouter,
    ChatsService,
    ParticipantsService,
    ReferralsService,
  ],
  exports: [
    TelegramService,
    TelegramRouter,
    ChatsService,
    ReferralsService,
    ParticipantsService,
  ],
})
export class TelegramModule {}
