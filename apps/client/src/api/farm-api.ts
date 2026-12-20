import {
  authSessionSchema,
  farmLayoutResponseSchema,
  farmMutationResponseSchema,
  type AuthSession,
  type BuildingCode,
  type BuildingRotation,
  type FarmLayoutResponse,
  type FarmMutationResponse,
  type RegionCode,
} from '@mfe/shared';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class FarmApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FarmApiError';
    this.status = status;
    this.code = code;
  }
}

export function createIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function parseJsonOrThrow(res: Response): Promise<unknown> {
  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errObj =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const code = typeof errObj.error === 'string' ? errObj.error : `HTTP_${res.status}`;
    const message =
      typeof errObj.message === 'string' ? errObj.message : `Request failed with status ${res.status}`;
    throw new FarmApiError(res.status, code, message);
  }
  return parsed;
}

export async function loginWithDevAuth(
  devUserId = 'farmer_myanmar_01',
  username = 'AungFarmer',
): Promise<AuthSession> {
  const res = await fetch(`${API_BASE}/api/v1/auth/dev/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ devUserId, username }),
  });
  const data = await parseJsonOrThrow(res);
  return authSessionSchema.parse(data);
}

export async function fetchPlayerFarm(
  token: string,
  regionCode: RegionCode = 'beginner_village',
): Promise<FarmLayoutResponse> {
  const res = await fetch(
    `${API_BASE}/api/v1/farm?regionCode=${encodeURIComponent(regionCode)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  const data = await parseJsonOrThrow(res);
  return farmLayoutResponseSchema.parse(data);
}

export async function apiPlaceBuilding(
  token: string,
  params: {
    regionCode: RegionCode;
    buildingCode: BuildingCode;
    anchorX: number;
    anchorY: number;
    rotation: BuildingRotation;
    idempotencyKey?: string;
  },
): Promise<FarmMutationResponse> {
  const res = await fetch(`${API_BASE}/api/v1/farm/buildings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      regionCode: params.regionCode,
      buildingCode: params.buildingCode,
      anchorX: params.anchorX,
      anchorY: params.anchorY,
      rotation: params.rotation,
      idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('place'),
    }),
  });
  const data = await parseJsonOrThrow(res);
  return farmMutationResponseSchema.parse(data);
}

export async function apiMoveBuilding(
  token: string,
  buildingId: string,
  params: {
    anchorX: number;
    anchorY: number;
    rotation: BuildingRotation;
    idempotencyKey?: string;
  },
): Promise<FarmMutationResponse> {
  const res = await fetch(`${API_BASE}/api/v1/farm/buildings/${encodeURIComponent(buildingId)}/move`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      anchorX: params.anchorX,
      anchorY: params.anchorY,
      rotation: params.rotation,
      idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('move'),
    }),
  });
  const data = await parseJsonOrThrow(res);
  return farmMutationResponseSchema.parse(data);
}

export async function apiRotateBuilding(
  token: string,
  buildingId: string,
  params: {
    rotation: BuildingRotation;
    idempotencyKey?: string;
  },
): Promise<FarmMutationResponse> {
  const res = await fetch(
    `${API_BASE}/api/v1/farm/buildings/${encodeURIComponent(buildingId)}/rotate`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        rotation: params.rotation,
        idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('rotate'),
      }),
    },
  );
  const data = await parseJsonOrThrow(res);
  return farmMutationResponseSchema.parse(data);
}

export async function apiRemoveBuilding(
  token: string,
  buildingId: string,
  idempotencyKey?: string,
): Promise<FarmMutationResponse> {
  const res = await fetch(`${API_BASE}/api/v1/farm/buildings/${encodeURIComponent(buildingId)}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      idempotencyKey: idempotencyKey ?? createIdempotencyKey('remove'),
    }),
  });
  const data = await parseJsonOrThrow(res);
  return farmMutationResponseSchema.parse(data);
}
