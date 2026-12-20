# Myanmar Farm Empire — Technical Architecture (Phase 0)

## 1. System Overview

**Myanmar Farm Empire** is a production-oriented, server-authoritative, live-service 3D farming tycoon game designed for **Telegram Mini App** (mobile-first, low-end Android WebView target: 30 FPS).

Core non-negotiable design constraints:
- **No tap-to-earn mechanics**: Progression is driven by crop farming, animal husbandry, worker management, and regional expansion.
- **No P2P trading / marketplace**: Players transact exclusively with the budgeted, capped **Server Market**.
- **No factories or industrial production**: All production is strictly agricultural (crops and livestock).
- **Strict dual-currency isolation**: **Gold** (gameplay currency) and **UC** (seasonal/event reward currency) use separate tables, ledgers, services, and transaction paths.
- **No automatic UC income**: UC is awarded solely through approved **Seasonal Leaderboards** (30-day seasons, Top 100 / Top 10) and **Admin-configured UC Competition Events**—never via daily/weekly missions, farming income, or offline production.

---

## 2. Monorepo Structure

```text
myanmar-farm-empire/
├── apps/
│   ├── client/          # Three.js (WebGL2 primary, WebGPU optional) + React + Zustand + Vite
│   ├── server/          # Node.js 22 LTS + Fastify + TypeScript Modular Monolith (REST + WS)
│   └── admin/           # Separate RBAC Admin Dashboard (React + Vite)
├── packages/
│   ├── shared/          # Shared DTOs, Zod schemas, domain enums, error codes, math/time utils
│   └── game-config/     # Typed default balance/seed configs, Myanmar region & cultural catalogs
├── infra/               # Docker Compose (PostgreSQL 16, Redis 7), DB init scripts, CI templates
└── docs/                # Architecture, DB integrity spec, phased roadmap, runbooks
```

Tooling: `pnpm` workspaces + `Turborepo` + `TypeScript` (`strict: true`, `noUncheckedIndexedAccess: true`).

---

## 3. Backend Architecture (Modular Monolith)

The backend (`apps/server`) is a single deployable Node.js 22 + Fastify service organized into strict domain modules with explicit boundaries (no cross-module direct table writes; cross-module side effects go through service interfaces or the transactional outbox):

1. **Auth & Session Module**
   - Pluggable `AuthAdapter` interface (`verifyCredentials`, `resolveIdentity`, `issueSession`).
   - Phase 1–8: `DevAuthAdapter` (local development tokens, explicitly disabled in production).
   - Phase 9: `TelegramAuthAdapter` (HMAC-SHA256 `initData` verification, `auth_date` replay window, server-signed session tokens).
2. **Player & Progression Module**
   - Profile, level/XP curve, hybrid unlock validation (`level >= req AND gold >= cost`), Beginner Village Farm bootstrap, interactive tutorial step state.
3. **World & Grid Module**
   - Multi-region empire state (Dry Zone, Ayeyarwady Delta, Shan, Mandalay, Sagaing, Mon).
   - Tile occupancy registry, building placement/rotation/movement, decoration management, collision & bounds enforcement.
4. **Crop Farming Module**
   - Planting, watering, soil fertility, fertilizer, irrigation, weather/seasonal modifiers, machinery multipliers, server-timestamp growth calculation, offline progression catch-up, and harvesting into provenanced `production_batches`.
5. **Animal Farming Module**
   - Chickens, ducks, pigs, cattle, buffalo, and configurable regional livestock.
   - Feeding, watering, health, cleaning, barn capacity/upgrades, product collection, and capped server-validated offline production.
6. **Worker Management Module**
   - Hiring, role assignment (crop/animal care only), area assignment, priority queues, upgrades, and deterministic server-side job simulation/ticking (client renders visual avatars only).
7. **Inventory & Provenance Module**
   - Player item stacks linked to `production_batches` (origin, season ID, region ID, timestamp, remaining quantity) so market sales and seasonal leaderboard scoring only count genuinely produced goods.
8. **Server Market & Economy Module**
   - Fixed base prices + admin-scheduled **Market Price Events** (separate from UC events).
   - Enforces per-player caps, global market purchase caps, and market Gold budgets inside serializable/locked PostgreSQL transactions.
   - Sells seeds and animal feed to players; strictly forbids selling harvested crop inventory back to players.
