# 开发环境 Flyway 演示种子数据迁移说明

## 1. 变更原因

自 PR-A0 起，演示种子脚本 `V2__seed_demo_data.sql` 已从生产核心迁移目录：

- 原路径：`apps/server/stownest-domain/src/main/resources/db/migration/V2__seed_demo_data.sql`
- 新路径：`apps/server/stownest-domain/src/main/resources/db/devdata/V2__seed_demo_data.sql`

此调整配合 Spring Boot 多环境配置生效：

- **`dev` 环境**（默认激活 `spring.profiles.default: dev`，见 `application-dev.yml`）：`spring.flyway.locations` 为 `classpath:db/migration,classpath:db/devdata`，本地开发仍开箱即用，自动注入 `demo / mom / dad` 演示账号与样例空间数据。
- **`prod` 环境**（`application-prod.yml`）：`spring.flyway.locations` 仅包含 `classpath:db/migration`，绝对不会向生产库写入默认演示账号与测试数据。

## 2. 已有本地 Docker PostgreSQL 数据卷的处理方式

如果你的本地 Docker PostgreSQL 数据卷在本次变更之前已经执行过旧位置的 `V2__seed_demo_data.sql`，可按以下两种方式之一处理：

### 方案 A：重建本地数据卷（推荐，最干净）

在仓库根目录执行（会清空本地 Postgres/Redis/S3 数据卷并重新初始化）：

```bash
docker compose down -v
docker compose up -d postgres redis s3
```

随后重新启动后端（默认 `dev` profile），Flyway 会依次执行 `db/migration/V1...`、`db/devdata/V2__seed_demo_data.sql` 以及后续 `V3...` 迁移。

### 方案 B：保留现有本地数据继续使用

因为 `V2__seed_demo_data.sql` 的版本号（`2`）、文件名与文件内容（SHA-256 / CRC32 校验和）均未改动，且 `application-dev.yml` 已配置 `classpath:db/devdata`，在保持 `dev` profile 启动时，Flyway 读取到的 `version = 2` 校验和与 `flyway_schema_history` 中的历史记录保持一致，通常可直接通过校验并继续执行后续迁移。

若你的本地库因历史调试出现 `flyway_schema_history` 记录偏差（例如曾手动修改过 V2 或切换过 profile），请先检查迁移记录：

```sql
SELECT installed_rank, version, description, script, checksum, success
FROM flyway_schema_history
ORDER BY installed_rank;
```

- 如本地仍需保留演示数据且仅 checksum/状态异常，可在确认数据完整后执行 Flyway repair（或确保仅在 `dev` profile 下对齐 `db/devdata/V2__seed_demo_data.sql`）：
  ```bash
  cd apps/server
  ./mvnw -pl stownest-api flyway:repair
  ```
- **注意**：切勿在已存在 V2 历史记录的本地演示库上直接以 `prod` profile 启动（否则 Flyway 会提示本地库包含未在 `db/migration` 声明的已应用迁移 `V2`）；生产环境请始终使用全新空库配合 `--spring.profiles.active=prod`。
