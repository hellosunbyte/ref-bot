import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthModule, CurrentUser, TmaAuthGuard } from '../auth/auth.module';
import type { TelegramIdentity } from '../auth/init-data';
import { parseInput, telegramIdSchema, uuidSchema } from '../common/http';
import { PrismaService } from '../infra/prisma.service';
import { TelegramModule } from '../telegram/telegram.module';
import { ChatsService } from '../telegram/chats.service';
import { EventsService } from './events.service';
import { LeaderboardService } from './leaderboard.service';

@Injectable()
export class ChatAdminGuard implements CanActivate {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ChatsService) private readonly chats: ChatsService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<Request & { identity: TelegramIdentity }>();
    let chatId: bigint;
    if (request.params.chatId) {
      chatId = BigInt(parseInput(telegramIdSchema, request.params.chatId));
      if (!(await this.db.chat.count({ where: { id: chatId } })))
        throw new NotFoundException('Community not found.');
    } else {
      const event = await this.db.event.findUnique({
        where: { id: parseInput(uuidSchema, request.params.id) },
      });
      if (!event) throw new NotFoundException('Event not found.');
      chatId = event.chatId;
    }
    await this.chats.requireAdmin(chatId, request.identity.id);
    return true;
  }
}

@Controller()
@UseGuards(TmaAuthGuard, ChatAdminGuard)
class AdminEventsController {
  constructor(
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(LeaderboardService)
    private readonly leaderboard: LeaderboardService,
  ) {}
  @Get('chats/:chatId/events') list(@Param('chatId') id: string) {
    return this.events.list(BigInt(id));
  }
  @Post('chats/:chatId/events') create(
    @Param('chatId') id: string,
    @CurrentUser() user: TelegramIdentity,
    @Body() body: unknown,
  ) {
    return this.events.create(BigInt(id), user.id, body);
  }
  @Get('events/:id') get(@Param('id') id: string) {
    return this.events.get(id);
  }
  @Patch('events/:id') edit(@Param('id') id: string, @Body() body: unknown) {
    return this.events.edit(id, body);
  }
  @Post('events/:id/publish') publish(@Param('id') id: string) {
    return this.events.publish(id);
  }
  @Post('events/:id/end') end(@Param('id') id: string) {
    return this.events.close(id, false);
  }
  @Post('events/:id/cancel') cancel(@Param('id') id: string) {
    return this.events.close(id, true);
  }
  @Get('events/:id/leaderboard') ranked(
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.leaderboard.ranked(
      id,
      parseInput(z.coerce.number().int().min(1).max(100).default(50), limit),
    );
  }
  @Get('events/:id/summary') summary(@Param('id') id: string) {
    return this.leaderboard.summary(id);
  }
}

@Controller('e')
@UseGuards(TmaAuthGuard)
class ParticipantEventsController {
  constructor(@Inject(EventsService) private readonly events: EventsService) {}
  @Get(':shortId') get(@Param('shortId') code: string) {
    return this.events.publicEvent(code);
  }
  @Get(':shortId/me') me(
    @Param('shortId') code: string,
    @CurrentUser() user: TelegramIdentity,
  ) {
    return this.events.myStats(code, user.id);
  }
}

@Module({
  imports: [AuthModule, TelegramModule],
  controllers: [AdminEventsController, ParticipantEventsController],
  providers: [EventsService, LeaderboardService, ChatAdminGuard],
  exports: [EventsService, LeaderboardService],
})
export class EventsModule {}
