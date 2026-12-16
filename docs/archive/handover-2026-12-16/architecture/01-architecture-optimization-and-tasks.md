# StowNest（屋企 3D 收纳）工程架构优化与开发任务拆解

> 编制角色：屋企3D收纳-资深架构师  
> 版本与日期：V1.1（2026-12-09，按 M0 拍板 `DEC-01 ~ DEC-05` & `ORG-01` 修订）  
> 基线依据：`C:\Users\Benjamin\.orca\bots\3d-bot\memory\stownest-baseline-2026-12-09.md` 及 `C:\Users\Benjamin\orca\projects\StowNest` 源码只读盘点  
> 适用范围：独立 Android 10 (API 29)+ App（先发签名内测 APK，后续扩展 iOS）+ 独立 Java 后端（全自建 Docker Compose 含 RustFS；一期聚焦「3D 空间 + AI 拍照识物 + 语义寻物」，二期「屋企 AI 收纳管家 Agent」保持模块隔离）

---

## 0. 架构约束与优先级定义

### 0.1 不可突破的技术红线
1. **平台与部署边界（M0 锁定）**：只做独立 Android 10 (API 29)+ App（`Capacitor 9 + Vue 3 + TypeScript + Tailwind CSS v4 + Pinia + Three.js 0.187`，先发签名内测 APK，后续扩展 iOS）+ 独立 Java 后端（`Java 21 + Spring Boot 4.1.3 + MyBatis-Plus 3.5.19 + PostgreSQL 17 + Redis 7 + Flyway`）；生产环境锁定为**全自建 Docker Compose（含 RustFS）**（`DEC-04`、`DEC-05`）。
2. **AI 隔离边界**：`stownest-ai-spi` 保持纯 Java 21 零框架依赖；`io.agentscope:agentscope-core:2.0.5` 只允许出现在 `stownest-ai-agentscope` 模块内，严禁引入 Spring AI，暂不绑定具体模型或供应商；限流框架按 `10 次/分、100 次/日` 建设（`DEC-02`）；所有 AI 会话、记忆与检索严格按 `(householdId, userId)` 隔离。
3. **多家庭交叉 RBAC 边界**：Sa-Token 仅管 AuthN 跨端设备会话，严禁在 Session 存储 `currentHouseholdId`；所有屋企资源请求显式校验 `householdId` 与 `@RequireHouseholdRole`。
4. **工程状态约束**：当前 Wave 0 worker 正在 `master` 执行首个基线提交（`DEC-01`），下列所有代码任务待 Wave 0 完成后由 PO 正式触发 Wave 1 并通过独立 `worktree` 分支实施。

### 0.2 优先级分级标准
| 优先级 | 定义 | 目标里程碑 |
| :--- | :--- | :--- |
| **P0（阻断级）** | 存在安全漏洞、并发覆盖丢数、信息泄漏或连接池耗尽风险，必须在真实用户内测/上线前解决 | 基线建库后首批合并 |
| **P1（一期 MVP 必做）** | 影响真实 AI 识物闭环、语义检索准确率、Android 端性能体积与真机可运行性 | 一期 MVP 封板前完成 |
| **P2（规模化与二期演进）** | 支撑大户型性能、离线弱网优先、单柜细粒度隐私共享及二期管家 Agent | 一期后期 / 二期迭代 |

---

## 1. 安全与数据一致性加固（后端 `apps/server`）

### T1.1 [P0] `PasswordHashUtil` 升级为独立盐 Argon2id、手机号/用户名双登录与预留短信位（`DEC-03`）

- **现状核查**：
  - `apps/server/stownest-domain/src/main/java/com/stownest/domain/util/PasswordHashUtil.java`（L13-33）当前使用固定盐前缀 `"stownest-salt-v1:"` + 单轮 `SHA-256` 摘要，且使用 `equalsIgnoreCase` 做字符串比对。
  - `apps/server/stownest-domain/src/main/java/com/stownest/domain/service/AuthDomainService.java`（L66-74）的 `authenticate()` 方法仅支持按 `username` 登录、未支持手机号登录，且未校验 `user.getStatus()` 是否为启用态（`1`）。
  - `V1__init_schema.sql`（L13）定义 `password_hash VARCHAR(128) NOT NULL`，且 `phone VARCHAR(32)` 无唯一约束索引。
- **优化方案（锁定 M0 登录基线）**：
  1. **算法选型（锁定 Argon2id）**：在 `stownest-domain/pom.xml` 仅引入轻量 `org.springframework.security:spring-security-crypto`（不引入完整 Spring Security 过滤器链，避免与 Sa-Token 冲突）及 `org.bouncycastle:bcprov-jdk18on`，正式锁定采用 **Argon2id**（参数：`saltLength=16`, `hashLength=32`, `parallelism=1`, `memory=19456` KB, `iterations=2`）。
  2. **数据库字段扩容与手机号索引（Flyway `V3`）**：执行 `ALTER TABLE users ALTER COLUMN password_hash TYPE VARCHAR(255);`，新增 `phone_verified BOOLEAN NOT NULL DEFAULT FALSE`，并建立唯一部分索引 `CREATE UNIQUE INDEX uk_users_phone ON users(phone) WHERE phone IS NOT NULL;`。
  3. **手机号 / 用户名双入口登录与预留短信扩展位**：
     - `AuthController.LoginRequest` 主标识字段兼容 `account`（向后兼容旧 `username` 字段入参）：`AuthDomainService.authenticate` 按中国大陆/E.164 手机号正则或是否存在 `@/数字串` 识别，支持 `.eq(UserEntity::getUsername, key).or().eq(UserEntity::getPhone, key)` 登录；`RegisterRequest` 支持可选 `phone` 注册；
     - 在 `stownest-auth`（或 `stownest-common`）预留纯接口 `SmsCodePort`（`sendCode(phone, scene)` / `verifyCode(phone, scene, code)`，一期默认 `NoOp` 占位，二期/需要短信登录时零改造接入真实短信通道）。
  4. **零停机双版本识别与惰性重算（Lazy Rehash）**：
     - 规定前缀标识：`$argon2id$...`（新算法）与 64 位小写 Hex（旧 `stownest-salt-v1:` SHA-256 过渡格式，兼容现有 `V2__seed_demo_data.sql`）。
     - `PasswordHashUtil.matches` 对旧 SHA-256 分支改用 `MessageDigest.isEqual(...)` 恒定时间比对，防止时序侧信道攻击；登录成功时立即使用 Argon2id 重算回写 `users.password_hash`。
  5. **账号状态与复杂度校验**：`authenticate()` 与 `loadUserSummary()` 校验 `Objects.equals(user.getStatus(), (short) 1)`，禁用账号统一抛出 `403 FORBIDDEN`；`RegisterRequest` 增加密码强度校验（长度 `8..64`，避免超长密码 DoS）。

