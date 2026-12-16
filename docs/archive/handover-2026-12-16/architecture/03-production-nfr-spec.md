# StowNest（屋企 3D 收纳）生产环境非功能需求规格书

> 编制角色：屋企3D收纳-资深架构师  
> 版本与日期：V1.1（2026-12-09，按项目负责人 M0 最终拍板 `DEC-01 ~ DEC-05` 修订）  
> 基线依据：`docker-compose.yml`、`application.yml`、`SaTokenWebConfig.java`、`MediaController.java`、`TelemetryController.java`、`docs/05-observability.md`  
> 锁定部署与端形态：**全自建 Docker Compose（含 RustFS）** + **独立 Android App（API 29+，后续扩展 iOS）** + **独立 Java 后端**

---

## 1. 服务等级（SLA）、性能与容量指标基线

### 1.1 可用性与容灾目标（全自建 Docker Compose 生产基线）
| 指标项 | 一期（内测 ~ 初期上线） | 成长阶段（跨机高可用扩展） | 备注 |
| :--- | :--- | :--- | :--- |
| **API 核心服务可用性** | `>= 99.5%`（月度不可用 `< 3.6h`） | `>= 99.9%`（月度不可用 `< 43.8m`） | 不含提前公告的维护窗口；AI 识物允许降级为手工入库 |
| **数据恢复点目标（RPO）** | `<= 5~15 分钟`（WAL 连续归档 + Redis AOF `everysec`） | `<= 5 分钟`（主从流复制 + 异机实时镜像） | 业务库 `stownest` 与 RustFS 照片适用；SkyWalking 监控库可容忍丢 24h |
| **数据恢复时间目标（RTO）** | `<= 45 分钟`（本机快照/Compose 重建） | `<= 20 分钟`（热备切换） | 依托标准 `pg-restore-verify.sh` 常态化校验保障真实可用 |

### 1.2 端到端性能延迟预算（P95 / P99）
| 链路 / 场景 | P95 目标 | P99 红线 | 测量口径 |
| :--- | :--- | :--- | :--- |
| **常规读写 REST API**（`take/return/create/me`） | `<= 120 ms` | `<= 300 ms` | Spring Boot `http_server_requests` |
| **整屋快照拉取**（`/snapshot`，30 柜 / 500 物品） | `<= 250 ms` | `<= 600 ms` | 配合 `If-None-Match` 304 命中时 `< 40 ms` |
| **混合语义寻物**（`/items/search`，含 Embedding 调用） | `<= 450 ms` | `<= 900 ms` | 关键词首屏 `< 120 ms`，DB ANN 查询 `< 35 ms` |
| **AI 拍照识物**（`/ai/photo-scan`） | `<= 3.5 s` | `<= 8.0 s` | 含客户端图片压缩上传，超时兜底 `10 s` 返回提示 |
| **SSE 实时同步到达延迟** | `<= 500 ms` | `<= 1.5 s` | 成员提交变更到同屋企在线端收到 `item-changed` |
| **Android 10+ 3D 首屏渲染 & 交互帧耗时** | 首屏 `< 1.2 s`；`frameMs <= 16.6 ms` | `frameMs <= 33 ms`（稳 30fps+） | `stownest_frontend_frame_ms` 与 Draw Calls `<= 35` |

### 1.3 资源配额与防滥用限制（锁定 M0 限流基线）
- **AI 识物限流框架基线（`DEC-02`）**：单屋企 `householdId` 默认 **`10 次 / 分钟`、`100 次 / 日`**，单用户 `userId` **`5 次 / 分钟`**（Redis 令牌桶 + 配置中心/环境变量外部化，不阻塞 M1 开发，后续对接选定供应商后按预算平滑调参）。
- 单账号最多所属屋企数：`20` 个（防止恶意加群膨胀快照与角色缓存）；
- 单屋企上限：`20` 房间、`100` 家具、`400` 储物格、`3,000` 物品；
- 单张照片直传体积上限：`10 MB`（移动端上传前强制压缩至长边 `<= 1280px`、JPEG 质量 `0.8`，实际体积通常 `< 500 KB`）；
- 请求体全局上限：普通 API `1 MB`、Telemetry 接口 `4 KB`。

