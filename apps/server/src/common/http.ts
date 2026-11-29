import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { map } from 'rxjs';
import type { Response } from 'express';
import { z } from 'zod';

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpException(
      {
        code: 'INVALID_INPUT',
        message: result.error.issues.map((i) => i.message).join(' '),
      },
      400,
    );
  }
  return result.data;
}

export const uuidSchema = z.string().uuid();
export const telegramIdSchema = z.string().regex(/^-?\d{1,16}$/);

// Postgres uses bigint for Telegram IDs; JSON does not support bigint. Convert
// only at the HTTP boundary so database comparisons remain exact integers.
@Injectable()
export class JsonInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler) {
    return next
      .handle()
      .pipe(
        map(
          (data: unknown) =>
            JSON.parse(
              JSON.stringify(data, (_key, value: unknown) =>
                typeof value === 'bigint' ? value.toString() : value,
              ),
            ) as unknown,
        ),
      );
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const detail = error instanceof HttpException ? error.getResponse() : null;
    const body =
      typeof detail === 'object' && detail !== null
        ? (detail as Record<string, unknown>)
        : {};
    // Database errors may contain query parameters. Log the error class, never
    // the raw exception or headers which could contain tokens or initData.
    if (status >= 500)
      this.logger.error(
        `Request failed: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    response.status(status).json({
      error: {
        code: typeof body.code === 'string' ? body.code : `HTTP_${status}`,
        message:
          status >= 500
            ? 'Something went wrong. Please try again.'
            : typeof body.message === 'string'
              ? body.message
              : typeof detail === 'string'
                ? detail
                : 'Request rejected.',
      },
    });
  }
}
