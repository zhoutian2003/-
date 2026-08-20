# Docker 部署说明

适用于 Ubuntu 22.04 服务器。部署结构：

```text
公网 80 -> Nginx 容器 -> Node.js 应用容器 -> MySQL 容器
```

## 1. 安装 Docker

如果服务器镜像已经预装 Docker，可以跳过安装，先检查：

```bash
docker --version
docker compose version
```

未安装时执行：

```bash
apt update
apt install -y ca-certificates curl gnupg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

## 2. 上传项目

把项目目录上传到服务器，例如：

```bash
mkdir -p /opt/warehouse
```

上传完成后进入目录：

```bash
cd /opt/warehouse
```

## 3. 创建环境变量

```bash
cp .env.example .env
nano .env
```

把 `.env` 里的演示密码和所有 `change_this...` 改成正式密码。`MYSQL_ROOT_PASSWORD` 默认示例值 `123456` 仅供本地作品集演示，它是容器内 MySQL 密码，不需要记给日常用户；`BOSS_PASSWORD` 等是系统登录账号密码。生产部署不要继续使用演示密码。

当前如果先用 `http://服务器公网IP/` 访问，保持 `COOKIE_SECURE=false`。以后配置 HTTPS 域名后，再改为 `COOKIE_SECURE=true`。

## 4. 启动

```bash
docker compose up -d --build
```

查看状态：

```bash
docker compose ps
docker compose logs -f app
```

浏览器访问服务器公网 IP 即可：

```text
http://服务器公网IP/
```

## 5. 更新应用

推荐使用私有 GitHub Deploy Key，完整配置、备份、迁移、验证和回滚步骤见 `docs/server-update.md`。配置完成后执行：

```bash
cd /opt/warehouse-repo
bash scripts/server-update.sh
```

脚本固定使用 Compose 项目名 `warehouse`，继续复用 `warehouse_mysql_data`，且不会重建 MySQL 容器。

## 6. 安全组

阿里云安全组建议只开放：

- 22：SSH
- 80：HTTP
- 443：以后配置 HTTPS 时使用

不要向公网开放 3001 或 3306。