---

## 2. 生产安全基线与全自建反向代理收敛

| 风险点 | 当前基线状态（实测隐患） | 全自建 Docker Compose 生产强制标准 |
| :--- | :--- | :--- |
| **Grafana 匿名管理员** | `docker-compose.yml` L131-132 开启 `GF_AUTH_ANONYMOUS_ENABLED=true` 且 `ORG_ROLE=Admin` | **强制关闭匿名登录**（`GF_AUTH_ANONYMOUS_ENABLED=false`），注入强随机 `GF_SECURITY_ADMIN_PASSWORD`；Compose 端口仅绑 `127.0.0.1:3000:3000`，仅通过 SSH 隧道 / WireGuard VPN / 零信任反代访问。 |
| **SkyWalking UI & Prometheus** | 直接宿主机端口 `8088`、`9091` 无认证暴露 | **严禁暴露公网**；Compose 仅绑 `127.0.0.1:8088:8080` 与 `127.0.0.1:9091:9090`，内部通过 Docker 网络互通。 |
| **Spring Boot Actuator** | `application.yml` L47-50 在业务端口 `8080` 暴露 `health,info,metrics,prometheus` 且 `health.show-details: always` | 启用独立管理端口 `management.server.port: 9081`（仅监听 Docker 内部监控网络，不对外暴露）；公网仅开放轻量探针 `/api/v1/health`；`show-details: when_authorized`。 |
| **Swagger UI / OpenAPI** | `application.yml` L37-41 与 `SaTokenWebConfig.java` L46-48 无条件开放 `/swagger-ui/**` 与 `/v3/api-docs/**` | `application-prod.yml` 强制设置 `springdoc.api-docs.enabled=false` 与 `springdoc.swagger-ui.enabled=false`，防止接口与字段结构暴露。 |
| **Telemetry 客户端遥测** | `SaTokenWebConfig.java` L45 免登录放行 `/api/v1/telemetry/frontend`，无大小和标签白名单保护 | 1) 已登录态附带 Sa-Token；2) `errorKind` 严格枚举白名单；3) Redis 按 IP 限流 `30 req/min` + Nginx `client_max_body_size 4k;`；4) `/browser/` 仅允许 `POST /browser/perfData` 与 `POST /browser/errorLog` 转发至 OAP `:12800`，屏蔽其余 OAP 管理端点。 |
| **CORS 跨域白名单** | `SaTokenWebConfig.java` L21-26 硬编码放行 `http://localhost:*` 与 `http://127.0.0.1:*` | 通过 `stownest.cors.allowed-origin-patterns` 外部化注入：**`prod` 仅允许 `capacitor://localhost`（iOS）、`https://localhost`（Capacitor Android `androidScheme: 'https'`）及官方前端域名**。 |
| **HTTPS / TLS 传输加密** | 本地 HTTP `8080` / `5173` / `9000` 明文传输 | 前置自建 Nginx / Caddy 网关强制 **HTTPS（TLS 1.2+ / 1.3）**，HTTP 80 仅 301 重定向至 HTTPS；Android 10+（API 29+）配置 `network_security_config.xml` 全局禁明文 HTTP（`cleartextTrafficPermitted="false"`）。 |
| **默认密码与密钥硬编码** | `application.yml` 与 `docker-compose.yml` 包含 `stownest_dev_pwd`、`stownest_minio_pwd` 默认值 | `application-prod.yml` 与 `deploy/docker-compose.prod.yml` **严禁为 DB/Redis/RustFS/AI Key 提供默认值**，统一使用 `${ENV_VAR:?必须注入}` 强制 Fail-Fast；宿主机 `.env.prod` 权限锁定 `0600 root:root`，关键密钥由 GitHub Environments Secrets / 密钥保险库注入，执行 **90 天轮换**。 |
| **RustFS 照片隐私与端口** | `docker-compose.yml` 直接暴露 `9000/9001`；`MediaController.java` L106 直接拼接 `publicUrl` | **禁止将 `stownest-media` Bucket 设为匿名可读**；关闭或仅 `127.0.0.1` 绑定 RustFS `9001` 控制台；`9000` API 仅通过 TLS 网关对外提供带 AWS SigV4 签名的上传/读取（服务端校验 `householdId` 后签发 15 分钟有效 Presigned GET URL）。 |

