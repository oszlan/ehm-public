# 部署与运维 / Deployment

本文件只覆盖「把系统跑起来、跑稳、能回滚」的最小必要内容。业务规则、数据模型与接口清单不在公开仓库范围内。

本文档只描述通用部署方式，任何环境相关的地址、账号、口令都不应写进仓库。

## 1. 架构

```text
          ┌────────────┐
 浏览器 ──│   Nginx    │── /admin/  静态（Vue 后台构建产物）
 移动端 ──│  (TLS 终止)│── /m/      静态（uni-app H5 构建产物）
          │            │── /api/   反向代理到 api:3000
          └─────┬──────┘
                │
          ┌─────▼─────┐      ┌────────┐      ┌────────┐
          │  API      │─────▶│ MySQL 8│      │ MinIO  │
          │ NestJS    │─────▶│        │      │ 附件   │
          └─────┬─────┘      └────────┘      └────────┘
                │
          ┌─────▼─────┐
          │  Redis 7  │  限流 / 令牌 / 编号 / 会话
          └───────────┘
```

- API 启动时执行 `prisma migrate deploy`，迁移随镜像发布，禁止手工改线上表。
- 附件默认存 MinIO；单机小规模部署可退化为本地磁盘卷（`SINGLE_NODE_MODE=true`）。
- Redis 不可用时降级为进程内实现，仅适用于单实例；多实例必须配置 Redis。

## 2. 环境变量

模板见 `deploy/.env.example`，复制为 `deploy/.env` 后修改，**不要提交到仓库**。

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | MySQL 连接串，含 `charset=utf8mb4` 与连接池参数 |
| `JWT_SECRET` | ≥32 字符随机串，泄露等于会话可伪造 |
| `INITIAL_PASSWORD` | 种子账号初始口令，必须满足口令策略；首登强制改密 |
| `REDIS_URL` | 生产必填；缺失时退化为内存模式 |
| `MINIO_*` | 附件存储；生产必须配置 |
| `CORS_ORIGINS` | 显式列出后台/移动端来源域名，逗号分隔，禁止 `*`；生产模式必填 |
| `APP_VERSION` | 版本号，生产模式必填（由发布流水线注入，禁止回退为 dev） |
| `SWAGGER_ENABLED` | 生产设 `false` |
| `SMS_DEV_CODE` | 生产必须 `false`，否则验证码回显 |
| `SEED_ON_BOOT` | 仅首次可 `true`，灌完立即改回 `false` |
| `SOD_ENFORCE` | 职责分离开关，生产默认 `true`（制单≠复核，申请≠审批） |

`JWT_SECRET`、数据库口令、MinIO 密钥建议用 `openssl rand -base64 48` 生成，并交由密钥管理工具保管。

## 3. 首次部署

```bash
cp deploy/.env.example deploy/.env
# 修改口令、密钥、域名、CORS_ORIGINS
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.yml ps
curl -s http://127.0.0.1/api/v1/health
```

健康检查返回 `status=UP`、`db=true` 即视为就绪。首次如需演示数据，临时设 `SEED_ON_BOOT=true` 重启一次 API，灌完改回 `false` 再重启。

## 4. TLS 与域名

- 用 `deploy/nginx.tls.conf` 替换默认配置，证书建议由 certbot 或云负载均衡托管。
- HTTP 强制跳转 HTTPS；Cookie 与令牌只走 HTTPS。
- 对外只暴露 80/443，MySQL / Redis / MinIO 控制台不映射公网端口。

## 5. 数据与备份

```bash
docker compose -f deploy/docker-compose.yml exec -T mysql \
  sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --databases "$MYSQL_DATABASE"' \
  > backup-$(date +%Y%m%d).sql
```

- 建议每日全量 + binlog 增量，保留 14 天以上，异地存一份。
- 附件目录（MinIO 数据卷）与数据库备份同批次执行，恢复时保持时间点一致。
- 每季度做一次恢复演练：空环境恢复备份 → 健康检查 → 关键页面抽查。

## 6. 升级

```bash
git fetch && git checkout <tag>
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f api   # 观察迁移与启动日志
```

迁移只做向前兼容的增量变更；回滚镜像前先确认没有依赖新表结构的数据写入。

## 7. 安全基线

- 关闭 Swagger、验证码回显、演示账号提示（`SWAGGER_ENABLED=false`、`SMS_DEV_CODE=false`、`DEMO_ACCOUNTS=false`）。
- 登录与短信接口限流保持默认值，不要为压测方便放宽后忘记改回。
- 所有写操作写审计日志，审计表只增不改。
- 定期轮换 `JWT_SECRET` 与数据库口令；人员离场当天回收账号。
- 反向代理层补齐安全响应头（HSTS、X-Content-Type-Options、Referrer-Policy）。

## 8. 常见问题

| 现象 | 排查 |
|---|---|
| 健康检查 `db=false` | `DATABASE_URL` 可达性、MySQL 用户权限、字符集是否 utf8mb4 |
| 登录报"尝试过于频繁" | 命中登录限流（`RATE_LIMIT_LOGIN`），确认不是攻击后清理计数 |
| 附件上传 403 | MinIO 桶策略或签名有效期 `DOWNLOAD_SIGN_TTL` |
| 页面白屏但接口正常 | 静态资源基路径与 Nginx `try_files` 配置 |
| 首次登录一直要求改密 | 账号 `must_change_pwd=1`，改密后自动登录 |
