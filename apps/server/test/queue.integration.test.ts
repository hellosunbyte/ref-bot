import 'reflect-metadata';
import { Queue } from 'bullmq';
import { expect, it, vi } from 'vitest';
import { WorkerRunner } from '../src/jobs/jobs.module';
import type { EnvService } from '../src/config/env';
import type { WorkflowService } from '../src/jobs/workflow.service';

it('runs the durable workflow through a real Redis/BullMQ worker', async () => {
  let resolve: () => void;
  const processed = new Promise<void>((done) => {
    resolve = done;
  });
  const workflow = {
    run: vi.fn(async () => {
      resolve();
    }),
  };
  // A separate Redis database keeps the test queue away from development jobs.
  const connection = { host: 'localhost', port: 6380, db: 14 };
  const queue = new Queue('refbot-workflow', { connection });
  const runner = new WorkerRunner(
    { values: { REDIS_URL: 'redis://localhost:6380/14' } } as EnvService,
    workflow as unknown as WorkflowService,
  );
  try {
    await runner.onApplicationBootstrap();
    await processed;
    expect(workflow.run).toHaveBeenCalled();
  } finally {
    await runner.onModuleDestroy();
    await queue.obliterate({ force: true });
    await queue.close();
  }
});
