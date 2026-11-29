import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  await app.listen(3000, '0.0.0.0');
}

// A failed startup must exit with an error so the host can restart the process.
void bootstrap().catch((error: unknown) => {
  console.error('Server startup failed', error);
  process.exitCode = 1;
});