### T1.2 [P0] `ItemDomainService` 乐观锁闭环与 `snapshotVersion` 原子递增

- **现状核查**：
  - `apps/server/stownest-api/src/main/java/com/stownest/api/controller/ItemController.java`（L102-122）的 `take()` 与 `returnItem()` 接口没有接收请求体，客户端未传递任何版本号。
  - `apps/server/stownest-domain/src/main/java/com/stownest/domain/service/ItemDomainService.java`：
    - `takeItem()`（L186-195）先查库得到当前 `item.getVersion()` 再调用 `updateById`，若 A、B 两端先后点击拿走，后请求会覆盖先请求状态，客户端持有的旧版本未参与校验。
    - `returnItem()`（L206-222）使用 `LambdaUpdateWrapper` 手动 `.set(ItemEntity::getVersion, ... + 1)`，**既没有 `.eq(ItemEntity::getVersion, expectedVersion)`，也没有校验影响行数 `updated == 0` 抛 `CONFLICT`**，且漏掉更新 `updated_at`，直接绕过了 `MybatisPlusConfig` 中配置的 `OptimisticLockerInnerInterceptor`。
  - `SpaceDomainService.bumpSnapshotVersion()`（L288-295）先 `selectById` 再在 Java 内存 `+1` 后 `updateById`，多成员并发增删物品时会发生 `snapshotVersion` 覆盖丢失。
- **优化方案**：
  1. **接口契约补齐 `expectedVersion`**：
     - `POST /api/v1/households/{householdId}/items/{itemId}/take` 与 `/return` 接收可选/推荐必填 JSON Body：`record ItemVersionRequest(@NotNull @Min(1) Integer expectedVersion) {}`（过渡期若 `expectedVersion == null` 记告警，正式封板设为必填）。
  2. **Service 层乐观锁闭环**：
     - `takeItem(householdId, itemId, userId, expectedVersion)`：校验状态（若已被拿走且不是本人或版本不一致直接抛 `ErrorCode.CONFLICT`）；设置 `item.setVersion(expectedVersion)` 后执行 `itemMapper.updateById(item)`，由 `OptimisticLockerInnerInterceptor` 自动生成 `WHERE id = ? AND version = ?`；`updated == 0` 抛 `409 CONFLICT`。
     - `returnItem(householdId, itemId, userId, expectedVersion)`：继续保留显式置空 `taken_by_user_id = NULL`（因 MyBatis-Plus 默认忽略 null），但必须在 `LambdaUpdateWrapper` 中强制追加 `.eq(ItemEntity::getVersion, expectedVersion)`、`.set(ItemEntity::getVersion, expectedVersion + 1)` 与 `.set(ItemEntity::getUpdatedAt, Instant.now())`，并严格检查 `int updated = itemMapper.update(null, wrapper); if (updated == 0) throw new BizException(ErrorCode.CONFLICT, ...)`。
  3. **`snapshotVersion` 数据库原子递增**：在 `HouseholdMapper` 新增 `@Select("UPDATE households SET snapshot_version = snapshot_version + 1, updated_at = NOW() WHERE id = #{householdId} RETURNING snapshot_version") Integer incrementAndGetSnapshotVersion(@Param("householdId") Long householdId);`，彻底消除先读后写的竞态。
  4. **前端并发冲突处理**：`apiClient.takeItem / returnItem` 透传 `item.version`；当后端返回 `409 CONFLICT` 时，`useSpaceStore` 自动调用 `refreshActiveSnapshot()` 拉取最新状态并弹出 Toast 提示「物品状态已被家人更新，已为您同步最新位置」。

### T1.3 [P0] 全局异常脱敏与 Telemetry 高基数防护

- **现状核查**：
  - `GlobalExceptionHandler.handleUnexpected`（L48-52）直接将 `ex.getMessage()` 暴露给客户端，可能泄漏 SQL 语法、表名或内部 IP/端口；且未打印带 SkyWalking `TID` 的服务端错误日志。
  - `TelemetryController.ingestFrontend`（L37-46）当前在 `SaTokenWebConfig` 中免登录放行，且将未校验的 `payload.errorKind()` 直接用作 Prometheus `Counter` 标签 `kind`（`StowNestMetrics.recordFrontendError` L122），恶意请求发送随机 `errorKind` 可造成 Micrometer TimeSeries 无限膨胀导致 JVM OOM。
  - `StowNestMetrics`（L38-40, L113-117）将 `frontendFrameMs / drawCalls / geometries` 存为单值 `AtomicReference<Double>`，多客户端上报会相互覆盖，只能反映最后一台设备的值。
