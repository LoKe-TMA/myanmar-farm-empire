import { describe, expect, it } from 'vitest';
import { ADMIN_MODULES } from './modules.js';

describe('Admin Dashboard module registry', () => {
  it('registers all 18 required live-service admin modules', () => {
    expect(ADMIN_MODULES).toHaveLength(18);
    const ids = new Set(ADMIN_MODULES.map((m) => m.id));
    expect(ids.size).toBe(18);
    expect(ids.has('uc-rewards')).toBe(true);
    expect(ids.has('withdrawals')).toBe(true);
    expect(ids.has('audit-logs')).toBe(true);
  });
});
