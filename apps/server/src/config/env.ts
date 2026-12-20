import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  AUTH_PROVIDER: z.enum(['dev', 'telegram']).default('dev'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire'),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
});

export type ServerEnv = z.infer<typeof envSchema>;

export function loadEnv(overrides?: Partial<Record<keyof ServerEnv, string>>): ServerEnv {
  return envSchema.parse({
    NODE_ENV: overrides?.NODE_ENV ?? process.env.NODE_ENV,
    PORT: overrides?.PORT ?? process.env.PORT,
    HOST: overrides?.HOST ?? process.env.HOST,
    AUTH_PROVIDER: overrides?.AUTH_PROVIDER ?? process.env.AUTH_PROVIDER,
    DATABASE_URL: overrides?.DATABASE_URL ?? process.env.DATABASE_URL,
    REDIS_URL: overrides?.REDIS_URL ?? process.env.REDIS_URL,
  });
}