- **优化方案**：
  1. `GlobalExceptionHandler` 增加 SLF4J `log.error("Unhandled exception, traceId={}", TraceContext.traceId(), ex)`，对外统一返回 `"系统开小差了，请稍后重试（追踪号: " + TraceContext.traceId() + "）"`。
  2. `TelemetryController` 对 `errorKind` 建立严格枚举白名单（`WEBGL_CONTEXT_LOST` / `WEBGL_RENDER_ERROR` / `API_ERROR` / `JS_RUNTIME` / `SSE_ERROR` / `OTHER`），越界一律归入 `OTHER`，并截断日志输出防止日志注入。
  3. `StowNestMetrics` 在保留现有 Gauge 兼容现网 Grafana 面板的基础上，新增 `DistributionSummary`（`stownest_frontend_frame_ms_dist`、`stownest_frontend_draw_calls_dist`）开启 P50/P95/P99 分位统计。

### T1.4 [P0/P1] 基于 Redis 7 的登录防爆破、AI 配额限流与 SSE 连接治理

- **现状核查**：
  - `AuthController`、`AiScanController`、`TelemetryController` 均无任何频次限制。
  - `HouseholdEventBroker.java`（L21）使用 `new SseEmitter(0L)`（永不超时），未限制单用户并发连接数，未发送定期心跳导致网关/移动网络静默断连后僵尸连接堆积，且仅基于单机 `ConcurrentHashMap`，无法横向扩展多实例。
- **优化方案**：
  1. **新增统一限流组件（`stownest-auth` 或 `stownest-api`）**：基于 `StringRedisTemplate` + 原子 Lua 滑动窗口/令牌桶脚本实现 `@RateLimit` 切面；`ErrorCode` 新增 `TOO_MANY_REQUESTS(429, HttpStatus.TOO_MANY_REQUESTS, "请求过于频繁，请稍后再试")`。
  2. **分级阈值策略**：
     - 登录防爆破：按 `ip` 限流 `20 次 / 5 分钟`；按 `username` 连续失败计数器 `5 次 / 15 分钟` 触发临时锁定（返回剩余解锁秒数），登录成功立即清零失败计数。
     - 注册/加入屋企邀请码：注册按 `ip` `5 次 / 小时`；`/households/join` 按 `userId` `10 次 / 15 分钟`，防 6 位邀请码枚举。
     - AI 识物限流（**`DEC-02` 正式冻结配置**）：先按单屋企 `householdId` **`10 次 / 分钟` 且 `100 次 / 日`**、单用户 `userId` `5 次 / 分钟` 建设 Redis Lua 限流框架（阈值通过 `stownest.ai.rate-limit.*` 外部化注入，不绑定具体 AI 供应商），触发限流返回 `429` 与 `X-RateLimit-Remaining` 头，并在 `StowNestMetrics` 记入 `stownest_ai_rate_limited_total`。
     - 前端遥测限流：按 `ip` `30 次 / 分钟` 且 Body 大小限制 `<= 4 KB`。
  3. **SSE 连接全生命周期与多实例演进**：
     - 超时与心跳：`new SseEmitter(30 * 60 * 1000L)`（30 分钟主动断连由客户端无感重连），配合 `@Scheduled(fixedRate = 25000)` 向所有活跃 Emitter 发送 `: heartbeat\n\n` 注释帧穿透反向代理并及时剔除死连接。
     - 单用户并发上限：在 `HouseholdEventBroker` 中按 `(householdId, userId)` 维护队列，单用户同屋企最多保留 **3 个** SSE 连接（超出时主动 `complete()` 最早的连接，防止移动端切换网络或组件重挂载泄露连接）。
     - 跨实例广播（横向扩展准备）：通过 Redis Pub/Sub 频道 `stownest:sse:household-events` 转发 `ItemChanged / SpaceChanged` 轻量 JSON 事件，各 API 节点订阅后向本机在线 `SseEmitter` 广播，解耦单机状态。
     - 前端重连退避：`apiClient.subscribeHouseholdEvents` 增加指数退避重连（`1s -> 2s -> 4s -> 8s -> 30s`，支持连接恢复后拉取 `snapshotVersion` 对账防漏事件）。

---

## 2. 数据与存储性能优化（PostgreSQL 17 + RustFS/S3）

### T2.1 [P1] 启用 `items.embedding` HNSW 索引、RRF SQL 混合检索与异步向量回填

- **现状核查**：
  - `V1__init_schema.sql`（L125-126）中的 HNSW 索引被注释未启用；`V2__seed_demo_data.sql` 导入的 24 条物品 `embedding` 全为 `NULL`。
  - `ItemMapper.hybridSearch()`（L18-34）在 `WHERE` 中使用 `OR` 连接 `name ILIKE` 与 `embedding IS NOT NULL`，且在 `ORDER BY` 中使用 `CASE WHEN ... THEN embedding <=> ... ELSE 1.0 END`。在 PostgreSQL/pgvector 执行计划中，**此类 `OR` + `CASE WHEN` 条件会导致索引失效并退化为全表扫描**。
  - `ItemDomainService.createItem()`（L172-173）在 `@Transactional` 数据库事务内部同步调用 `embeddingPort.embedText(...)`。一旦切换为真实外部大模型 API，1~3 秒的网络 RTT 将长期占用 HikariCP 数据库连接导致连接池枯竭。
  - `ItemDomainService.searchItems()`（L112-120）每次搜索都会把当前屋企的 `compartments`、`furnitures`、`rooms` 全表查出到 Java 内存构建 `Map`，大屋企场景下存在不必要的 I/O 与 GC 开销。