### 2.1 全自建 Nginx（或 Caddy）HTTPS/TLS 反向代理规范蓝图

全自建 Compose 栈由前置 `nginx`（或自动续期证书的 `caddy`）容器统一承接公网 `443` 流量，`stownest-api` 与 `rustfs` 不直接暴露宿主机公网端口。以下为生产 Nginx 核心配置规范：

```nginx
# deploy/nginx/stownest.conf（关键路由与安全配置基线）
server {
    listen 443 ssl http2;
    server_name api.stownest.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_session_cache   shared:SSL:10m;
    server_tokens       off;

    # 全局安全响应头
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;

    client_max_body_size 1m;

    # 1. SSE 家庭实时事件流（强制关闭缓冲与开启长读超时）
    location ~ ^/api/v1/households/[0-9]+/events$ {
        proxy_pass http://stownest-api:8080;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding on;
        proxy_read_timeout 1860s;
        proxy_send_timeout 1860s;
        add_header X-Accel-Buffering no;
    }

    # 2. 前端 3D RUM 遥测限流与包体截断
    location = /api/v1/telemetry/frontend {
        client_max_body_size 4k;
        limit_req zone=telemetry_limit burst=10 nodelay;
        proxy_pass http://stownest-api:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    # 3. SkyWalking Browser RUM 上报（仅放行 perfData / errorLog 两条 POST 路径）
    location ~ ^/browser/(perfData|errorLog)$ {
        limit_except POST { deny all; }
        client_max_body_size 32k;
        limit_req zone=telemetry_limit burst=20 nodelay;
        proxy_pass http://skywalking-oap:12800;
        proxy_set_header Host $host;
    }

    # 4. 常规业务 API（透传 sw8 Trace 头）
    location /api/ {
        proxy_pass http://stownest-api:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}

# 5. 自建 RustFS 独立 HTTPS 媒体代理（保障 AWS SigV4 Host 与路径签名一致性）
server {
    listen 443 ssl http2;
    server_name media.stownest.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    server_tokens       off;
    client_max_body_size 12m;

    location / {
        proxy_pass http://s3:9000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_buffering off;
    }
}
```

---

## 3. 全自建数据层持久化、备份容灾与 RustFS 孤儿图片清理

> **全自建零单点硬原则**：所有 Docker 持久化卷必须挂载在独立宿主机数据盘（推荐 LVM/RAID1 或单独云块存储卷 `/data/stownest/*`），且**所有定时备份必须同步一份至异机/异地冷备节点**，严禁仅依赖同机同盘卷充当“备份”。

### 3.1 自建 PostgreSQL 17（`pgvector + pg_trgm`）备份、WAL 归档与验证体系

1. **容器生产调优（`deploy/postgres/postgresql.conf`）**：
   - 启用 WAL 连续归档：`wal_level = replica`、`archive_mode = on`、`archive_timeout = 300`（即使低写入期最多 5 分钟切换归档一次，确保 `RPO <= 5~15 分钟`）、`archive_command = 'test ! -f /backups/pg_wal/%f && cp %p /backups/pg_wal/%f'`；
   - 匹配 Java 21 虚拟线程的连接池约束：PG `max_connections = 150`，`stownest-api` HikariCP `maximum-pool-size = 24`、`connection-timeout = 3000ms`、`leak-detection-threshold = 10000ms`，避免虚拟线程高并发打满数据库连接数；
   - 启用 `shared_buffers`（宿主机可用内存的 25%）与 `maintenance_work_mem = 512MB`（加速 `idx_items_embedding_hnsw` 构建）。
