# StowNest（屋企 3D 收纳）DevOps 资料清单与 CI/CD 技术路线

> 编制角色：屋企3D收纳-资深架构师  
> 版本与日期：V1.1（2026-12-09，按项目负责人 M0 最终拍板 `DEC-01 ~ DEC-05` & `ORG-01` 修订）  
> 基线依据：仓库现状盘点（Wave 0 正在 `master` 建基线、Maven `3.9.6` 未入 PATH、Java 21 编译目标 / JDK 25、Node `v24.12.0`、pnpm `11.28.5`、`ANDROID_HOME` 未配置）  
> 锁定部署与端形态：**全自建 Docker Compose（含 RustFS）** + **独立 Android 10 (API 29)+ App（先发签名内测 APK，后续扩展 iOS）** + **独立 Java 后端**

---

## 1. DevOps 工程资料交付清单与多环境基线

### 1.1 全量 DevOps 交付文件矩阵
| 文件路径 | 用途与核心规范 | 所属里程碑 |
| :--- | :--- | :--- |
| `.editorconfig` | 统一全仓 UTF-8、2 空格（TS/Vue/YAML/JSON）/ 4 空格（Java/XML）及 LF 换行 | 基线建库后首批 |
| `.gitattributes` | **关键修复**：强制 `*.sh`, `mvnw`, `*.sql`, `*.yml`, `*.ts`, `*.vue` 使用 `eol=lf`，仅 `*.cmd`/`*.ps1` 用 `crlf`，防止 Windows CRLF 破坏 Linux CI 中 `./mvnw` 与运维脚本 | 基线建库后首批 |
| `.gitignore`（升级版） | **关键修复**：当前第 18 行整目录忽略 `apps/mobile/android/`。执行 `pnpm cap:add:android` 生成图标、权限清单、网络加密配置与 Gradle 签名构建文件后，**必须将 `apps/mobile/android/` 纳入 Git 管控**，改为仅忽略 `android/.gradle/`、`android/app/build/`、`android/local.properties`、`*.keystore`、`*.jks` | Android 工程接入时 |
| `.github/CODEOWNERS`、`pull_request_template.md` | 按模块自动分配 Reviewer，PR 强制核查 `AiSpiIsolation`、乐观锁、`minSdk=29` 与测试通过项 | 基线建库后首批 |
| `apps/server/mvnw`、`mvnw.cmd`、`.mvn/wrapper/maven-wrapper.properties` | **Maven Wrapper**：锁定 `apache-maven-3.9.9`，消除本机 Maven 未入 PATH 及 CI 环境差异 | 首批 DevOps PR |
| `apps/server/Dockerfile` + `.dockerignore` | 多阶段构建（Temurin 21 JDK → Temurin 21 JRE Alpine，非 root 用户运行，内建可选 SkyWalking Java Agent `9.8.0` 挂载与 `:9081` 健康探针） | 首批 DevOps PR |
| `apps/mobile/Dockerfile` + `apps/mobile/nginx.conf` + `.dockerignore` | Web 预览/内测静态镜像：Node 22 + pnpm 编译 `dist/` → Nginx 1.27 Alpine 非 root | 首批 DevOps PR |
| `apps/server/stownest-api/src/main/resources/application-{dev,staging,prod}.yml` | Spring 多环境 Profile 配置拆分（详见 1.3 节） | 首批 DevOps PR |
| `apps/mobile/.env.{development,staging,production}` | Vite 多环境构建变量（API 域名、SkyWalking Collector 地址、`VITE_USE_MOCK=false`） | 首批 DevOps PR |
| `deploy/docker-compose.prod.yml` | **全自建核心生产编排**（固定镜像版本：`nginx`、`stownest-api`、`postgres:17`、`redis:7`、`rustfs`；关闭匿名与公网管理口） | Staging 上线前 |
| `deploy/docker-compose.monitoring.yml` | **全自建独立监控编排**（`skywalking-oap` + 独立自建 `banyandb`/监控库 + `skywalking-ui` + `prometheus` + `alertmanager` + `grafana` + `loki` + `alloy` + `exporters`） | Staging 上线前 |
| `deploy/nginx/stownest.conf` | 全自建 HTTPS/TLS 反向代理、SSE `proxy_buffering off` 长连接路由、RustFS 媒体域名代理与 `/browser` 限流转发 | Staging 上线前 |
| `deploy/postgres/postgresql.conf`、`deploy/redis/redis.conf` | 自建 PG17 WAL 归档参数与自建 Redis7 AOF/RDB/密码/高危命令禁用配置 | Staging 上线前 |
| `scripts/ops/pg-backup.sh`、`pg-restore-verify.sh`、`redis-backup.sh`、`rustfs-backup.sh` | 全自建数据层每日热备、异机同步与自动起临时容器恢复验证脚本（输出 Prometheus 指标） | Staging 上线前 |
| `.github/workflows/*.yml` | 5 条自动化 CI/CD 流水线（详见第 2 节） | 分阶段上线 |