9. **Seasons, Leaderboards & UC Reward Module**
   - 30-day seasons, configurable normalized scoring weights (Farm Value, Crop Performance, Livestock Management, Verified Seasonal Market Sales).
   - Immutable `season_snapshots`, hybrid UC reward budget (admin cap + optional revenue-linked formula), mandatory admin approval before crediting `uc_ledger`.
10. **Withdrawal Module**
    - Completely decoupled from UC issuance.
    - Explicit state machine: `REQUESTED -> VALIDATED -> PENDING -> APPROVED -> PROCESSING -> COMPLETED` (with terminal `REJECTED` / `FAILED` paths and safe balance lock/release).
    - No live payment provider integration until separately authorized.
11. **Admin & RBAC Module**
    - Role-based access control (`SUPER_ADMIN`, `ECONOMY_ADMIN`, `LIVEOPS_ADMIN`, `RISK_ANALYST`, `SUPPORT_READONLY`).
    - All mutations to currencies, rewards, balances, configs, and withdrawals write immutable `financial_audit_logs`.
12. **Anti-Cheat & Risk Signal Module**
    - Rate limiting, idempotency key enforcement, anomaly detectors (buy/sell loop attempts, impossible production velocity, end-of-season spikes, multi-account heuristics) writing to `risk_signals`.

### Transactional Outbox & Async Processing
- **PostgreSQL 16** is the sole transactional source of truth.
- **Redis 7 + BullMQ** handle rate limits, ephemeral pub/sub, leaderboard caching, and background jobs (offline catch-up sweeps, season snapshot calculation, outbox dispatch).
- **Rule**: Redis is **never** treated as part of a PostgreSQL transaction. Every side effect requiring reliable delivery (leaderboard score delta, WS broadcast, risk evaluation, audit indexing) is written to `transactional_outbox` inside the same PostgreSQL transaction and relayed asynchronously by a worker with idempotent consumers.

---

## 4. 3D Game Client Architecture (`apps/client`)

- **Renderer**: Three.js with **WebGL 2** as primary renderer (`antialias: false` on low-end DPR or adaptive DPR capped at `Math.min(window.devicePixelRatio, 1.5)`), optional WebGPU feature-flag path for supported devices.
- **Camera & Controls**: Isometric / oblique orthographic or low-FOV perspective management camera with smooth touch pan, pinch-to-zoom, tap raycasting, and momentum damping.
- **Mobile-First Performance Budget (Target: 30 FPS on low-end Android WebView)**:
  - InstancedMesh batching for crops, fences, trees, tiles, and repeated props.
  - Shared texture atlases and low-poly cartoon Myanmar assets (wooden stilt houses, rice barns, pagodas, wells, paddy plots).
  - Frustum culling + 2-level LOD + region-level lazy loading (never load all Myanmar regions simultaneously).
  - Explicit geometry/material/texture disposal on region switch and WebGL `webglcontextlost` / `webglcontextrestored` recovery handlers.
- **State & Networking**: Zustand stores mirroring server snapshots; optimistic UI feedback for animations only, reconciled strictly against server responses with client-generated UUIDv7 idempotency keys.

---

## 5. Admin Dashboard Architecture (`apps/admin`)

Separate React + Vite SPA communicating with `/api/v1/admin/*` endpoints under strict RBAC JWT/session auth, covering all 18 required operational modules:
1. Dashboard & Analytics
2. Player Management
3. Farm & Region Management
4. Crop Configuration
5. Animal Configuration
6. Building Configuration
7. Worker Configuration
8. Gold Economy
9. Server Market
10. Market Price Events
11. Seasons
12. Leaderboard Configuration
13. UC Reward Management
14. Special Events
15. Withdrawal Request Management
16. Fraud & Risk Monitoring
17. Game Settings
18. Audit Logs

---

## 6. Asset Delivery & Infrastructure

- **Local Development**: `infra/docker-compose.yml` running PostgreSQL 16 and Redis 7 (plus native PostgreSQL/Redis support in CI/sandbox environments without Docker daemon).
- **Production Assets**: Versioned 3D glTF/GLB + KTX2/WebP texture atlases served via Cloudflare R2 + CDN with immutable cache headers and manifest versioning for zero-downtime live updates.
