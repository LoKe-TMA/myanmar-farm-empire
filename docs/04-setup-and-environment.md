# Reproducible Setup & Environment Limitations

## 1. Standard Local Developer Setup (Docker Compose)

Prerequisites:
- Node.js 22 LTS (`>= 22.0.0`)
- pnpm 10 (`10.6.5`)
- Docker Desktop / Docker Engine with Compose v2

Steps:
```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Run dev servers:
```bash
pnpm dev
```

- Server API: `http://127.0.0.1:4000` (`/health`, `/ready`)
- Game Client: `http://127.0.0.1:5173`
- Admin Dashboard: `http://127.0.0.1:5174`

---

## 2. Sandbox / Non-Docker Linux Setup

In environments without a Docker daemon (such as this development sandbox), use user-space Node.js 22 LTS (`$HOME/.local/node22`) so the system Node binary (`/usr/bin/node`) remains untouched, alongside native PostgreSQL and Redis:

```bash
bash infra/scripts/setup-sandbox-services.sh
export PATH="$HOME/.local/node22/bin:$PATH"
export DATABASE_URL="postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire"
export TEST_DATABASE_URL="postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test"
export REDIS_URL="redis://127.0.0.1:6379"
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm test
```

---

## 3. Documented Environment-Specific Limitations

1. **Docker Compose Not Executed in Sandbox**: This Linux container sandbox has no Docker daemon installed. `infra/docker-compose.yml` is authored for PostgreSQL 16 + Redis 7 and validated structurally, and GitHub Actions CI runs official `postgres:16-alpine` and `redis:7-alpine` containers, but `docker compose up` was **not** executed inside this sandbox.
2. **Sandbox PostgreSQL Version (15.20 vs. 16)**: Debian 12 apt repositories ship PostgreSQL `15.20` and Redis `7.0.15`. All Phase 1 schema migrations and transactional integration tests were executed against this real local PostgreSQL `15.20` and Redis `7.0.15` instance. All SQL used is 100% compatible with PostgreSQL 16 (and verified against PostgreSQL 16 in CI).
3. **Read-Only `/etc/ssl/certs` in Sandbox**: Debian's `ssl-cert` post-install hook cannot write snakeoil certificates to `/etc/ssl/certs`. Running PostgreSQL directly via `initdb` + `pg_ctl` in `$HOME/.local/pgdata` cleanly bypasses system service scripts without modifying `/etc`.
