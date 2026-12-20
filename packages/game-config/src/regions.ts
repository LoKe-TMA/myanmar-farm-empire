import type { RegionCode } from '@mfe/shared';

export interface RegionDefinition {
  code: RegionCode;
  displayName: string;
  unlockLevel: number;
  unlockGold: number;
  defaultGridWidth: number;
  defaultGridHeight: number;
  signatureCrops: readonly string[];
}

export const DEFAULT_REGIONS: readonly RegionDefinition[] = [
  {
    code: 'beginner_village',
    displayName: 'Beginner Village Farm',
    unlockLevel: 1,
    unlockGold: 0,
    defaultGridWidth: 16,
    defaultGridHeight: 16,
    signatureCrops: ['rice_basic', 'sesame_basic'],
  },
  {
    code: 'ayeyarwady_delta',
    displayName: 'Ayeyarwady Delta',
    unlockLevel: 5,
    unlockGold: 2500,
    defaultGridWidth: 24,
    defaultGridHeight: 24,
    signatureCrops: ['paw_san_rice', 'delta_rice'],
  },
  {
    code: 'dry_zone',
    displayName: 'Central Dry Zone',
    unlockLevel: 8,
    unlockGold: 6000,
    defaultGridWidth: 24,
    defaultGridHeight: 24,
    signatureCrops: ['black_sesame', 'groundnut', 'pigeon_pea'],
  },
  {
    code: 'shan',
    displayName: 'Shan Highlands',
    unlockLevel: 12,
    unlockGold: 12000,
    defaultGridWidth: 24,
    defaultGridHeight: 24,
    signatureCrops: ['shan_potato', 'highland_tea', 'cabbage'],
  },
  {
    code: 'mandalay',
    displayName: 'Mandalay Orchards',
    unlockLevel: 16,
    unlockGold: 20000,
    defaultGridWidth: 28,
    defaultGridHeight: 28,
    signatureCrops: ['sein_ta_lone_mango', 'pomelo'],
  },
  {
    code: 'sagaing',
    displayName: 'Sagaing Plains',
    unlockLevel: 20,
    unlockGold: 32000,
    defaultGridWidth: 28,
    defaultGridHeight: 28,
    signatureCrops: ['green_gram', 'sweet_corn'],
  },
  {
    code: 'mon',
    displayName: 'Mon Coastal Farms',
    unlockLevel: 25,
    unlockGold: 50000,
    defaultGridWidth: 32,
    defaultGridHeight: 32,
    signatureCrops: ['rubber_latex', 'betel_nut', 'durian'],
  },
] as const;
