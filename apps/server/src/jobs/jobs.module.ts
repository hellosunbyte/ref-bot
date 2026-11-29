import {
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { EnvService } from '../config/env';
import { TelegramModule } from '../telegram/telegram.module';
import { EventsModule } from '../events/events.module';
import { WorkflowService } from './workflow.service';

@Injectable()
export class WorkerRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private queue?: Queue;
  private worker?: Worker;
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger(WorkerRunner.name);
  constructor(
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
  ) {}

  async onApplicationBootstrap() {
    const url = new URL(this.env.values.REDIS_URL);
    const connection = {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: Number(url.pathname.slice(1) || 0),
      ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    };
    this.queue = new Queue('refbot-workflow', { connection });
    this.worker = new Worker(
      'refbot-workflow',
      async () => {
        await this.workflow.run();
      },
      { connection, concurrency: 1, lockDuration: 120000 },
    );
    this.worker.on('error', () =>
      this.logger.error(
        'Queue unavailable; durable work will resume after recovery.',
      ),
    );
    await this.queue.waitUntilReady();
    const enqueue = () => {
      // A single stable job ID prevents overlapping sweeps. DB timestamps are
      // the schedule, so a restart never loses a delayed check or event end.
      void this.queue!.add(
        'sweep',
        {},
        {
          jobId: 'sweep',
          removeOnComplete: true,
          removeOnFail: true,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      ).catch(() => this.logger.error('Could not enqueue sweep.'));
    };
    enqueue();
    this.timer = setInterval(enqueue, 5000);
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.worker?.close();
    await this.queue?.close();
  }
}

@Module({
  imports: [TelegramModule, EventsModule],
  providers: [WorkflowService, WorkerRunner],
  exports: [WorkflowService],
})
export class JobsModule {}
