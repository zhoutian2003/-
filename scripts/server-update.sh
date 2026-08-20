#!/usr/bin/env bash
set -Eeuo pipefail

REPO_DIR="${WAREHOUSE_REPO_DIR:-/opt/warehouse-repo}"
ENV_FILE="${WAREHOUSE_ENV_FILE:-/opt/warehouse/.env}"
BACKUP_DIR="${WAREHOUSE_BACKUP_DIR:-/opt/warehouse-backups}"

if [[ ! -d "$REPO_DIR/.git" ]]; then
  echo "错误：$REPO_DIR 不是 Git 仓库。"
  exit 1
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "错误：找不到环境变量文件 $ENV_FILE。"
  exit 1
fi
if [[ -n "$(git -C "$REPO_DIR" status --porcelain)" ]]; then
  echo "错误：服务器仓库存在未提交修改，请先停止并检查。"
  exit 1
fi

dc() {
  docker compose -p warehouse --env-file "$ENV_FILE" -f "$REPO_DIR/docker-compose.yml" "$@"
}

cd "$REPO_DIR"
git switch main
OLD_SHA="$(git rev-parse HEAD)"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP="$BACKUP_DIR/warehouse_${STAMP}_${OLD_SHA:0:8}.sql.gz"

set -o pipefail
dc exec -T mysql sh -lc \
  'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --events --set-gtid-purged=OFF "$MYSQL_DATABASE"' \
  | gzip -c > "$BACKUP"
test -s "$BACKUP"
gzip -t "$BACKUP"

git fetch origin main
git pull --ff-only origin main
NEW_SHA="$(git rev-parse HEAD)"

dc build app
dc run --rm --no-deps app npm run db:migrate
dc up -d --no-deps --force-recreate app nginx

for attempt in {1..30}; do
  if curl -fsS http://127.0.0.1/api/health >/dev/null; then
    printf 'OLD_SHA=%s\nNEW_SHA=%s\nBACKUP=%s\n' "$OLD_SHA" "$NEW_SHA" "$BACKUP" > "$BACKUP_DIR/last-deploy.env"
    echo "部署成功：$OLD_SHA -> $NEW_SHA"
    echo "数据库备份：$BACKUP"
    dc ps
    exit 0
  fi
  sleep 2
done

echo "错误：应用健康检查失败。旧版本为 $OLD_SHA，备份为 $BACKUP。"
dc logs --since=10m app
exit 1