2. **多级定时备份与异机同步策略**：
   - **每日逻辑全备（03:00）**：`scripts/ops/pg-backup.sh` 执行 `docker exec stownest-postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6`，校验非空及校验和后加密（`age` / `gpg`）并同步至异机备份目录；
   - **每周物理基线（周日 02:30）**：`pg_basebackup -D ... -Ft -z -Xs -P`，结合连续 `/backups/pg_wal` 实现任意秒级 PITR 时间点恢复；
   - **保留周期**：每日逻辑备份与 WAL 保留 **`14 天`**，每周物理/逻辑基线保留 **`8 周`**，每月 1 日基线保留 **`6 个月`**。
3. **一键备份与一键恢复验证脚本规范（`scripts/ops/pg-restore-verify.sh`）**：
   - **触发频率**：每日凌晨备份完成后自动执行一次（或每周强校验 + 每次发版前强制手动触发）；
   - **自动化验证闭环**：
     1. 自动选取最新的加密 `pg_dump` 归档（支持传入指定日期或 PITR 目标时间），解密至临时目录；
     2. 启动一次性隔离验证容器 `pgvector/pgvector:pg17`（随机不冲突端口、挂载 `tmpfs` 或临时卷，不干扰生产库）；
     3. 执行 `pg_restore --exit-on-error --no-owner` 还原全库；
     4. 运行 SQL 断言校验：`SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pg_trgm')`、`SELECT count(*) FROM flyway_schema_history WHERE success = false`（必须为 0）、核验核心表（`users`、`households`、`items`）非空及 `idx_items_embedding_hnsw` 索引就绪；
     5. 向 Prometheus Node Exporter `textfile_collector` 写入原子指标 `stownest_pg_backup_verify_success{env="prod"} 1` 与 `stownest_pg_backup_last_success_timestamp <epoch>`（失败则写 `0` 并立刻触发 P1 告警）；
     6. `trap` 确保无论成功失败均彻底销毁临时验证容器与解密临时文件。

### 3.2 自建 Redis 7 持久化备份与主从/哨兵演进预案

1. **自建容器安全与持久化规范（`deploy/redis/redis.conf`）**：
   - 安全加固：`requirepass ${REDIS_PASSWORD}`、禁用危险命令（`rename-command FLUSHALL ""`、`FLUSHDB ""`、`CONFIG ""`、`KEYS ""`、`SHUTDOWN` 改名或内网限制）；
   - 混合持久化：`appendonly yes`、`appendfsync everysec`、`aof-use-rdb-preamble yes`，并保留 RDB 快照点（`save 900 1`、`save 300 100`）；
   - 内存治理：显式设定 `maxmemory`（不超过宿主机分配上限的 70%）与 `maxmemory-policy volatile-lru`（确保角色缓存 `stownest:hm:role:*`、限流键均带 TTL 可安全淘汰，Sa-Token 会话长 TTL 受控）。
2. **定时备份方案（`scripts/ops/redis-backup.sh`）**：
   - 每日 03:20 触发 `redis-cli --no-auth-warning -a "$REDIS_PASSWORD" BGSAVE` 并轮询 `LASTSAVE` 完成后，打包宿主机卷内的 `dump.rdb` 与 `appendonlydir/` 同步至异机备份，保留 `14 天`。
3. **主从与哨兵（Sentinel）两阶段高可用预案**：
   - **阶段 A（一期上线，单机自建 Compose）**：单节点 `redis:7-alpine` + AOF/RDB 持久化 + `restart: unless-stopped` + 定时异机备份；`stownest:hm:role:*` 自带 DB 回源能力，重启恢复窗口仅数秒。
   - **阶段 B（跨机高可用切换，预留 Compose Profile）**：在 `deploy/docker-compose.redis-ha.yml` 预置 **1 主 + 1 从 + 3 Sentinel 哨兵节点**（跨 2~3 台宿主机部署），`application-prod.yml` 提前预留 `spring.data.redis.sentinel.master` 与 `nodes` 环境变量开关，切换时**业务代码零修改**。

### 3.3 自建 RustFS 持久化卷备份、自动建桶与三段式孤儿图片清理

