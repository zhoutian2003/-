#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 1 ]]; then
  echo "用法：bash scripts/server-rollback.sh <旧提交 SHA>"
  exit 1
fi

REPO_DIR="${WAREHOUSE_REPO_DIR:-/opt/warehouse-repo}"
ENV_FILE="${WAREHOUSE_ENV_FILE:-/opt/warehouse/.env}"
TARGET_SHA="$1"

dc() {
  docker compose -p warehouse --env-file "$ENV_FILE" -f "$REPO_DIR/docker-compose.yml" "$@"
}

git -C "$REPO_DIR" fetch origin main
git -C "$REPO_DIR" switch --detach "$TARGET_SHA"
dc build app
dc up -d --no-deps --force-recreate app nginx
curl -fsS --retry 30 --retry-delay 2 --retry-connrefused http://127.0.0.1/api/health
dc ps
