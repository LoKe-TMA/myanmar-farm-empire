import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { devAuthRequestSchema, type AuthProvider, type AuthSession } from '@mfe/shared';
import type { Database } from '../db/client.js';
import { players } from '../db/schema.js';

export interface AuthAdapter {
  readonly provider: AuthProvider;
  authenticate(payload: unknown): Promise<AuthSession>;
  verifySessionToken(token: string): Promise<AuthSession | null>;
}

/**
 * Local development authentication adapter.
 * Explicitly disabled in production; TelegramAuthAdapter will be implemented in Phase 9.
 */
export class DevAuthAdapter implements AuthAdapter {
  readonly provider: AuthProvider = 'dev';
  private readonly sessions = new Map<string, AuthSession>();

  constructor(
    private readonly db: Database,
    private readonly nodeEnv: 'development' | 'test' | 'production',
  ) {}

  async authenticate(payload: unknown): Promise<AuthSession> {
    if (this.nodeEnv === 'production') {
      throw new Error('DevAuthAdapter is strictly forbidden in production.');
    }

    const parsed = devAuthRequestSchema.parse(payload);
    const desiredUsername = parsed.username ?? parsed.devUserId;

    const existing = await this.db
      .select()
      .from(players)
      .where(and(eq(players.authProvider, 'dev'), eq(players.externalId, parsed.devUserId)))
      .limit(1);

    let player = existing[0];
    if (!player) {
      const inserted = await this.db
        .insert(players)
        .values({
          authProvider: 'dev',
          externalId: parsed.devUserId,
          username: desiredUsername,
        })
        .returning();
      player = inserted[0];
    }

    if (!player) {
      throw new Error('Failed to create or load development player.');
    }

    const token = `dev_${crypto.randomBytes(24).toString('hex')}`;
    const session: AuthSession = {
      token,
      provider: 'dev',
      playerId: player.id,
      externalId: player.externalId,
      username: player.username,
      issuedAt: new Date().toISOString(),
    };
    this.sessions.set(token, session);
    return session;
  }

  async verifySessionToken(token: string): Promise<AuthSession | null> {
    return this.sessions.get(token) ?? null;
  }
}