- **优化方案**：
  1. **开启 HNSW 索引与模式字段扩展（Flyway `V3`）**：
     ```sql
     CREATE INDEX IF NOT EXISTS idx_items_embedding_hnsw
         ON items USING hnsw (embedding vector_cosine_ops)
         WITH (m = 16, ef_construction = 64);
     ALTER TABLE items ADD COLUMN IF NOT EXISTS embedding_model_version VARCHAR(64);
     CREATE INDEX IF NOT EXISTS idx_items_missing_embedding
         ON items (household_id, id) WHERE embedding IS NULL;
     ```
     在高频按 `household_id` 过滤的 ANN 场景下，在查询会话/事务级别设置 `SET LOCAL hnsw.iterative_scan = relaxed_order;`（pgvector 0.8+ 特性），避免带 `WHERE household_id = ?` 过滤时出现 ANN 召回不足。
  2. **重构 `ItemMapper.hybridSearch` 为双路 CTE + RRF 融合 + 单次 SQL JOIN**：
     - **关键词支路（`kw_hits`）**：利用已有 `idx_items_name_trgm`（GIN），按 `household_id = #{householdId}` 过滤 `name ILIKE` / `category ILIKE` / `similarity(name, #{query}) > 0.15`，取 Top 30 并记 `kw_rank`。
     - **向量支路（`vec_hits`）**：当 `vectorLiteral != null` 时，纯条件 `WHERE household_id = #{householdId} AND embedding IS NOT NULL ORDER BY embedding <=> CAST(#{vectorLiteral} AS vector) LIMIT 30`（可真正走 HNSW 索引），记 `vec_rank`。
     - **RRF 融合与定点 JOIN**：按 `1.0 / (60 + kw_rank) + 1.0 / (60 + vec_rank)` 融合排序取 Top 20，直接在 SQL 层 `INNER JOIN compartments c ... INNER JOIN furnitures f ... INNER JOIN rooms r ...` 一次查询返回包含 `room_name` 与 `furniture_short_name` 的完整 `SearchHitDto`，彻底删除 `ItemDomainService.searchItems` 中全量查 3 张表的 Java 代码。
  3. **Embedding 生成事务解耦与批量回填**：
     - `ItemDomainService.createItem`（及后续 `updateItem`）保存物品提交后发布 Spring 领域事件 `ItemEmbeddingRequestedEvent(householdId, itemId, textForEmbedding)`。
     - 监听器使用 `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)` + `@Async`（Java 21 虚拟线程执行器）调用 `EmbeddingPort` 并更新 `items.embedding` 与 `embedding_model_version`（写入后推送静默 SSE 或不阻塞入库响应）。
     - 编写幂等定时回填任务（`@Scheduled` 分批扫描 `embedding IS NULL OR embedding_model_version <> currentModelVersion` 的条目，每次限 50 条、受控并发，并加 Redis 分布式锁防多节点重复回填），自动补齐 `V2` 种子数据及历史断网失败记录。

### T2.2 [P0/P1] `MediaController` S3 单例 Bean、自动建桶与直传安全加固

- **现状核查**：
  - `apps/server/stownest-api/src/main/java/com/stownest/api/controller/MediaController.java`（L86-92）每次调用 `presign()` 都新建并销毁 `S3Presigner`，产生频繁 TCP/TLS 与配置解析开销。
  - 后端启动时未检测或创建 `stownest-media` Bucket，新环境首次上传会直接报错 `NoSuchBucket`。
  - `PresignRequest` 未校验文件扩展名、MIME 类型及声明大小；`publicUrl` 直接返回 `endpoint + "/" + bucket + "/" + objectKey`，若未来 `endpoint` 为内网容器地址（如 `http://s3:9000`）且 Bucket 非公开，客户端将无法访问图片。
- **优化方案**：
  1. **抽取 `S3StorageConfig` 单例 Bean（适配全自建 RustFS `DEC-05`）**：在 `stownest-api` 定义单例 `@Bean(destroyMethod = "close") S3Client`（连接内网 `stownest.s3.endpoint`，如 `http://s3:9000`，负责自动建桶、`copyObject` 转正及孤儿删除）与 `@Bean(destroyMethod = "close") S3Presigner`（显式绑定外网 `stownest.s3.public-base-url`，如 `https://media.<domain>`，确保 AWS SigV4 签名的 `Host` 与移动客户端直传请求头 100% 一致），固定开启 `pathStyleAccessEnabled(true)`。
  2. **启动自动建桶与生命周期初始化（`S3BucketInitializer`）**：实现 `ApplicationRunner`，启动时执行 `headBucket`，不存在则 `createBucket` 并配置私有读写策略，同时下发 `tmp/` 前缀 24 小时过期 Lifecycle 规则，并辅以每日 Java 定时任务扫描清理超过 24h 的 `tmp/` 未认领文件作为 RustFS 兼容性双保险。
  3. **上传约束与私有化读取**：
     - `PresignRequest` 增加 `contentLength`（强校验 `1..10_485_760` 即 10 MB 以内）、`contentType` 白名单（`image/jpeg`, `image/png`, `image/webp`）、`purpose`（`compartment_scan` / `item_photo`）。
     - `PutObjectRequest` 签名锁定 `contentType` 与 `contentLength`（防止客户端用同一预签名 URL 上传恶意大文件或 HTML/JS）；临时上传路径统一落在 `tmp/households/{householdId}/{yyyyMM}/{uuid}.{ext}`，确认入库后再服务端拷贝/转正至 `confirmed/...`。
     - 生产态严禁开启 Bucket 匿名公共读；提供 `GET /api/v1/households/{householdId}/media/presign-read?objectKey=...`（校验 `objectKey` 前缀必须匹配当前 `householdId`，返回 15 分钟有效 Presigned GET URL）。

### T2.3 [P1/P2] 单柜级 `sharedMemberIds` 权限建模

- **现状核查**：
  - `SpaceDomainService.java`（L112, L159）当前把所有家具的 `sharedMemberIds` 硬编码赋值为全屋成员 `allMemberIds`；`mockHousehold.ts`（L37, L105, L129）中实际已设计了「衣柜 B 仅 `[1,2]`」「床底箱仅 `[1]`」「书桌抽屉仅 `[1,3]`」的差异化共享。