### 1.2 前后端容器镜像与全自建 Compose 规范要点

#### A. 后端 `apps/server/Dockerfile` 设计标准
1. **两阶段分层缓存构建**：
   - Builder Stage：`eclipse-temurin:21-jdk-alpine`，先拷贝父 `pom.xml` 与 6 个子模块 `pom.xml` 执行 `./mvnw dependency:go-offline -B`，再拷贝源码打包 `./mvnw -B -DskipTests package -pl stownest-api -am`。
   - Runtime Stage：`eclipse-temurin:21-jre-alpine`，创建不可登录用户 `stownest:stownest`（UID `10001`）；从固定版本 `apache/skywalking-java-agent:9.8.0-alpine` 拷贝 `/skywalking/agent` 到 `/opt/skywalking-agent`（由环境变量 `SW_AGENT_ENABLED` 开关控制注入）。
2. **JVM 与探针参数**：
   - `JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75.0 -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError -Djava.security.egd=file:/dev/urandom"`
   - 容器健康检查：`HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:9081/actuator/health/liveness || exit 1`（对接独立内网管理端口 `9081`）。

#### B. 生产镜像版本冻结硬规则
- `deploy/docker-compose.prod.yml` 与 `deploy/docker-compose.monitoring.yml` 中**严禁使用 `:latest` 镜像标签**！`pgvector/pgvector:pg17`（建议具体小版如 `0.8.0-pg17`）、`redis:7.4-alpine`、`rustfs/rustfs:<pinned-release>`、`apache/skywalking-oap-server:10.3.0`、`grafana/grafana:<pinned>`、`prom/prometheus:<pinned>`、`grafana/loki:<pinned>` 全部锁定经验证的精确 Tag/Digest，避免宿主自动重建拉取不兼容升级。

### 1.3 `dev / staging / prod` 多环境配置矩阵（全自建版）

| 配置维度 | `dev`（本地开发） | `staging`（全自建预发） | `prod`（全自建 Docker Compose 生产） |
| :--- | :--- | :--- | :--- |
| **后端 Profile** | `dev`（默认） | `staging` | `prod` |
| **PostgreSQL 17** | 本地 Compose 默认 dev 密码 | 自建 Staging PG17 容器 | **全自建 Docker Compose PG17 + WAL 归档 + 每日恢复校验 + 异机冷备**（无默认值密码） |
| **Flyway 种子数据** | `classpath:db/migration,classpath:db/devdata` | 仅 `db/migration`（可选脱敏脚本） | **严禁装载 `demo/mom/dad` 种子数据**（必须将 `V2__seed_demo_data.sql` 迁出 `db/migration` 至 `db/devdata`） |
| **Redis 7** | `localhost:6380` 无密码 | 自建带密码 Redis7 容器 | **全自建 Redis7 容器（`requirepass` + AOF `everysec` + RDB + 定时异机备份 + Sentinel 预案）** |
| **对象存储 S3** | 本地 RustFS `http://localhost:9000` | 自建 RustFS Bucket `stownest-media-staging` | **全自建 RustFS 容器（固定镜像版本 + 独立数据盘 + 私有桶 `stownest-media` + Nginx TLS 代理 + `rclone/mc` 异机镜像 + 3 段式孤儿清理）** |
| **登录认证基线** | 兼容测试账号快速切与 Argon2id | `手机号/用户名 + Argon2id`（预留短信位） | **`手机号/用户名 + Argon2id` 密码（预留 `SmsCodePort` 短信验证码位）+ Redis 防爆破** |
| **AI 模块与限流** | `STOWNEST_AI_MODE=mock` | `agentscope` / `mock`（测试限流框架） | **`stownest-ai-spi` 隔离 `AgentScope 2.0.5`，按 `10 次/分、100 次/日` 限流上线，供应商待选定后热插拔** |
| **Swagger & Actuator** | 8080 全开方便联调 | Swagger 内网可见，Actuator `9081` | **禁用 Swagger/v3/api-docs**，Actuator 仅内网 `9081` 端口 |
| **SkyWalking 存储** | 本地 PG `skywalking` 库 | 独立监控容器 | **独立 `docker-compose.monitoring.yml` 自建 BanyanDB / 独立监控库（禁止共用业务 PG）+ 3~30 天 TTL** |
| **CORS 与 TLS** | `localhost:*` HTTP | Staging HTTPS + App Scheme | **自建 Nginx/Caddy TLS 1.2/1.3 网关**；CORS 仅放行 `https://localhost`、`capacitor://localhost` 与官方域名 |

