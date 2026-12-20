# Myanmar Farm Empire — Phased Implementation Plan, Risks & Verification Strategy (Phase 0)

## 1. Environment Inspection Findings & Remediation Plan

Actual workspace state verified during Phase 0:
- **Workspace**: Empty directory; no pre-existing git repository or source files.
- **OS / Compute**: Linux x86_64, 2 vCPUs, 7.8 GiB RAM (7.0 GiB available), 17 GiB free disk space.
- **Installed**: `git 2.39.5`, `node v18.20.4`, `npm 9.2.0`, `python3`, `chromium`, `google-chrome`, `curl`, `wget`. Registry access to `registry.npmjs.org` verified (`HTTP/2 200`).
- **Gaps vs. Target Stack & Remediation for Phase 1**:
  1. **Node.js 22 LTS**: Currently `v18.20.4`. In Phase 1, install Node.js 22 LTS in user-space (`$HOME/.local/node` or `nvm`) without modifying `/etc`.
  2. **pnpm**: Not installed. In Phase 1, install `pnpm` (v9/v10) in user-space via Corepack or `npm --prefix "$HOME/.local"`.
  3. **Docker / Compose**: Not installed in this sandbox VM. In Phase 1, we will:
     - Author production-ready `infra/docker-compose.yml` (PostgreSQL 16 + Redis 7 + Adminer/healthchecks) for standard developer/server machines.
     - Install native **PostgreSQL** and **Redis** in the sandbox via passwordless `sudo apt-get` so Drizzle migrations, transactional tests, and BullMQ workers run against **real** PostgreSQL and Redis instances (no fake in-memory substitutes).

---

## 2. Key Technical Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| **Low-end Android WebView FPS drop** | Unplayable on target devices | Enforce instanced rendering, texture atlases, DPR cap (`<= 1.5`), region lazy-loading, explicit GPU disposal, and headless Chromium WebGL2 profiling per phase. |
| **Economy / Seasonal Leaderboard exploits** | UC budget drain, unfair rankings | Strict `production_batches` provenance, server-authoritative timestamps, per-player & global market caps/budgets, idempotency keys, and `risk_signals` anomaly checks. |
| **Dual-currency / Withdrawal race conditions** | Duplicate payouts or negative balances | Separate Gold/UC tables, PostgreSQL `CHECK` constraints, row locks (`FOR UPDATE`), withdrawal state machine, and immutable `financial_audit_logs`. |
| **Redis / PostgreSQL split-brain** | Lost leaderboard updates or stuck jobs | Transactional Outbox in PostgreSQL; Redis/BullMQ used strictly as async relay/cache with idempotent consumers. |
| **Telegram `initData` spoofing** | Account takeover | Pluggable `AuthAdapter` keeping `DevAuthAdapter` strictly non-production, followed by server-side HMAC-SHA256 `initData` verification in Phase 9. |

---

## 3. Phased Development Roadmap (Phases 0–10)

- **Phase 0 (Current)**: Workspace & runtime inspection, architecture spec, DB integrity spec, risk register, verification plan. *(Stop for approval)*
- **Phase 1 — Project Foundation**: Initialize `git`, Node 22 + `pnpm` + `Turborepo` monorepo (`apps/client`, `apps/server`, `apps/admin`, `packages/shared`, `packages/game-config`, `infra/`), TypeScript strict mode, Three.js WebGL2 bootstrap, Fastify server, PostgreSQL + Drizzle ORM + initial migrations, Redis + BullMQ, Docker Compose, `DevAuthAdapter`, `/health` & `/ready` checks, Vitest/Playwright test harness, CI workflow.
- **Phase 2 — Playable 3D Farm World**: Beginner Village Farm, isometric/oblique camera with pan/zoom/touch controls, terrain & grid occupancy system, plot selection, building/decoration placement & rotation, initial Myanmar 3D cartoon assets (wooden house, chicken coop, rice barn, well, trees), interactive tutorial scaffold.
- **Phase 3 — Crop Farming**: Server-authoritative planting, watering, soil fertility, fertilizer, irrigation, weather/seasonal modifiers, machinery unlocks, growth timers, offline progression, harvesting into `production_batches`.
- **Phase 4 — Animal Farming**: Chickens, ducks, pigs, cattle, buffalo; feeding, watering, health, cleaning, barn capacity & upgrades, product collection, server-capped offline animal production.
- **Phase 5 — Worker Management**: Worker hiring, roles (crop/animal care only), area assignments, priorities, upgrades, deterministic server-side job processing, client-side animated worker avatars.
- **Phase 6 — Economy & Server Market**: Inventory management, Server Market selling (provenance-checked) and supply buying (seeds/feed only), hybrid fixed + event pricing, per-player/global caps & budgets, transactional integrity & anti-exploit tests.
- **Phase 7 — World Expansion**: Hybrid Level + Gold unlock system, multi-region Myanmar empire (Dry Zone, Ayeyarwady Delta, Shan, Mandalay, Sagaing, Mon), regional crops/animals, Myanmar cultural decorations (pagodas, monasteries, ponds, fences), region lazy-loading & progression balancing.
- **Phase 8 — Live Service & Admin**: Separate RBAC Admin Dashboard (all 18 modules), live config management, Market Price Events vs. UC Competition Events, 30-day Seasons, normalized Leaderboard scoring & snapshots, UC Reward approval & ledger, Withdrawal Request workflow (no live payment gateway), Risk Monitoring & Audit Logs.
- **Phase 9 — Telegram Integration**: Telegram Mini App SDK integration, server-side `initData` HMAC verification (`TelegramAuthAdapter`), session lifecycle, Telegram WebView viewport/safe-area & launch testing.
- **Phase 10 — Production Readiness**: Security & anti-cheat test suite, k6/autocannon load tests, mobile WebView performance profiling (30 FPS verification), backup/restore drills, observability/metrics, deployment & release runbook.

---

## 4. Verification Strategy

Every phase from Phase 1 onward must pass before reporting completion:
1. **Static Verification**: `pnpm lint` + `pnpm typecheck` across all workspace packages in TypeScript strict mode.
2. **Unit & Domain Tests**: Vitest suites covering progression math, economy invariants, provenance consumption, withdrawal state transitions, and anti-exploit edge cases.
3. **Database & API Integration Tests**: Real PostgreSQL migrations + transactional concurrency tests (duplicate idempotency keys, concurrent market sales hitting budget caps, concurrent withdrawal locks).
4. **Build Verification**: `pnpm build` producing clean bundles for `client`, `server`, `admin`, `shared`, and `game-config`.
5. **Runtime & Visual/Performance Verification (Phase 2+)**: Headless Chromium smoke & WebGL2 frame-time checks verifying canvas rendering, zero console/page errors, context-loss recovery, and draw-call/FPS telemetry.