- **优化方案**：
  1. **数据库建模（Flyway `V4`）**：
     - `furnitures` 新增 `visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD' CHECK (visibility IN ('HOUSEHOLD', 'RESTRICTED'))`。
     - 新增关联表 `furniture_shared_members (furniture_id BIGINT NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE, household_id BIGINT NOT NULL, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (furniture_id, user_id))`；建索引 `idx_fsm_hh_user (household_id, user_id)`。
  2. **权限语义规则**：
     - `OWNER` 与 `ADMIN` 对全屋家具始终具备可见与管理兜底权（或明确产品口径：默认可管理/可设隐私开关），`MEMBER` / `VIEWER` 仅当 `visibility = 'HOUSEHOLD'` 或自己在 `furniture_shared_members` 中时可见对应家具、其下 `compartments`、`items` 及搜索命中结果。
  3. **接口与缓存联动**：
     - 新增 `PUT /api/v1/households/{householdId}/furnitures/{furnitureId}/shares`（`@RequireHouseholdRole(HouseholdRole.MEMBER)` 且校验操作者为屋企 `ADMIN/OWNER` 或家具创建者），更新后原子递增 `snapshotVersion` 并广播 `space-changed`。
     - `SpaceDomainService.getSnapshot`、`ItemDomainService.listItems`、`ItemDomainService.searchItems` 及 `ItemDomainService.createItem/takeItem/returnItem` 必须保持过滤口径 100% 一致，防止通过搜索或物品 ID 猜解隐私柜内物品。

---

## 3. 前端与跨端工程优化（`apps/mobile`）

### T3.1 [P1] Vite 750 kB 分包优化与 `lucide-vue-next` 弃用依赖排查

- **现状核查**：
  - `apps/mobile/vite.config.ts` 当前未配置 `build.rollupOptions.output.manualChunks`，将 Vue、Pinia、Three.js、lucide-vue-next、skywalking-client-js 全部打入单一 `index-*.js`（约 750 kB，触发 Vite >500 kB chunk 告警）。
  - `apps/mobile/package.json`（L20）使用 `"lucide-vue-next": "^1.0.0"`，安装存在 npm deprecated 警告。
- **优化方案**：
  1. **Vite `manualChunks` 精准拆分与异步懒加载**：
     - 在 `vite.config.ts` 增加 `build.chunkSizeWarningLimit: 350` 与函数式 `manualChunks(id)`：
       - `node_modules/three/` → `vendor-three`（WebGL 核心与渲染器独立分包，可与页面壳并行缓存）；
       - `node_modules/vue/` + `node_modules/@vue/` + `node_modules/pinia/` → `vendor-vue`；
       - `node_modules/skywalking-client-js/` → `vendor-telemetry`；
       - `node_modules/lucide-vue-next/` → `vendor-icons`。
     - 非首屏关键组件（`PhotoScanModal.vue`、未来空间编辑器、登录/家庭管理弹窗）使用 `defineAsyncComponent` 懒加载；主业务 chunk 目标控制在 **`<= 180 kB`（未压缩）/ `<= 60 kB`（gzip）**。
     - 将 Three.js 相关导入从全量 `import * as THREE from 'three'` 逐步收口为具名 ES 导入（如 `WebGLRenderer, Scene, OrthographicCamera, BoxGeometry, ...`），配合 Rollup Tree-shaking 剔除未使用的音频/物理/曲线/动画混合器模块。
  2. **`lucide-vue-next` 弃用依赖排查与替换路径**：
     - 核查 `pnpm why lucide-vue-next` 与 `npm view lucide-vue-next deprecated` 确定 `1.0.0` 具体弃用通告来源（版本标签弃用或上游包重构提示）；若存在未弃用维护分支（如 `0.475+` / 最新 `latest` tag），优先通过 `pnpm up lucide-vue-next@latest` 消除告警。
     - 同步结合**美术设计师定制图标体系（见文档《02》第 4 节）**：UI 图标建议统一收口为轻量内部 `<AppIcon name="..." />` 组件（基于 Vite SVG Sprite 或内联路径表），将系统图标与物品品类图标全部去第三方包依赖，彻底消除版本漂移与冗余体积。

### T3.2 [P1] OpenAPI → TypeScript 契约自动生成防漂移

- **现状核查**：
  - `apps/mobile/src/services/apiClient.ts`（L13-81）与 `apps/mobile/src/types/spatial.ts` 中 DTO 类型为手工编写，已出现后端新增/变更字段（如 `expectedVersion`）时前端易漏改的风险。
- **技术选型对比与决策**：
  - **推荐组合：`openapi-typescript` (v7+) + `openapi-fetch`**（优于 `orval`）：生成纯零运行时开销 `.d.ts` 类型声明与轻量 Fetch Wrapper，与现存 `ApiClient` 拦截器风格高度贴合，Bundle 增量仅 ~2 kB，避免 `orval` 生成大量冗余函数与 Axios 依赖。
- **落地步骤**：
  1. 后端在 `stownest-api/pom.xml` 配置 `springdoc-openapi-maven-plugin`（配合 `verify` 或独立 profile 导出 `docs/openapi/stownest-openapi.json` 到仓库受控目录），并为所有 Controller `ApiResponse<T>` 与 Record 补全 `@Schema(requiredMode = REQUIRED)`。
  2. 前端增加 `devDependencies`: `openapi-typescript`、`openapi-fetch`；在 `apps/mobile/package.json` 增加脚本 `"api:gen": "openapi-typescript ../../docs/openapi/stownest-openapi.json -o src/types/api.generated.ts"`。
  3. 重构 `apiClient.ts` 保留通用 `Authorization`、`X-Household-Id` 与错误解包逻辑，内部路径与入出参全部绑定 `paths` 索引类型。
  4. CI 阶段校验生成文件 `git diff --exit-code`，一旦后端改接口未同步重新生成即阻断合入。

### T3.3 [P1] Three.js `0.187.0` 渲染缺陷修复、`InstancedMesh` 合批与 Android 10 (API 29)+ 降级策略

