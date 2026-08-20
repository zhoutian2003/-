# 服务器操作指南

本文用于仓库管理系统生产服务器的日常检查、GitHub 同步、部署、故障排查和应用回滚。适用的默认目录和服务约定如下：

| 项目                  | 默认值                   |
| --------------------- | ------------------------ |
| Git 仓库              | `/opt/warehouse-repo`    |
| 环境变量              | `/opt/warehouse/.env`    |
| 数据库备份            | `/opt/warehouse-backups` |
| GitHub 部署分支       | `main`                   |
| Docker Compose 项目名 | `warehouse`              |

首次安装 Docker、配置只读 Deploy Key 和克隆仓库，分别参见 [Docker 部署说明](deploy-docker.md) 和 [私有 GitHub 仓库部署与更新](server-update.md)。

## 一、安全原则

1. GitHub `main` 是生产部署的代码来源，服务器上不要直接修改或提交代码。
2. 更新前先确认 GitHub CI 已通过，并确认服务器工作区没有未提交修改。
3. 数据库备份成功并通过 `gzip -t` 校验后，才能继续部署。
4. 不要执行 `docker compose down -v` 或 `docker volume rm warehouse_mysql_data`。
5. 不要直接执行普通 `git pull`、`git reset --hard`、强制拉取或人工合并生产分支。
6. 应用回滚不会自动恢复数据库。恢复数据库必须单独评估，不能覆盖运行中的生产库。

## 二、登录服务器后的例行检查

```bash
cd /opt/warehouse-repo

git status -sb
git fetch origin main
git rev-parse HEAD
git rev-parse origin/main
git rev-list --left-right --count main...origin/main
```

`git rev-list` 的第一个数字是服务器 `main` 独有的提交数，第二个数字是 GitHub `main` 独有的提交数：

| 输出示例 | 含义                       | 操作                               |
| -------- | -------------------------- | ---------------------------------- |
| `0  0`   | 服务器与 GitHub 一致       | 无需拉取；可以检查服务状态         |
| `0  3`   | 服务器落后 GitHub 3 个提交 | 可以执行正常更新                   |
| `2  0`   | 服务器存在 2 个独有提交    | 停止更新并检查提交来源             |
| `13  3`  | 两边已经分叉               | 不要普通拉取，按“分支分叉处理”操作 |

查看具体差异：

```bash
git log \
  --oneline \
  --left-right \
  --graph \
  --decorate \
  --max-count=40 \
  main...origin/main
```

## 三、正常更新到 GitHub 最新版本

先执行以下预检：

```bash
cd /opt/warehouse-repo

test -z "$(git status --porcelain)" || {
  echo "仓库有未提交修改，停止操作"
  exit 1
}

git fetch origin main
git rev-list --left-right --count main...origin/main
```

只有第一个数字为 `0` 时，才能执行正常更新：

```bash
bash scripts/server-update.sh
```

脚本会依次完成：

1. 检查仓库和 `/opt/warehouse/.env`。
2. 备份并校验 MySQL 数据库。
3. 使用 `git pull --ff-only` 快进到 GitHub `main`。
4. 构建应用镜像。
5. 执行 `npm run db:migrate`。
6. 只重建 `app` 和 `nginx`，不重建 MySQL。
7. 等待 `/api/health` 健康检查通过。
8. 将本次版本和备份路径写入 `/opt/warehouse-backups/last-deploy.env`。

如果需要部署指定的、已经确认过的 GitHub 提交，可以在运行更新脚本前增加校验。每次部署都要替换 `task_expected_sha`，不要长期复用旧 SHA：

```bash
task_expected_sha="替换为本次确认的完整提交SHA"

git fetch origin main
test "$(git rev-parse origin/main)" = "$task_expected_sha" || {
  echo "GitHub main 不是本次预期版本，停止操作"
  exit 1
}

bash scripts/server-update.sh
```

## 四、更新完成后的验证

```bash
cd /opt/warehouse-repo

git status -sb
git rev-parse HEAD
git rev-list --left-right --count main...origin/main
curl -fsS http://127.0.0.1/api/health

docker compose \
  -p warehouse \
  --env-file /opt/warehouse/.env \
  -f /opt/warehouse-repo/docker-compose.yml \
  ps
```

成功标准：

- `git status -sb` 显示 `main...origin/main`，没有修改文件。
- `git rev-list` 输出 `0  0`。
- 健康检查返回成功。
- `app`、`nginx` 和 `mysql` 容器状态正常。

查看最近十分钟的应用日志：

```bash
docker compose \
  -p warehouse \
  --env-file /opt/warehouse/.env \
  -f /opt/warehouse-repo/docker-compose.yml \
  logs --since=10m app
```

## 五、服务器 `main` 与 GitHub 分叉时

出现 `fatal: Not possible to fast-forward` 表示服务器和 GitHub 都存在对方没有的提交。`server-update.sh` 主动停止是安全保护，不是网络错误。

先确认工作区干净并查看分叉提交。只有在已经明确“以 GitHub `main` 为准”后，才执行以下流程。该流程先保存服务器分支和 Git bundle，再移动服务器 `main`：

