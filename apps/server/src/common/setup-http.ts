import type { INestApplication } from '@nestjs/common';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Environment } from '../config/env';
import { ApiExceptionFilter, JsonInterceptor } from './http';

export function configureHttp(app: INestApplication, env: Environment) {
  app.setGlobalPrefix('api');
  app.use(
    helmet({
      // Telegram Web opens Mini Apps inside a frame. Keep framing restricted to
      // Telegram, while allowing its official bridge script and our chart styles.
      frameguard: false,
      contentSecurityPolicy: {
        directives: {
          scriptSrc: ["'self'", 'https://telegram.org'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          frameAncestors: [
            "'self'",
            'https://web.telegram.org',
            'https://*.telegram.org',
          ],
          upgradeInsecureRequests: env.NODE_ENV === 'production' ? [] : null,
        },
      },
    }),
  );
  app.enableCors({
    origin: env.TMA_ORIGIN,
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new JsonInterceptor());

  const directory = env.TMA_DIST ?? resolve(__dirname, '../../../tma/dist');
  const index = resolve(directory, 'index.html');
  if (existsSync(index)) {
    app.use(express.static(directory, { index: false, maxAge: '1h' }));
    // BrowserRouter needs index.html on a direct event-page visit. Restrict the
    // fallback to UI paths so an unknown API route remains a real JSON 404.
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.method === 'GET' &&
        /^\/(?:admin(?:\/.*)?|e\/[A-Za-z0-9_-]+|guide)?\/?$/.test(req.path)
      ) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(index);
      } else next();
    });
  }
}