- **实测源码深度体检（`apps/mobile/src/engine/SpaceViewportEngine.ts`）**：
  1. **缺陷 1 — 缺失 `rotationY` 旋转应用（L398-400）**：`buildRoom` 创建 `group` 时只设置了 `group.position.set(...)`，未应用 `group.rotation.y = THREE.MathUtils.degToRad(fur.rotationY)`。当前客厅电视柜 `rotationY: 180` 依靠手工把 `slideDir` 写成 `[0,0,-0.4]` 掩盖，一旦家具宽高不对称或用户编辑器旋转 90°/270° 将导致朝向错误。
  2. **缺陷 2 — GPU 显存泄漏（L425）**：`new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 0.005, sy + 0.005, sz + 0.005))` 在每次 `buildRoom` 时创建匿名 `BoxGeometry` 后未调用 `.dispose()` 也未挂到场景树中，切房间 20 次即可泄漏上百个 GPU Buffer。
  3. **缺陷 3 — 恒定开启 `transparent: true` 引起过绘与排序错误（L401-412）**：`shellMat` 与 `woodMat` 即使 `opacity === 1` 也设为 `transparent: true`，导致不透明木柜无法利用硬件 Early-Z 深度剔除，增大移动端片元着色器负载。
  4. **缺陷 4 — 渲染循环 `tick()` 内高频遍历与 GC（L257, L581, L587）**：每帧对每个家具/抽屉执行 `s.items.filter(...)`、每次 `emitPins()` `new Set(...)` 和 `pinAnchor.clone()`。按 30 柜 × 3 抽屉 × 500 物品估算，单帧执行近 45,000 次比较，在动画期间易掉出 16.6ms 帧预算。
  5. **缺陷 5 — 同房间增量刷新不重绘（L158）**：`syncState` 仅在 `roomChanged`（`room.id` 改变）时调用 `buildRoom`，同房间内新增家具/抽屉或 SSE 推来布局变更时 3D 场景不更新。
  6. **缺陷 6 — 移动端手势与 WebGL 上下文恢复缺失（L642-658）**：仅处理单指拖拽，缺少双指捏合缩放（Pinch-to-Zoom）和滚轮缩放；缺少 `webglcontextrestored` 事件监听，Android 后台切回丢上下文后无法自动重建场景。
- **性能架构改造方案（支撑 30+ 柜体 / 500+ 物品）**：
  1. **索引预计算 + 结构签名 Diff**：`syncState` 时在内存中建立 `Map<compartmentId, { totalCount, expiringCount, hasSeasonal }>`（复杂度 $O(N_{items})$，仅在 `items` 引用/长度变化时计算，不在 `tick()` 内 `filter`）；同时为 `room.furnitures` 计算布局结构签名（`roomStructureHash`），结构变化时精准重建或局部增删家具组。
  2. **共享单位几何体池（Geometry Pooling）**：全局复用单一单位立方体 `UNIT_BOX_GEO = new THREE.BoxGeometry(1, 1, 1)` 与单一单位线框 `UNIT_BOX_EDGES = new THREE.EdgesGeometry(UNIT_BOX_GEO)`，通过 Mesh `scale.set(w, h, d)` 缩放替代为每个箱体分配独立 `BoxGeometry`，将 WebGL `geometries` 数量从 ~200+ 压缩至 **< 10 个**。
  3. **静态与装饰部件 `InstancedMesh` 合批**：
     - 抽屉内部装饰块（L470-478 当前每个抽屉新建 3 个 `MeshStandardMaterial` + 3 个 `BoxGeometry`，30 柜 × 3 抽屉即增加 270 个 Draw Call）→ 合并为同房间共享的 **`InstancedMesh`（按 3 色建 3 个 InstancedMesh 或使用 `instanceColor` 建 1 个 InstancedMesh）**；当抽屉静态闭合时随 `Compartment` 矩阵同步或按需切换。
     - 抽屉拉手（`handle`）与外框描边线段（合并多家具边线为单个 `LineSegments` Buffer）→ 统一合批。
     - **预期收益**：30 柜体场景下 Draw Calls 从 **~540 次降至 `<= 35` 次**。
  4. **低端 Android 三档自适应画质降级策略**：
     - 检测条件：`navigator.deviceMemory`、`renderer.capabilities`（`maxTextureSize`）与滚动滑动窗口连续 3 次采样 `frameMs > 28ms` 自动降级（不支持自动无限制回升防止抖动）：
       - **High（中高端机）**：`DPR = min(dpr, 2)`，开 `antialias`，`PCFShadowMap (1024x1024)`，全部家具投射/接收阴影，抽屉内部装饰块开启。
       - **Medium（主流中端机）**：`DPR = min(dpr, 1.5)`，开 `antialias`，`BasicShadowMap (512x512)` 仅地板接影，抽屉内部装饰块降为顶面贴片或简化。
       - **Low（低端机 / 连续掉帧触发）**：`DPR = 1.0`，关闭实时阴影（改用地面固定假阴影贴片），关闭抗锯齿与 X-Ray 高级模糊，隐藏抽屉内非交互迷你填充块，保留完整框体、抽屉滑出与 Pin 交互。
  5. **双指捏合缩放与上下文恢复**：基于 `Map<pointerId, {x,y}>` 追踪双指距离变化映射 `targetZoom`（范围 `0.75..2.8`）；监听 `webglcontextrestored` 重新初始化 `WebGLRenderer` 光照与当前房间几何体。

### T3.4 [P1/P2] `@capacitor-community/sqlite` 离线缓存与增量同步队列设计

- **现状核查**：
  - `apps/mobile/package.json` 尚未安装 `@capacitor-community/sqlite`，离线状态直接回退 `MOCK_HOUSEHOLDS`，导致断网查看真实自家数据、地下车库/柜边弱网操作无法持久化。