1. **自建 RustFS 生产运行基线**：
   - **固定不可变镜像**：`compose` 中禁止使用 `rustfs/rustfs:latest`，必须锁定经测试验证的稳定版本 Tag/Digest；
   - **内外网 URL 与 AWS SigV4 签名一致性（关键架构细节）**：
     - RustFS 预签名 PUT/GET URL 中的 AWS SigV4 签名会把 **`Host` 请求头纳入加密摘要**；
     - 若后端在内网连 `http://s3:9000` 签发 URL，而移动端在外网访问 `https://media.stownest.example.com`，直接签名会导致 `SignatureDoesNotMatch` 403 失败！
     - **解决规范**：在 `S3StorageConfig` 中拆分两个 Bean——`S3Client` 连接内网端点 `http://s3:9000`（用于后端启动建桶、`CopyObject` 转正与删孤儿对象）；`S3Presigner` 显式设置 `.endpointOverride(URI.create(publicBaseUrl))`（即 `https://media.stownest.example.com`），配合 Nginx 透传 `proxy_set_header Host $http_host;` 与 `pathStyleAccessEnabled(true)`，确保外网直传/读取验签 100% 通过。
2. **启动自动建桶（`S3BucketInitializer`）**：
   - 后端启动通过 `ApplicationRunner` 调用内网 `S3Client.headBucket("stownest-media")`，若不存在自动执行 `createBucket`；同时强制设为**私有读写权限（Block Public Access / 禁用匿名 List 与 Get）**，并下发 `tmp/` 前缀 24 小时过期 Lifecycle 规则（同时记录配置结果日志与监控状态，不阻塞无 S3 场景的只读接口）。
3. **持久化卷异机同步备份（`scripts/ops/rustfs-backup.sh`）**：
   - 为避免直接对热写入中的 RustFS 存储块文件做 `tar/cp` 导致元数据撕裂，采用 S3 协议增量同步：通过独立备份容器/CLI（`rclone sync` 或 `mc mirror --preserve`）连接内网 `http://s3:9000`，将 `stownest-media/confirmed/` 定时增量镜像至异机冷备磁盘或备用 RustFS 实例（保留对象版本/防误删同步宽限期），执行结果写入 Prometheus 指标 `stownest_s3_backup_last_success_timestamp`。
4. **三段式孤儿图片清理闭环（含 RustFS Lifecycle 兼容双保险）**：
   - **阶段 1（临时态隔离与 24h 自动回收）**：所有客户端直传预签名限定写入 `tmp/households/{householdId}/{yyyyMMdd}/{uuid}.{ext}`；除配置 S3 Bucket Lifecycle 规则 `24h` 过期外，后端增加 **Java 兜底定时清理任务**（每日 03:40 扫描 `tmp/` 下 `LastModified < NOW() - 24h` 的未认领对象并批量删除），彻底免疫不同 RustFS 版本对 Lifecycle XML 支持差异。
   - **阶段 2（确认转正与引用台账 `media_assets`）**：物品入库或更换照片引用 `objectKey` 时，后端校验 `householdId` 归属后调用 `S3Client.copyObject` 将文件转正至 `confirmed/households/{householdId}/{yyyyMM}/{uuid}.{ext}` 并清理 `tmp/` 源，同时在 PostgreSQL `media_assets` 表记为 `ACTIVE`（关联 `ref_item_id`）。
   - **阶段 3（72h 宽限期异步清理与月度巡检）**：删除物品、换图或解散屋企时，仅将 `media_assets.status` 置为 `DELETED` 并记录 `deleted_at`（不阻塞 HTTP 请求）；每日 04:00 定时任务（带 Redis 分布式锁）批量调用 S3 `DeleteObjects` 删除已超过 `72 小时` 宽限期的 `DELETED` 对象，兼容 WAL PITR 回档恢复窗口。

---

## 4. 全自建可观测性栈隔离、告警增补与集中式日志

### 4.1 SkyWalking OAP 独立自建存储节点、TTL 与采样策略
- **物理存储彻底隔离（纠正本地 Compose 共享隐患）**：
  - 将可观测性栈从业务 Compose 中拆分至独立编排文件 `deploy/docker-compose.monitoring.yml`（可运行于独立监控主机，或同机独立资源限额与独立磁盘挂载 `/data/stownest/monitoring/*`）；
  - SkyWalking OAP **严禁继续共用业务 `stownest-postgres` 实例**！推荐选用 SkyWalking 原生自建时序存储 **`apache/skywalking-banyandb` 独立容器**（低内存、零额外 PG VACUUM 负担）或独立的监控专用 `postgres-monitoring` 容器。