---

## 2. GitHub Actions CI/CD 流水线技术路线

### 2.1 流水线拓扑总览
```text
PR / Push ──▶ [ci-server.yml]    (Java 21: mvnw verify + Testcontainers + AiSpiIsolationTest + OpenAPI 漂移检查)
          ├─▶ [ci-mobile.yml]    (Node 24 + pnpm: type-check + vitest + vite build + Bundle体积门禁 + API类型校验)
          └─▶ [ci-security.yml]  (Gitleaks 密钥扫描 + Trivy 漏洞/镜像扫描 + 依赖审计)
                 │ (全部通过且 PR 合入 master)
                 ▼
Push master ──▶ [cd-backend.yml] (构建镜像 tag=sha → 推送 Registry → 自建宿主备份前触发 → Compose 拉取滚动重启 → 9081 探活)
Tag / 手动  ──▶ [cd-android.yml] (校验 minSdkVersion=29 → Vite prod build → cap sync android → Gradle assembleRelease → 签名内测 APK)
```

### 2.2 5 条流水线详细设计

1. **`ci-server.yml`（后端持续集成，触发：`pull_request` / `push` 涉及 `apps/server/**`）**
   - 环境：`ubuntu-latest`，Temurin `21`（`cache: 'maven'`）；
   - 步骤：`./mvnw -B verify`（单测 + `AiSpiIsolationTest` + `@WebMvcTest` + Testcontainers PG17/pgvector 集成测试）→ 校验 `docs/openapi/stownest-openapi.json` 零漂移 → `docker buildx build` 校验后端镜像构建。
2. **`ci-mobile.yml`（前端与 3D 持续集成，触发：`pull_request` / `push` 涉及 `apps/mobile/**`）**
   - 环境：`ubuntu-latest`，Node `24.x` + `pnpm`；
   - 步骤：`pnpm install --frozen-lockfile` → `pnpm api:gen && git diff --exit-code` → `pnpm type-check` → `pnpm test:unit` → `pnpm build` + Bundle 体积门禁（主业务 chunk `<= 220 kB`）。
3. **`ci-e2e-security.yml`（端到端与安全基线扫描，触发：PR 合入前 / 每日夜间）**
   - 用 Docker Compose 拉起自建全栈运行 Playwright 移动视口 E2E 回归；
   - 运行 `gitleaks`（密钥防泄漏）与 `trivy`（阻断 `CRITICAL` 级漏洞）。
4. **`cd-backend.yml`（全自建 Docker Compose 后端发布流水线）**
   - 构建并推送不可变镜像 `ghcr.io/<org>/stownest-api:sha-<7位>`（严禁 `:latest`）；
   - 自动部署 **Staging** 自建 Compose 节点并运行冒烟检查；
   - **Prod** 环境通过 GitHub Environments **`Required reviewers` 人工审批**后执行部署：
     1. SSH/Tailscale 连入自建生产宿主机；
     2. 发布前自动执行 `scripts/ops/pg-backup.sh` 记录当前 DB 保护点与 `PREV_SHA`；
     3. 写入新 `STOWNEST_API_IMAGE_TAG=sha-<7位>` 并执行 `docker compose -f deploy/docker-compose.prod.yml up -d --no-deps stownest-api`；
     4. 轮询 `http://127.0.0.1:9081/actuator/health/readiness` 与公网 `/api/v1/health` 均返回 `200 UP` 后宣布成功，失败则自动触发回滚。
