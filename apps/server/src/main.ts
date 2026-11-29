import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import helmet from 'helmet';
import { EnvService } from './config/env';
import { ApiExceptionFilter, JsonInterceptor } from './common/http';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  const env = app.get(EnvService).values;
  app.use(helmet());
  app.enableCors({
    origin: env.TMA_ORIGIN,
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new JsonInterceptor());
  app.enableShutdownHooks();
  await app.listen(env.PORT, '0.0.0.0');
}

// A failed startup must exit with an error so the host can restart the process.
void bootstrap().catch((error: unknown) => {
  console.error(
    'Server startup failed:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  process.exitCode = 1;
});
