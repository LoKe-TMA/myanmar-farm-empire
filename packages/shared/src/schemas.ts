import { z } from 'zod';
import { AUTH_PROVIDERS, WITHDRAWAL_STATUSES } from './enums.js';

export const devAuthRequestSchema = z.object({
  devUserId: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'devUserId must be alphanumeric with _ or -'),
  username: z.string().trim().min(2).max(32).optional(),
});

export type DevAuthRequest = z.infer<typeof devAuthRequestSchema>;

export const authSessionSchema = z.object({
  token: z.string().min(1),
  provider: z.enum(AUTH_PROVIDERS),
  playerId: z.string().uuid(),
  externalId: z.string().min(1),
  username: z.string().min(1),
  issuedAt: z.string().datetime(),
});

export type AuthSession = z.infer<typeof authSessionSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded', 'error']),
  service: z.string(),
  timestamp: z.string().datetime(),
});

export const readyResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    postgres: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  }),
  timestamp: z.string().datetime(),
});

export const withdrawalStatusSchema = z.enum(WITHDRAWAL_STATUSES);

/**
 * Verifies whether a market sale batch qualifies for seasonal leaderboard metrics.
 * Goods produced in Season A and sold in Season B are NEVER eligible for Season B.
 */
export function isSameSeasonSaleEligible(
  productionSeasonId: string | null | undefined,
  saleSeasonId: string | null | undefined,
): boolean {
  if (!productionSeasonId || !saleSeasonId) {
    return false;
  }
  return productionSeasonId === saleSeasonId;
}
