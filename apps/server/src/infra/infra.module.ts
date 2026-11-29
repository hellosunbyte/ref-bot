import {
  Global,
  Inject,
  Injectable,
  Module,
  OnModuleDestroy,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { EnvService } from '../config/env';
import { PrismaService } from './prisma.service';
import { Clock } from './clock';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor(@Inject(EnvService) env: EnvService) {
    this.client = new Redis(env.values.REDIS_URL, { maxRetriesPerRequest: 2 });
    this.client.on('error', () => {
      /* Health checks report availability without logging connection secrets. */
    });
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}

// Infrastructure is global so feature modules share one connection pool each.
@Global()
@Module({
  providers: [EnvService, PrismaService, RedisService, Clock],
  exports: [EnvService, PrismaService, RedisService, Clock],
})
export class InfraModule {}
