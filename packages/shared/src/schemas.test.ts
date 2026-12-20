import { describe, expect, it } from 'vitest';
import { devAuthRequestSchema, isSameSeasonSaleEligible } from './schemas.js';
import { RELEASABLE_WITHDRAWAL_STATUSES, TERMINAL_WITHDRAWAL_STATUSES } from './enums.js';

describe('@mfe/shared schemas and invariants', () => {
  it('validates DevAuthRequest payloads', () => {
    const parsed = devAuthRequestSchema.parse({
      devUserId: 'dev_farmer_01',
      username: 'KoAung',
    });
    expect(parsed.devUserId).toBe('dev_farmer_01');
    expect(() => devAuthRequestSchema.parse({ devUserId: 'bad user!' })).toThrow();
  });

  it('distinguishes production season from sale season strictly', () => {
    const s1 = '00000000-0000-4000-8000-000000000001';
    const s2 = '00000000-0000-4000-8000-000000000002';
    expect(isSameSeasonSaleEligible(s1, s1)).toBe(true);
    expect(isSameSeasonSaleEligible(s1, s2)).toBe(false);
    expect(isSameSeasonSaleEligible(null, s2)).toBe(false);
    expect(isSameSeasonSaleEligible(s1, undefined)).toBe(false);
  });

  it('keeps releasable and terminal withdrawal statuses disjoint', () => {
    for (const status of TERMINAL_WITHDRAWAL_STATUSES) {
      expect(RELEASABLE_WITHDRAWAL_STATUSES.has(status)).toBe(false);
    }
  });
});
