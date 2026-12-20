export const AUTH_PROVIDERS = ['dev', 'telegram'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const REGION_CODES = [
  'beginner_village',
  'dry_zone',
  'ayeyarwady_delta',
  'shan',
  'mandalay',
  'sagaing',
  'mon',
] as const;
export type RegionCode = (typeof REGION_CODES)[number];

export const ITEM_CATEGORIES = [
  'SEED',
  'FEED',
  'FERTILIZER',
  'CROP',
  'ANIMAL_PRODUCT',
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const WORKER_ROLES = ['CROP_CARE', 'ANIMAL_CARE', 'HARVEST'] as const;
export type WorkerRole = (typeof WORKER_ROLES)[number];

export const ADMIN_ROLES = [
  'SUPER_ADMIN',
  'ECONOMY_ADMIN',
  'LIVEOPS_ADMIN',
  'RISK_ANALYST',
  'SUPPORT_READONLY',
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_EVENT_TYPES = ['MARKET_PRICE_EVENT', 'UC_COMPETITION_EVENT'] as const;
export type AdminEventType = (typeof ADMIN_EVENT_TYPES)[number];

export const WITHDRAWAL_STATUSES = [
  'REQUESTED',
  'VALIDATED',
  'PENDING',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
] as const;
export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

export const RELEASABLE_WITHDRAWAL_STATUSES: ReadonlySet<WithdrawalStatus> = new Set([
  'REQUESTED',
  'VALIDATED',
  'PENDING',
  'APPROVED',
]);

export const TERMINAL_WITHDRAWAL_STATUSES: ReadonlySet<WithdrawalStatus> = new Set([
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);