5. **`cd-android.yml`（Android 10+ 签名内测 APK 流水线，触发：`workflow_dispatch` 或推送 `v*.*.*` Tag）**
   - 环境：`ubuntu-latest`，Temurin Java 21，`android-actions/setup-android@v3`（SDK 35 + Build-Tools 35.0.0），Node 24 + pnpm；
   - 步骤：
     1. 检查 `apps/mobile/android/app/build.gradle` 中 **`minSdkVersion == 29`** 门禁校验；
     2. `pnpm install --frozen-lockfile` → 注入 `.env.staging` / `.env.production` → `pnpm build` → `npx cap sync android`；
     3. 从 GitHub Secrets 解码 `ANDROID_KEYSTORE_BASE64` 至临时路径 `$RUNNER_TEMP/release.keystore`；
     4. 执行 `./gradlew assembleRelease` 产出**一期签名内测 APK**（预留 `bundleRelease` 供后续商店上架），并用 `apksigner verify` 核验 V2/V3 签名（Android 10+ 兼容强制 V2+ 签名）；
     5. `always()` 步骤立即销毁临时 Keystore；
     6. 上传签名后的 `app-release.apk`、SHA-256 校验值与 `mapping.txt` 至 GitHub Release / 内测分发页。

---

## 3. Android 10+（API 29+）签名构建与全自建发布回滚手册

### 3.1 Android 原生环境补齐与 API 29+ 工程配置（锁定 `DEC-04`）
1. **本地开发机配置（解决 `ANDROID_HOME` 未配置）**：安装 Android SDK (`platforms;android-35`, `build-tools;35.0.0`, `platform-tools`) 并配置 `ANDROID_HOME`。
2. **Gradle 与 Manifest 基线设置（`apps/mobile/android`）**：
   - **`minSdkVersion = 29`（Android 10.0，硬性锁定）**、`compileSdkVersion = 35`、`targetSdkVersion = 35`；
   - **API 29+ 工程红利**：原生 Android System WebView 默认支持 WebGL2 与现代 CSS（`backdrop-filter`、Tailwind v4）、标准化的全屏手势 Insets 安全区、Scoped Storage 分区存储免冗余外部存储权限。
   - **权限最小化声明**（`AndroidManifest.xml`）：仅申请 `INTERNET`、`CAMERA`（拍照识物，配合 `FileProvider`/相机调用）、`POST_NOTIFICATIONS`（Android 13+ 临期推送运行时请求）；
   - **网络安全配置**（`res/xml/network_security_config.xml`）：Release APK 锁定 `cleartextTrafficPermitted="false"`，强制全链路走 HTTPS（仅 Debug 变体允许本地局域网 IP 调试）。
3. **签名密钥保管制度**：
   - 生成唯一发布密钥 `stownest-release.jks`（RSA 2048/4096，有效期 10000 天），严禁入库；
   - 线下双份加密备份至项目负责人密码库，CI 仅使用 GitHub Environments Secrets。

### 3.2 版本号治理与端云兼容准则
- `versionName`（如 `1.0.0-beta.1`）与单调递增 `versionCode`；
- 在 `/api/v1/health`（或 `/api/v1/app/version-policy`）暴露 `minSupportedVersionCode` 与 `latestVersionCode`；后端接口保持至少向下兼容 2 个小版本，确保未更新内测 APK 正常可用。

### 3.3 数据库无停机迁移规范（Flyway Expand-and-Contract）
生产每次库表变更必须同时兼容 **`N` 版与 `N-1` 版后端容器**：
1. **Expand（扩展）**：仅新增可空列/带默认值列、新表、并发索引（`CREATE INDEX CONCURRENTLY`，放入 `-- flyway:executeInTransaction=false` 脚本）；
2. **Migrate（双写/回填）**：新版本上线读取与回填新字段；
3. **Contract（收缩）**：待稳定确认不再回滚至 `N-1` 的下个版本再清理废弃列；
4. 严禁在同一发布批次执行破坏性 `DROP COLUMN` / `RENAME COLUMN`。

