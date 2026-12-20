#!/usr/bin/env bash
set -euo pipefail

# Reproducible user-space setup for environments without a Docker daemon.
# Does not overwrite system /usr/bin/node.

NODE_VER="v22.14.0"
NODE_DIR="$HOME/.local/node22"
PG_BIN="/usr/lib/postgresql/15/bin"
PGDATA="$HOME/.local/pgdata"
PGSOCK="$HOME/.local/pgsock"
REDIS_DIR="$HOME/.local/redis"

if [ ! -x "$NODE_DIR/bin/node" ]; then
  mkdir -p "$NODE_DIR"
  curl -fsSL "https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-linux-x64.tar.xz" -o /tmp/node22.tar.xz
  tar -xJf /tmp/node22.tar.xz -C "$NODE_DIR" --strip-components=1
  rm -f /tmp/node22.tar.xz
fi

export PATH="$NODE_DIR/bin:$PATH"
if ! command -v pnpm >/dev/null 2>&1; then
  npm install -g pnpm@10.6.5
fi

mkdir -p "$PGSOCK" "$REDIS_DIR"

if [ -x "$PG_BIN/initdb" ]; then
  if [ ! -f "$PGDATA/PG_VERSION" ]; then
    "$PG_BIN/initdb" -D "$PGDATA" -U mfe_user --auth=trust --encoding=UTF8
    {
      echo "listen_addresses = '127.0.0.1'"
      echo "port = 5432"
      echo "unix_socket_directories = '$PGSOCK'"
    } >> "$PGDATA/postgresql.conf"
  fi

  if ! "$PG_BIN/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
    "$PG_BIN/pg_ctl" -D "$PGDATA" -l "$HOME/.local/pg.log" start
  fi

  "$PG_BIN/psql" -h 127.0.0.1 -p 5432 -U mfe_user -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = 'myanmar_farm_empire'" | grep -q 1 || \
    "$PG_BIN/createdb" -h 127.0.0.1 -p 5432 -U mfe_user myanmar_farm_empire

  "$PG_BIN/psql" -h 127.0.0.1 -p 5432 -U mfe_user -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = 'myanmar_farm_empire_test'" | grep -q 1 || \
    "$PG_BIN/createdb" -h 127.0.0.1 -p 5432 -U mfe_user myanmar_farm_empire_test
fi

if command -v redis-server >/dev/null 2>&1; then
  if ! redis-cli -h 127.0.0.1 -p 6379 ping >/dev/null 2>&1; then
    redis-server --bind 127.0.0.1 --port 6379 --dir "$REDIS_DIR" --daemonize yes --logfile "$REDIS_DIR/redis.log"
  fi
fi

echo "Active node: $(node -v)"
echo "Active pnpm: $(pnpm -v)"
redis-cli -h 127.0.0.1 -p 6379 ping || true
