import { Injectable } from '@nestjs/common';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (url) => /^postgres(?:ql)?:\/\//.test(url),
        'Use a PostgreSQL connection URL.',
      ),
    REDIS_URL: z
      .string()
      .url()
      .refine(
        (url) => /^rediss?:\/\//.test(url),
        'Use a Redis connection URL.',
      ),
    BOT_TOKEN: z.string().regex(/^\d+:[\w-]+$/, 'Set a valid BotFather token.'),
    BOT_USERNAME: z.string().regex(/^[A-Za-z0-9_]+$/),
    TMA_SHORT_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_]+$/)
      .default('app'),
    BOT_MODE: z.enum(['polling', 'webhook', 'disabled']).default('polling'),
    TMA_ORIGIN: z
      .string()
      .url()
      .refine(
        (url) => /^https?:\/\//.test(url),
        'Use an HTTP or HTTPS Mini App origin.',
      )
      .transform((url) => new URL(url).origin),
    TMA_DIST: z.string().optional(),
    WEBHOOK_URL: z.string().url().or(z.literal('')).optional(),
    WEBHOOK_SECRET: z.string().default(''),
    AUTH_MAX_AGE_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(86400)
      .default(3600),
  })
  .superRefine((value, ctx) => {
    if (value.BOT_MODE === 'webhook') {
      if (!value.WEBHOOK_URL?.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEBHOOK_URL'],
          message: 'Webhook mode requires HTTPS.',
        });
      }
      if (!/^[A-Za-z0-9_-]{32,256}$/.test(value.WEBHOOK_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEBHOOK_SECRET'],
          message: 'Use a 32–256 character webhook secret.',
        });
      }
    }
    if (
      value.NODE_ENV === 'production' &&
      (value.BOT_MODE !== 'webhook' || !value.TMA_ORIGIN.startsWith('https://'))
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Production requires webhook mode and an HTTPS Mini App origin.',
      });
    }
  });

export type Environment = z.infer<typeof envSchema>;

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvironmentError';
  }
}

@Injectable()
export class EnvService {
  readonly values: Environment;

  constructor() {
    config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
    const parsed = envSchema.safeParse(process.env);
    // Report the missing field names without ever printing their secret values.
    if (!parsed.success) {
      throw new EnvironmentError(
        `Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    }
    this.values = parsed.data;
  }
}