### 3.4 全自建生产发布 Checklist 与 3 分钟标准回滚 SOP

#### 发布前核对单（Go / No-Go）
- [ ] `ci-server`、`ci-mobile`、`ci-e2e-security` 全绿，无 `CRITICAL` 漏洞；
- [ ] Staging 全自建环境运行回归通过，Grafana / Loki / SkyWalking 无新增异常；
- [ ] 本周/当日 `scripts/ops/pg-restore-verify.sh` 验证指标 `stownest_pg_backup_verify_success == 1`；
- [ ] 已执行发版前即时库备份（`pg-backup.sh`）并记录上一稳定镜像 Tag `PREV_SHA`。

#### 全自建 Compose 3 分钟标准回滚 SOP
1. **触发条件**：发版后 15 分钟内出现 P1 告警（5xx > 2%、核心接口不可用、DB 连接异常、登录大面积失败）或严重功能阻断。
2. **步骤 1（恢复 `PREV_SHA` 后端容器，~60s）**：
   ```bash
   export STOWNEST_API_IMAGE_TAG=$PREV_SHA
   docker compose -f deploy/docker-compose.prod.yml up -d --no-deps stownest-api
   ```
3. **步骤 2（探针与指标确认，~60s）**：检查 `http://127.0.0.1:9081/actuator/health` 为 `UP`，Grafana 5xx 归零，SSE 连接重连恢复正常。
4. **步骤 3（数据与 APK 兜底）**：
   - 遵循 Expand-and-Contract，**常规代码回滚无需改动 PG 表结构**；仅极端数据损坏时依据 `pg-restore-verify.sh` 同源流程从发布前热备 + WAL 恢复；
   - 若故障在 Android 内测 APK，立即撤下内测下载链接并分发上一版签名 APK 或推送紧急补丁版。

---

## 4. M0 已拍板工程决策冻结台账（`DEC-01 ~ DEC-05` & `ORG-01`）

| 决策编号 | 拍板事项 | 最终锁定方案 | 工程与架构落实点 |
| :--- | :--- | :--- | :--- |
| **`DEC-01`** | `master` 首个业务基线提交 | **直接作为 `master` 首个基线提交**（Wave 0 5 个原子 Commit 正在执行） | 待 Wave 0 完成后开启 `master` 保护，所有团队开发（`ARCH-01 ~ ARCH-10`）通过独立 `worktree` 分支 + PR 合入。 |
| **`ORG-01`** | 美术设计师角色接入 | **`屋企3D收纳-美术设计师` 已创建并启动 Lane D** | 由本角色输出 `02-ui-3d-asset-integration-spec.md` 作为输入契约，联调冻结 20 个首批图标、Tokens 与 ToneMapping。 |
| **`DEC-02`** | 真实 AI 供应商与限流 | **先按 `10 次/分、100 次/日` 建限流框架，稍后定供应商** | 严禁提前绑定模型或供应商；基于 Redis Lua 实现单屋企 `10/min, 100/day` + 单用户 `5/min` 可配置限流，保持 `stownest-ai-spi` 隔离。 |
| **`DEC-03`** | 一期正式用户登录方式 | **手机号/用户名 + Argon2id 密码（预留短信位）** | `AuthDomainService` 支持手机号或用户名登录；升级 Argon2id + 惰性重算；数据库与接口预留 `phone_verified` 与 `SmsCodePort` 扩展位。 |
| **`DEC-04`** | Android 最低版本与首发 | **Android 10 (API 29)+，先发签名内测 APK** | 彻底替代原 API 26 建议，全仓锁定 `minSdkVersion = 29`；CI/CD 优先稳定产出带 V2/V3 签名的内测 APK 并预留 AAB。 |
| **`DEC-05`** | 生产环境部署目标形态 | **全自建 Docker Compose（含 RustFS）** | 彻底替代原云托管建议；通过双 Compose 分层（核心业务 vs 独立监控）、Nginx/Caddy TLS+无缓冲 SSE 反代、PG WAL/定时校验脚本、Redis AOF/Sentinel 预案与 RustFS 异机镜像保障生产级可靠性；未来如需跨机弹性扩容可零业务代码改造迁入 Sentinel / Patroni / K8s。 |
