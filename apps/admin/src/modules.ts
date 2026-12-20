import type { AdminRole } from '@mfe/shared';

export interface AdminModuleDescriptor {
  id: string;
  title: string;
  requiredRoles: readonly AdminRole[];
  audited: boolean;
}

export const ADMIN_MODULES: readonly AdminModuleDescriptor[] = [
  { id: 'dashboard', title: 'Dashboard and Analytics', requiredRoles: ['SUPER_ADMIN', 'SUPPORT_READONLY'], audited: false },
  { id: 'players', title: 'Player Management', requiredRoles: ['SUPER_ADMIN', 'RISK_ANALYST'], audited: true },
  { id: 'regions', title: 'Farm and Region Management', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'crops', title: 'Crop Configuration', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'animals', title: 'Animal Configuration', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'buildings', title: 'Building Configuration', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'workers', title: 'Worker Configuration', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'gold-economy', title: 'Gold Economy', requiredRoles: ['SUPER_ADMIN', 'ECONOMY_ADMIN'], audited: true },
  { id: 'server-market', title: 'Server Market', requiredRoles: ['SUPER_ADMIN', 'ECONOMY_ADMIN'], audited: true },
  { id: 'market-price-events', title: 'Market Price Events', requiredRoles: ['SUPER_ADMIN', 'ECONOMY_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'seasons', title: 'Seasons', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'leaderboards', title: 'Leaderboard Configuration', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'uc-rewards', title: 'UC Reward Management', requiredRoles: ['SUPER_ADMIN', 'ECONOMY_ADMIN'], audited: true },
  { id: 'special-events', title: 'Special Events', requiredRoles: ['SUPER_ADMIN', 'LIVEOPS_ADMIN'], audited: true },
  { id: 'withdrawals', title: 'Withdrawal Request Management', requiredRoles: ['SUPER_ADMIN', 'ECONOMY_ADMIN'], audited: true },
  { id: 'fraud-risk', title: 'Fraud and Risk Monitoring', requiredRoles: ['SUPER_ADMIN', 'RISK_ANALYST'], audited: true },
  { id: 'game-settings', title: 'Game Settings', requiredRoles: ['SUPER_ADMIN'], audited: true },
  { id: 'audit-logs', title: 'Audit Logs', requiredRoles: ['SUPER_ADMIN', 'RISK_ANALYST', 'ECONOMY_ADMIN'], audited: false },
] as const;
