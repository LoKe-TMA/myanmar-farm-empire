import { describe, expect, it } from 'vitest';
import { DEFAULT_REGIONS } from './regions.js';
import { SEASON_DEFAULT_DURATION_DAYS, STARTER_FARM_DEFAULTS } from './catalog.js';

describe('@mfe/game-config defaults', () => {
  it('defines Beginner Village Farm unlocked at level 1 and 0 gold', () => {
    const starter = DEFAULT_REGIONS.find((r) => r.code === 'beginner_village');
    expect(starter).toBeDefined();
    expect(starter?.unlockLevel).toBe(1);
    expect(starter?.unlockGold).toBe(0);
  });

  it('enforces 30-day seasons and 0 starting UC', () => {
    expect(SEASON_DEFAULT_DURATION_DAYS).toBe(30);
    expect(STARTER_FARM_DEFAULTS.startingUc).toBe(0);
  });
});
