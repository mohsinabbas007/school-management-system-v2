import { z } from 'zod';

/**
 * Environment validation. The app refuses to boot with a bad or missing
 * secret instead of running insecurely with a default.
 */
const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_PREFIX: z.string().default('/api/v1'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(2592000),
  REFRESH_COOKIE_NAME: z.string().default('sms_refresh_token'),
  // 'false' disables HTTP rate limiting (used by the auth e2e suite, which
  // makes ~12 logins from one IP; the limit itself is covered by
  // rate-limit.e2e-spec.ts). Production default is enabled.
  THROTTLE_ENABLED: z.string().default('true'),
  // Student documents (Module 2): local-disk storage until S3 arrives.
  // Relative paths resolve against the process working directory.
  UPLOADS_DIR: z.string().default('uploads'),
  UPLOADS_MAX_FILE_MB: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.string().optional(),
  SWAGGER_ENABLED: z.string().optional(),
});

export type AppConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): AppConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

export function configuration(): AppConfig {
  // ConfigModule passes the raw process.env through `validate` first, so by
  // the time this loader runs the values are already validated. We re-parse
  // defensively so direct callers get the same typed shape.
  return validateEnv(process.env as Record<string, unknown>);
}