- **TTL 与采样基线**：
  - Trace 明细、Browser 错误日志、TopN：`3 天`（首期）/ `7 天`（上限）；分钟级 Metrics：`7 天`；小时/天级 Metrics：`30 天`。
  - Java Agent（`stownest-api`）：设置 `agent.sample_n_per_3_secs=60`（稳态限流采样 + 报错/慢接口重点关注），控制容器内存与 CPU 额外消耗 `< 3%`；前端 `skywalking-client-js` 全量采集报错与 Three.js 异常，Web Vitals 首期 `100%` 采集（DAU > 1 万后调至 `20%`）。

### 4.2 Prometheus Alertmanager 生产告警规则（含全自建运维与备份指标）

在延续 API（`StowNestApiDown`、`StowNestApiHigh5xxRate`、`StowNestApiLatencyP95High`）、基础组件（`StowNestS3Down`、`StowNestPostgresDown`、`StowNestRedisDownOrMemoryHigh`）、安全（`StowNestRbacAttackSpike`）、AI 与 3D RUM（`StowNestAiScanSlowOrFailing`、`StowNestFrontend3DFrameLag`、`StowNestWebGlContextLostSpike`）规则的基础上，针对全自建架构**新增以下必需告警规则**（落盘 `monitoring/prometheus/rules/stownest-alerts.yml`）：

```yaml
  - name: stownest-selfhosted-ops
    rules:
      - alert: StowNestPgBackupStaleOrFailed
        expr: (time() - stownest_pg_backup_last_success_timestamp) > 93600 or stownest_pg_backup_verify_success == 0
        for: 5m
        labels: { severity: P1 }
        annotations:
          summary: "PostgreSQL 每日备份或恢复校验失败/超时 (>26h)"

      - alert: StowNestS3BackupStale
        expr: (time() - stownest_s3_backup_last_success_timestamp) > 93600
        for: 10m
        labels: { severity: P2 }
        annotations:
          summary: "RustFS 媒体库异机增量备份超过 26 小时未成功"

      - alert: StowNestHostDiskUsageHigh
        expr: (1 - (node_filesystem_avail_bytes{mountpoint=~"/|/data.*"} / node_filesystem_size_bytes{mountpoint=~"/|/data.*"})) > 0.85
        for: 5m
        labels: { severity: P1 }
        annotations:
          summary: "全自建宿主机磁盘使用率超过 85% ({{ $labels.mountpoint }})"

      - alert: StowNestAiRateLimitSpike
        expr: increase(stownest_ai_rate_limited_total[5m]) > 20
        for: 2m
        labels: { severity: P2 }
        annotations:
          summary: "5分钟内 AI 识物触发 429 限流超过 20 次，请评估配额或异常刷量"
```

### 4.3 全自建集中式日志方案：**Grafana Loki + Grafana Alloy**
- **架构选择**：在 `deploy/docker-compose.monitoring.yml` 中全部自建部署 **Grafana Alloy**（替代已停止新特性演进的 Promtail，采集 Docker 容器日志及宿主机 Nginx 访问日志）+ **Grafana Loki**（单节点模式，索引与 Chunk 落盘宿主机 `/data/stownest/loki` 或专属 RustFS 内部 Bucket `stownest-logs`，保留 **`30 天`**，安全审计流保留 **`180 天`**）。
- **日志格式与联动**：`logback-spring.xml` 按 `<springProfile name="!dev">` 输出结构化 JSON，携带 `traceId`（SkyWalking `[%tid]`）、`userId`、`householdId`、`deviceType`；严禁打印明文密码、Bearer Token、手机号、完整邀请码、S3 预签名凭证与 AI API Key；实现 Grafana 面板 **Metrics → Loki Logs → SkyWalking Trace** 零跳转三联动排查。