- **架构设计**：
  1. **双端存储抽象层（`src/services/localDb.ts`）**：
     - Android/iOS 原生端：使用 `@capacitor-community/sqlite`（SQLite WAL 模式，加密可选）；
     - 桌面浏览器开发预览：通过相同接口降级至 `IndexedDB`（`jeep-sqlite` 或轻量原生 IDB 包装），保证逻辑一致可测。
  2. **本地核心表结构（3 张表）**：
     - `cached_snapshots (household_id PK, snapshot_version INT, payload_json TEXT, updated_at INTEGER)`：存最新完整快照，启动时优先渲染本地快照实现 **< 150ms 无网秒开**。
     - `pending_mutations (client_op_id TEXT PK, household_id INT, op_type TEXT, target_id TEXT, payload_json TEXT, expected_version INT, retry_count INT, status TEXT, created_at INTEGER)`：离线 Outbox 事务队列（支持 `TAKE` / `RETURN` / `CREATE_ITEM`）。
     - `cached_media_queue (local_id TEXT PK, household_id INT, local_uri TEXT, status TEXT)`：离线拍照文件暂存与联网后静默转存 S3。
  3. **增量对账与 Outbox 重放协议**：
     - 后端 `GET /households/{householdId}/snapshot` 支持请求头 `If-None-Match: "<snapshotVersion>"`（或查询参数 `?knownVersion=12`），版本未变时直接返回 `304 Not Modified`，节省 95%+ 移动流量。
     - 网络恢复（监听 `@capacitor/network`）或 SSE 重连后，按 `created_at` 顺序串行重放 `pending_mutations`（请求头带 `X-Idempotency-Key: client_op_id`，后端 Redis 幂等缓存 24h 防重复入库）。
     - 若重放某条 `TAKE/RETURN` 收到 `409 CONFLICT`，标记该本地任务为 `CONFLICTED`、拉取最新服务端快照并通知用户「离线期间家人已修改该物品状态」。

### T3.5 [P1] `SW_BROWSER` 前端 RUM 自动落库核查方案

- **现状核查**：
  - `apps/mobile/src/services/telemetry.ts`（L15）配置 `collector: window.location.origin`，在本地 Vite (`http://localhost:5173`) 依赖 `/browser` 代理转发至 `:12800`；**在 Capacitor Android 环境下 `window.location.origin` 为 `https://localhost`，发送 `/browser/*` 会直接 404 失效**。
  - `telemetry.ts`（L24）配置了 `enableSPA: true`，但 StowNest 未使用 `vue-router`（URL 始终停留在 `/`），依赖 Pinia `activeTab` / `activeRoomId` 切换视图，导致 SPA 页面切换性能数据不会被 `hashchange/popstate` 自动触发。
- **整改与端到端核查方案**：
  1. **代码改造**：
     - 新增环境变量 `VITE_SW_COLLECTOR_URL`（本地开发默认为 `window.location.origin` 走 Vite 代理，Android/生产打包指向 `https://api.stownest.com` 或网关的 `/browser` 前缀），并确保不将内网 `:12800` 直接暴露给客户端。
     - 在 `useSpaceStore.ts` 切换 `activeTab` 或 `activeRoomId` 时调用 `ClientMonitor.setPerformance({ service: 'stownest-mobile', pagePath: '/room/' + roomId })` 手动补齐虚拟页面性能打点。
     - 校验 `sw8` 透传：`apiClient.ts` 对同源 `/api` 自动被 `skywalking-client-js` 拦截注入 `sw8` 头；若 Capacitor App 访问跨源 `https://api.stownest.com`，必须在 `ClientMonitor.register` 中校验 `traceTimeInterval` 与跨域 CORS 放行 `sw8`（后端 `SaTokenWebConfig.java` L28 `allowedHeaders("*")` 已允许请求头，L29 `exposedHeaders("sw8")` 已暴露响应头，需在生产 Nginx 同步放行）。
  2. **四步验证核查清单（Checklist）**：
     - **Step 1（Network 载荷验证）**：Chrome DevTools Network 过滤 `/browser/`，确认页面加载后 5 秒内自动发出 `POST /browser/perfData`（含 `fmpTime/loadTime/domReadyTime`）与 `POST /browser/errorLog`（可注入可控报错触发），响应为 `200 OK`。
     - **Step 2（PostgreSQL `skywalking` 库落库验证）**：执行只读查询确认 `skywalking` 库中 `browser_app_traffic` / `browser_app_perf_*` / `browser_error_log` 表已有 `service = 'stownest-mobile'` 记录（非仅手写 curl 测试）。
     - **Step 3（SkyWalking UI 验证）**：打开 `http://localhost:8088` → `Browser` 面板，确认可见 `stownest-mobile` 的 PV、Web Vitals（LCP/FMP/FID/CLS）、Top Slow Pages 与 JS 错误堆栈。
     - **Step 4（前后端全链路 `sw8` 串联验证）**：前端点击「拿走」触发 `/items/{id}/take`，在 SkyWalking Trace 面板验证同一条 Trace 同时包含前端 Browser Span → Spring Boot Controller → MyBatis SQL → Redis 缓存。

---

## 4. 一期后端功能接口补齐与并行开发任务拆解

### 4.1 `SpaceController` 与 `ItemController` 缺口补齐清单（对应文档 `docs/04-api-contract.md` 及真实前端需求）
1. **空间编辑 CRUD 补齐**：
   - `PATCH /api/v1/households/{householdId}/rooms/{roomId}`（重命名、调尺寸）与 `DELETE`（非空房间拦截提示）
   - `PATCH /api/v1/households/{householdId}/rooms/reorder`（批量更新 `sortOrder` 驱动左侧阻尼滑块）
   - `PATCH /api/v1/households/{householdId}/furnitures/{furnitureId}`（网格吸附 `pos/size/rotationY` 落库）与 `DELETE`
   - `POST/PATCH/DELETE /api/v1/households/{householdId}/furnitures/{furnitureId}/compartments`（抽屉增删改与嵌套盒 `parentId` 成环校验）
