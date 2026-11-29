import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Inject,
  Injectable,
  Module,
  UnauthorizedException,
  UseGuards,
  createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import { EnvService } from '../config/env';
import { PrismaService } from '../infra/prisma.service';
import { RedisService } from '../infra/infra.module';
import { validateInitData, type TelegramIdentity } from './init-data';

type AuthRequest = Request & { identity: TelegramIdentity };
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TelegramIdentity =>
    context.switchToHttp().getRequest<AuthRequest>().identity,
);

@Injectable()
export class TmaAuthGuard implements CanActivate {
  constructor(
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    let identity: TelegramIdentity;
    try {
      if (!header?.startsWith('tma ')) throw new Error('Missing identity.');
      identity = validateInitData(
        header.slice(4),
        this.env.values.BOT_TOKEN,
        this.env.values.AUTH_MAX_AGE_SECONDS,
      );
    } catch {
      throw new UnauthorizedException(
        'Open the Mini App again in Telegram to sign in.',
      );
    }
    // A per-user fixed window keeps a single client from flooding Telegram's
    // link API. The key expires inside the same Redis operation as increment.
    const count = await this.redis.client.eval(
      "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end; return n",
      1,
      `http:${identity.id}`,
    );
    if (Number(count) > 180) {
      const { HttpException } = await import('@nestjs/common');
      throw new HttpException('Too many requests. Try again in a minute.', 429);
    }
    request.identity = identity;
    await this.db.tgUser.upsert({
      where: { id: BigInt(identity.id) },
      create: {
        id: BigInt(identity.id),
        firstName: identity.first_name,
        username: identity.username,
      },
      update: {
        firstName: identity.first_name,
        username: identity.username ?? null,
        lastSeenAt: new Date(),
      },
    });
    return true;
  }
}

@Controller('me')
@UseGuards(TmaAuthGuard)
class MeController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  @Get()
  async me(@CurrentUser() user: TelegramIdentity) {
    return {
      id: String(user.id),
      firstName: user.first_name,
      username: user.username,
      hasChats:
        (await this.db.chatAdmin.count({
          where: { userId: BigInt(user.id) },
        })) > 0,
    };
  }
}

@Module({
  controllers: [MeController],
  providers: [TmaAuthGuard],
  exports: [TmaAuthGuard],
})
export class AuthModule {}
