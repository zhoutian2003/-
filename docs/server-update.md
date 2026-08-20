# 私有 GitHub 仓库部署与更新

生产服务器使用只读 GitHub Deploy Key 拉取代码。现有 `/opt/warehouse/.env` 和 Docker Compose 项目名 `warehouse` 保持不变，因此 MySQL 继续使用 `warehouse_mysql_data`。

## 禁止操作

不要执行 `docker compose down -v`、`docker volume rm warehouse_mysql_data`、强制 Git 拉取或批量删除部署目录。

## 首次配置 Deploy Key

```bash
install -d -m 700 /root/.ssh
ssh-keygen -t ed25519 -C "warehouse-production-deploy" -f /root/.ssh/warehouse_github_deploy -N ""
chmod 600 /root/.ssh/warehouse_github_deploy
chmod 644 /root/.ssh/warehouse_github_deploy.pub
cat /root/.ssh/warehouse_github_deploy.pub
```

在 GitHub 仓库的 `Settings → Deploy keys → Add deploy key` 中添加公钥，不勾选写权限。

核对 GitHub Ed25519 主机指纹后写入 `known_hosts`：

```bash
ssh-keyscan -t ed25519 github.com 2>/dev/null | ssh-keygen -lf -
ssh-keyscan -t ed25519 github.com 2>/dev/null >> /root/.ssh/known_hosts
chmod 600 /root/.ssh/known_hosts
```

## 首次克隆

保留旧 `/opt/warehouse` 目录作为环境配置和人工回退参考，不覆盖、不删除。

```bash
GIT_SSH_COMMAND='ssh -i /root/.ssh/warehouse_github_deploy -o IdentitiesOnly=yes' \
git clone --branch main --single-branch \
  git@github.com:zhoutian2003/Warehouse-management-system.git \
  /opt/warehouse-repo

git -C /opt/warehouse-repo config core.sshCommand \
  'ssh -i /root/.ssh/warehouse_github_deploy -o IdentitiesOnly=yes'
```

## 更新

确认 GitHub CI 全部通过后执行：

```bash
cd /opt/warehouse-repo
bash scripts/server-update.sh
```

脚本会依次检查服务器仓库、备份并校验 MySQL、快进拉取 `main`、构建镜像、执行显式数据库迁移、只重建 app/nginx，并等待健康检查成功。MySQL 容器不会被重建。

## 回滚应用

从更新输出或 `/opt/warehouse-backups/last-deploy.env` 取得 `OLD_SHA`：

```bash
cd /opt/warehouse-repo
bash scripts/server-rollback.sh <OLD_SHA>
```

数据库迁移必须保持向后兼容，因此普通应用回滚不恢复数据库。若确认必须恢复数据库，应停止服务并基于对应备份制定单独恢复步骤，不能直接覆盖运行中的生产库。