2. **物品管理与搜索闭环**：
   - `POST /api/v1/households/{householdId}/items/batch`（AI 拍照识物一次确认批量入库多物体）
   - `PATCH /api/v1/households/{householdId}/items/{itemId}`（编辑名称、分类、图标、`expireAt`、跨储物格移动 `compartmentId`，校验 `expectedVersion`）与 `DELETE`
   - 前端 `TopOverlayBar.vue` 对接 `GET /api/v1/households/{householdId}/items/search?q=...`（防抖 250ms；在线态走混合语义检索，离线态自动回退本地过滤）。

### 4.2 面向 Worktree Worker 的可并行任务拆解表

| 任务 ID | 优先级 | 所属端 | 任务标题 | 涉及核心模块/文件 | 前置依赖 | 预计人日 | 测试/联调核心验收标准 |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: | :--- |
| **ARCH-01** | P0 | 后端 | Argon2id 密码升级 + 手机号/用户名双登录 + 短信预留位 + 异常脱敏 (`DEC-03`) | `PasswordHashUtil`, `AuthDomainService`, `SmsCodePort`, `GlobalExceptionHandler`, `V3__*.sql` | 基线提交 | 1.5d | 旧种子登录自动升级 Argon2id；手机号与用户名均可登录；禁用返回 403；500 无内部堆栈 |
| **ARCH-02** | P0 | 后端+前端 | 物品乐观锁闭环 (`expectedVersion`) + `snapshotVersion` 原子递增 | `ItemController`, `ItemDomainService`, `HouseholdMapper`, `apiClient.ts`, `useSpaceStore.ts` | 基线提交 | 1.0d | 并发 `take/return` 必有一方触发 `409 CONFLICT` 且前端自动刷新快照 |
| **ARCH-03** | P0 | 后端 | Redis 限流防爆破 / AI 配额 / SSE 单用户连接上限与心跳 | `RateLimitAspect`, `ErrorCode`, `HouseholdEventBroker`, `TelemetryController`, `StowNestMetrics` | 基线提交 | 1.5d | 登录错 5 次锁定；AI 超配额返回 429；单用户开第 4 条 SSE 自动踢出第 1 条 |
| **ARCH-04** | P1 | 后端 | HNSW 索引启用 + RRF SQL 混合检索 JOIN + 异步 Embedding 回填 | `V3__*.sql`, `ItemMapper`, `ItemDomainService`, 异步监听器与补偿 Job | ARCH-01(V3) | 1.5d | `EXPLAIN ANALYZE` 确认走 HNSW/GIN 索引；事务内无 AI 网络等待；历史 24 条数据完成回填 |
| **ARCH-05** | P0/P1 | 后端 | S3 单例 Bean + 自动建桶 + 私有化读写预签名 + MIME/大小限制 | `S3StorageConfig`, `S3BucketInitializer`, `MediaController` | 基线提交 | 1.0d | 新容器自动创建 `stownest-media`；越权访问他户 `objectKey` 返回 403；>10MB 拒绝签名 |
| **ARCH-06** | P1 | 后端+前端 | 空间编辑/物品 CRUD API 补齐 + 前端搜索栏对接混合寻物 | `SpaceController`, `ItemController`, `TopOverlayBar.vue`, `PhotoScanModal.vue` | ARCH-02 | 2.0d | 房间重排、家具网格吸附旋转、批量入库、跨格移动与混合检索端到端跑通 |
| **ARCH-07** | P1 | 前端 | OpenAPI → TS 自动生成 + Vite `manualChunks` 拆分 + 图标组件化 | `pom.xml`, `vite.config.ts`, `apiClient.ts`, `itemIconRegistry.ts` | ARCH-06, 美术图标集 | 1.5d | 主业务 chunk `< 180 kB`；CI 契约漂移检测 0 差异；`lucide-vue-next` 弃用告警清零 |
| **ARCH-08** | P1 | 前端 | Three.js `0.187.0` 缺陷修复、`InstancedMesh` 合批与低端机降级 | `SpaceViewportEngine.ts`, `SpaceCanvas.vue` | 美术 3D 规范 | 2.5d | 30 柜/500 物品场景 Draw Calls `<= 35`；切房 50 次 `geometries` 不增长；低端档稳 30fps+ |
| **ARCH-09** | P1 | 跨端 | `SW_BROWSER` 采集修复 + Android 10 (API 29)+ 签名内测 APK + `@capacitor-community/sqlite` (`DEC-04`) | `telemetry.ts`, `useSpaceStore.ts`, `localDb.ts`, `capacitor.config.ts`, `android/` | ARCH-02, Android SDK | 2.5d | API 29+ 内测 APK 真机跑通；RUM 进 SkyWalking Browser 面板；断网秒开并离线拿放重放 |
| **ARCH-10** | P1/P2 | 后端+前端 | 单柜级 `sharedMemberIds` 权限表与前端隐私共享配置 | `V4__*.sql`, `SpaceDomainService`, `ItemDomainService`, 家具共享 UI | ARCH-06 | 1.5d | 受限柜体内物品在 `MEMBER`/`VIEWER` 快照与搜索结果中不可见 |

> **给测试工程师（`屋企3D收纳-资深测试工程师`）的同步重点**：  
> 重点围绕 **ARCH-01 ~ ARCH-05** 建设安全与并发自动化用例（并发抢占 `take/return` 409 用例、跨屋企 `objectKey` 与私有柜越权用例、登录爆破 429 用例、HNSW 检索结果跨户零泄漏用例），并在 **ARCH-08** 合并时使用 30 柜/500 物品压测 Fixture 校验 `stownest_frontend_draw_calls <= 35` 与内存无泄漏。
