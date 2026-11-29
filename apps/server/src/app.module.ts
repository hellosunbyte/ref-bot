import {
  Controller,
  Get,
  Inject,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InfraModule, RedisService } from './infra/infra.module';
import { PrismaService } from './infra/prisma.service';
import { AuthModule } from './auth/auth.module';
import { TelegramModule } from './telegram/telegram.module';
import { EventsModule } from './events/events.module';
import { JobsModule } from './jobs/jobs.module';

@Controller('health')
class HealthController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}
  @Get()
  async health() {
    try {
      await Promise.all([
        this.db.$queryRaw`SELECT 1`,
        this.redis.client.ping(),
      ]);
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('Database or queue unavailable.');
    }
  }
}

@Module({
  imports: [InfraModule, AuthModule, TelegramModule, EventsModule, JobsModule],
  controllers: [HealthController],
})
export class AppModule {}