```bash
cd /opt/warehouse-repo

test -z "$(git status --porcelain)" || {
  echo "仓库有未提交修改，停止操作"
  exit 1
}

git fetch origin main

task_server_sha="$(git rev-parse main)"
task_remote_sha="$(git rev-parse origin/main)"
task_stamp="$(date +%Y%m%d_%H%M%S)"
task_backup_branch="backup/server-main-${task_server_sha:0:8}-$task_stamp"
task_bundle="/opt/warehouse-backups/server-main-${task_server_sha:0:8}-$task_stamp.bundle"

echo "服务器版本：$task_server_sha"
echo "GitHub 版本：$task_remote_sha"

git branch "$task_backup_branch" main
git bundle create "$task_bundle" "refs/heads/$task_backup_branch"
git bundle verify "$task_bundle"

git switch --detach origin/main
git branch -f main origin/main
git switch main

git rev-list --left-right --count main...origin/main
bash scripts/server-update.sh
```

对齐后 `git rev-list` 必须输出 `0  0`。旧提交仍保存在：

- 服务器本地分支：终端输出的 `backup/server-main-...`
- 独立备份文件：终端输出对应的 `/opt/warehouse-backups/server-main-....bundle`

不要在没有备份分支和 bundle 的情况下移动生产服务器的 `main`。

## 六、仓库存在未提交修改时

如果看到“仓库有未提交修改，停止操作”，先运行：

```bash
cd /opt/warehouse-repo
git status --short
git diff --stat
git diff
```

不要直接丢弃、覆盖或暂存这些修改。先确认修改来源；如果无法确认，应停止部署并保存输出，交由项目维护人员处理。

## 七、数据库备份检查

查看最近备份：

```bash
ls -lt /opt/warehouse-backups/warehouse_*.sql.gz | head -n 5
```

验证指定备份文件：

```bash
gzip -t /opt/warehouse-backups/warehouse_YYYYMMDD_HHMMSS_SHA.sql.gz
```

查看上次成功部署记录：

```bash
sed -n '1,20p' /opt/warehouse-backups/last-deploy.env
```

数据库备份不能只看文件是否存在，还必须确认文件非空并通过 `gzip -t`。`server-update.sh` 已自动执行这两项检查。

## 八、应用回滚

应用更新后出现问题时，先查看上次成功部署记录：

```bash
cat /opt/warehouse-backups/last-deploy.env
```

确认其中的 `OLD_SHA` 后执行：

```bash
cd /opt/warehouse-repo
bash scripts/server-rollback.sh <OLD_SHA>
```

回滚脚本会切换到指定提交、重新构建并重建 `app` 和 `nginx`，最后执行健康检查。它不会恢复数据库，也不会重建 MySQL。

回滚后仓库处于 detached HEAD，这是预期状态。修复版本合并到 GitHub `main` 后，重新执行正常更新脚本即可回到 `main`：

```bash
cd /opt/warehouse-repo
bash scripts/server-update.sh
```

如果应用回滚后仍无法启动，停止继续操作并保留以下信息：

```bash
git rev-parse HEAD
cat /opt/warehouse-backups/last-deploy.env

docker compose \
  -p warehouse \
  --env-file /opt/warehouse/.env \
  -f /opt/warehouse-repo/docker-compose.yml \
  logs --since=30m app
```

## 九、常见故障

### `Not possible to fast-forward`

服务器分支与 GitHub 分叉。不要普通 `git pull`，按“服务器 `main` 与 GitHub 分叉时”处理。

### 数据库备份失败

更新脚本会在拉取代码前停止。检查 MySQL 容器、磁盘空间、环境变量文件和 Docker Compose 状态，不要跳过备份继续部署。

```bash
df -h

docker compose \
  -p warehouse \
  --env-file /opt/warehouse/.env \
  -f /opt/warehouse-repo/docker-compose.yml \
  ps
```

### 数据库迁移失败

应用容器尚未被更新脚本正式替换。保存迁移输出和数据库备份路径，不要反复执行迁移或手工修改生产数据库。

### 健康检查失败

查看应用日志，并记录脚本输出中的旧版本 SHA 和备份路径：

```bash
docker compose \
  -p warehouse \
  --env-file /opt/warehouse/.env \
  -f /opt/warehouse-repo/docker-compose.yml \
  logs --since=10m app
```

### GitHub 拉取失败

检查 Deploy Key、仓库远程地址和 SSH 连接：

```bash
cd /opt/warehouse-repo
git remote -v
ssh -T git@github.com
```

只读 Deploy Key 无法向 GitHub 推送，这是生产服务器的预期配置。

## 十、每次更新的简要清单

1. GitHub CI 已通过。
2. `git status` 显示工作区干净。
3. `git rev-list --left-right --count main...origin/main` 的第一个数字是 `0`。
4. 运行 `bash scripts/server-update.sh`。
5. 记录新旧提交 SHA 和数据库备份路径。
6. 确认 Git 提交数为 `0  0`。
7. 确认健康检查、容器状态和关键业务页面正常。
