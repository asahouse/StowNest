# StowNest（屋企 3D 收纳）自动化与 E2E 测试工程方案

> 文档版本：v1.1
> 编写角色：屋企3D收纳-资深测试工程师
> 创建日期：2026-12-09（v1.1 更新于 2026-12-09）
> 技术栈与 M0 拍板基线：
> - 前端 & 原生壳：`Capacitor 9.1.1 + Vue 3.5 + TypeScript + Tailwind CSS 4 + Pinia 4 + Three.js 0.187 + Vite 8.4`（**`DEC-04`：`Android 10 (API 29)+` 先发签名内测 APK**，后续扩展 iOS）
> - 后端 & 全自建部署：`Java 21 + Spring Boot 4.1.3 + MyBatis-Plus 3.5.19 + Sa-Token 1.46.0 + PostgreSQL 17 (pgvector + pg_trgm) + Redis 7 + Flyway + AgentScope Java 2.0.5 (stownest-ai-spi)`（**`DEC-03`：手机号/用户名 + Argon2id 预留短信位**；**`DEC-02`：AI 限流 10次/分 & 100次/日**；**`DEC-05`：全自建 Docker Compose 含 RustFS**）

---

## 1. 测试金字塔与分层质量门禁

针对当前「后端仅 2 个测试类 3 个单测、前端/E2E/压测工程均为 0」的现状，规划四层自动化测试体系与门禁标准：

| 测试层级 | 技术栈 | 目标覆盖范围 | 执行触发时机 | 单次耗时目标 | 准出覆盖率 / 门禁指标 |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **L1 单元测试** | 后端：JUnit 5 + Mockito + AssertJ + ArchUnit<br>前端：Vitest + Vue Test Utils + MSW | Domain Service 纯逻辑、Aspect 切面、SPI 隔离、Pinia Store、Three.js 状态机、效期算法 | 本地开发 & 每次 PR 提交 | `< 90s` | 后端 Domain/Auth 行覆盖 `>= 85%`；前端 Store/Util `>= 80%` |
| **L2 切片与集成测试** | 后端：`@WebMvcTest` + `@MybatisPlusTest` + **Testcontainers** (`pgvector/pgvector:pg17` + `redis:7-alpine` + Flyway) | 9 个 Controller HTTP 状态与序列化、SQL/pgvector/trgm 查询、乐观锁、Redis 缓存驱逐 | PR Gate（需 Docker） | `< 3min` | 全量 `@RequireHouseholdRole` 403/200 矩阵 100% 绿灯 |
| **L3 E2E 与真机混合测试** | Web/Mobile 视口：**Playwright** (SwiftShader WebGL)<br>Android 原生：**Appium 2 + UiAutomator2** | 4 项交互基线、双标签页 SSE 实时同步、离线回退 Mock、Camera/Haptics/Notifications 原生桥接 | 合并主干 & Nightly | `< 8min` | P0 主路径 100% 通过；0 Console Error；WebGL 上下文无报错 |
| **L4 性能与稳定性压测** | **k6** + Grafana/Prometheus/SkyWalking 联动采集 | 500 并发 SSE 广播延迟、100 VU 混合语义检索、`30min` 浸泡稳定性 | 发版前 RC 压测 | `30min` | 混合检索 P95 `< 250ms`；SSE P95 到达 `< 500ms`；0 内存泄漏 |

---

## 2. 后端自动化测试工程设计（`apps/server`）

### 2.1 Maven 构建与双生命周期规范
当前 `apps/server` 为 6 模块 Maven 聚合工程，依赖宿主机 `mvn.cmd`（Maven 3.9.6）且运行于 JDK 25（编译目标 Java 21）。工程规范建议如下：
1. **补齐 Maven Wrapper**：在 `apps/server/` 接入 `mvnw` 与 `mvnw.cmd`，消除不同开发者与 CI 节点路径差异。
2. **Surefire 与 Failsafe 严格分层**：
   - `maven-surefire-plugin`：仅运行 `*Test.java`（L1 单元测试 + `@WebMvcTest` + ArchUnit，零 Docker 依赖，秒级反馈）。
   - `maven-failsafe-plugin`：仅运行 `*IT.java`（L2 Testcontainers 真实 PG17 pgvector + Redis 7 + S3 集成测试），通过 `mvn verify` 执行。
3. **测试工具依赖治理（建议在父 `pom.xml` `<dependencyManagement>` 统一声明）**：
   - `org.springframework.boot:spring-boot-starter-test`（Spring Boot 4.1.3 含 JUnit 5、Mockito、AssertJ、JsonPath）
   - `org.springframework.boot:spring-boot-webmvc-test`（Spring Boot 4 独立出的 `@WebMvcTest` 切片包，如 Boot 4 模块化拆分需核实坐标）
   - `org.springframework.boot:spring-boot-testcontainers` + `org.testcontainers:junit-jupiter` + `org.testcontainers:postgresql` + `com.redis:testcontainers-redis`（或 `GenericContainer("redis:7-alpine")`）
   - `com.tngtech.archunit:archunit-junit5`（守护模块隔离边界）

### 2.2 6 模块测试目录与覆盖规划

```text
apps/server/
├── stownest-common/src/test/java/com/stownest/common/
│   ├── security/HouseholdRoleTest.java              # 角色等级比较 atLeast() 全组合矩阵
│   └── context/HouseholdContextTest.java            # ThreadLocal 设置、读取与 clear() 隔离
├── stownest-auth/src/test/java/com/stownest/auth/
│   ├── aspect/HouseholdPermissionAspectTest.java    # 从 api 下沉：参数/Header冲突、缺失、非数字、ThreadLocal异常清理
│   └── service/HouseholdRoleCacheServiceTest.java   # 正缓存10m、负缓存__NONE__ 1m、脏值自愈、evict即时失效
├── stownest-ai-agentscope/src/test/java/com/stownest/ai/agentscope/
│   ├── adapter/MockVisionScanAdapterTest.java       # 关键词分支、bbox [0,1] 边界、provider 标识
│   └── adapter/MockEmbeddingAdapterTest.java        # 1024维单位向量归一化、跨屋企隔离盐值差异
├── stownest-domain/src/test/java/com/stownest/domain/
│   ├── service/AuthDomainServiceTest.java           # 手机号/用户名双标识、Argon2id 哈希与平滑迁移、注册冷启动、禁用账号拦截
│   ├── service/HouseholdDomainServiceTest.java      # 邀请码生成/过期/耗尽/并发超用/唯一OWNER保底/RoleCache驱逐
│   ├── service/ItemDomainServiceTest.java           # 过期日期优先级、乐观锁并发409、take/return状态机、日志记录
│   ├── service/SpaceDomainServiceTest.java          # vec3解析容错、sortOrder排序、面积计算、snapshotVersion递增
│   └── mapper/ItemMapperIT.java                     # [IT] PG17 pgvector + pg_trgm 混合检索与跨屋企隔离真库验证
└── stownest-api/src/test/java/com/stownest/api/
    ├── architecture/ArchitectureBoundaryTest.java   # ArchUnit：禁止 SPI 引 AgentScope/Spring；禁止 Controller 跨层调 Mapper
    ├── controller/AuthControllerSliceTest.java      # @WebMvcTest：CORS、Sa-Token、参数校验400、GlobalExceptionHandler
    ├── controller/RbacMatrixControllerIT.java       # [IT] 9个Controller × 6种身份 全端点HTTP状态矩阵
    ├── integration/AbstractIntegrationTest.java     # [IT] 单例 Testcontainers (pgvector:pg17 + redis:7-alpine + Flyway)
    ├── integration/ConcurrentOptimisticLockIT.java  # [IT] CountDownLatch 多线程并发 take/return/join 冲突验证
    ├── integration/RateLimitControllerIT.java       # [IT] AI 限流 10次/分 & 100次/日 429 拦截与登录防爆破验证
    ├── integration/RustFsMediaIT.java               # [IT] 自建 RustFS 自动建桶、大图片校验与孤儿图片回收测试
    └── integration/SseEventIsolationIT.java         # [IT] 跨屋企 SSE 订阅隔离与连接数 Metric 回收验证
```

### 2.3 关键测试样板规范

#### (1) L2 单例 Testcontainers 基类设计（`AbstractIntegrationTest.java`）
由于 `V1__init_schema.sql` 使用了 `CREATE EXTENSION IF NOT EXISTS vector;` 与 `pg_trgm`，**禁止使用标准 `postgres:17` 镜像或 H2 内存库**（H2 无法模拟 `VECTOR(1024)`、`ILIKE`、`pg_trgm` 与 `<=>` 余弦操作符），必须使用 `pgvector/pgvector:pg17`：

```java
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
public abstract class AbstractIntegrationTest {

    static final PostgreSQLContainer<?> POSTGRES =
            new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg17")
                    .asCompatibleSubstituteFor("postgres"))
                    .withDatabaseName("stownest_test")
                    .withUsername("stownest")
                    .withPassword("stownest_test_pwd");

    static final GenericContainer<?> REDIS =
            new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
                    .withExposedPorts(6379);

    static {
        POSTGRES.start();
        REDIS.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        // 保持与 application.yml 一致的 stringtype=unspecified，确保 PG vector literal 自动转型
        registry.add("spring.datasource.url", () -> POSTGRES.getJdbcUrl() + "&stringtype=unspecified");
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("stownest.ai.mode", () -> "mock");
    }
}
```

#### (2) ArchUnit 架构红线守护（`ArchitectureBoundaryTest.java`）
持续守卫「AI 隔离」与「分层架构」不被破坏：
- **规则 1**：`com.stownest.ai.spi..` 包严禁依赖 `io.agentscope..`、`org.springframework..` 或任何 `ai.springframework..` 包。
- **规则 2**：除 `stownest-ai-agentscope` 之外，其余 5 个模块任何类不得 `import io.agentscope..`；全仓库严禁出现 `org.springframework.ai..`。
- **规则 3**：`com.stownest.api.controller..` 不得直接依赖 `com.stownest.domain.mapper..`，必须经 `Service` 或 `Port`。
- **规则 4**：所有位于 `/households/{householdId}` 路径前缀下（除 `listMyHouseholds` / `create` / `join`）的 Controller 端点方法，必须标注 `@RequireHouseholdRole`。

---

## 3. 前端单元测试工程设计（`apps/mobile`）

### 3.1 工具链选型（原生兼容 Vite 8 + Vue 3.5 + TS 5.8）
建议在 `apps/mobile/package.json` 的 `devDependencies` 中引入：
- `vitest` + `@vitest/coverage-v8`（直接复用 `vite.config.ts` 的 `@` 别名与 Vue 插件）
- `@vue/test-utils` + `happy-dom`（轻量 DOM 模拟环境，支持 `window`、`localStorage`、`PointerEvent`）
- `msw`（Mock Service Worker，拦截 `fetch` 请求模拟 `apiClient` 成功、401/403/409/500 及离线异常）

规划新增脚本：`pnpm test` (`vitest run`)、`pnpm test:watch`、`pnpm test:coverage`（开启阈值校验）。

### 3.2 测试文件规划与核心断言设计

```text
apps/mobile/src/__tests__/
├── setup/
│   ├── vitest.setup.ts               # Mock ResizeObserver、matchMedia、requestAnimationFrame、Capacitor
│   └── mockWebGL.ts                  # Mock Three.js WebGLRenderer / CanvasRenderingContext2D
├── types/
│   └── spatial.spec.ts               # futureIsoDate 跨时区/闰年验证、getDaysUntilExpiry、isExpiringSoon 30天临界值
├── services/
│   ├── apiClient.spec.ts             # Token 持久化、X-Household-Id 注入、非OK错误解析、SSE流分片与事件解析
│   └── nativeBridge.spec.ts          # 非原生平台静默跳过、原生平台 Haptics/Camera/LocalNotifications 调用与权限拒绝降级
├── stores/
│   └── useSpaceStore.spec.ts         # bootstrap 鉴权自愈、离线自动回退 mock、跨屋企切换、VIEWER拦截、toggleTakeItem、addItem
├── engine/
│   └── SpaceViewportEngine.spec.ts   # Dirty-Flag 休眠、聚焦与抽屉滑出、X-Ray 材质、拖拽阈值<6px、dispose清理、contextlost
└── components/
    ├── SplashScreen.spec.ts          # 2300ms 自动退出、点击提前跳过清 timer、重播重新触发计时
    ├── RoomScrubber.spec.ts          # 阻尼曲线公式、拖动跨停靠点触发switchRoom+触觉、聚焦反色「返回XX」点击回退
    ├── TopOverlayBar.spec.ts         # 搜索默认折叠、互斥弹窗、关键字过滤、点击警报切换三镜头
    ├── BottomSheetPanel.spec.ts      # 三挡高度切换、4 Tab 切换、清单过滤与排序、成员切换与邀请码
    └── PhotoScanModal.spec.ts        # 预设填入、触发AI识物、校验必填提交后重置表单
```

### 3.3 高价值难点前端单测指引
1. **日期与时区确定性测试（`spatial.spec.ts`）**：
   使用 `vi.useFakeTimers()` 固定测试时钟为 `2026-12-09T01:30:00+08:00`（UTC 前一日 `17:30`），验证 `futureIsoDate(1)` 与 `getDaysUntilExpiry` 的一致性（暴露并固定回归 `QA-BUG-009` 跨时区偏移 Bug）。
2. **`useSpaceStore.spec.ts` 状态机与并发覆盖**：
   - `bootstrap()`：Mock `/health` 失败 -> 验证 `backendMode === 'mock'` 且保留 2 套本地屋企；Mock localStorage 存有失效 Token -> `/auth/me` 返回 401 -> 自动清空 Token 并回退 `login('demo', 'stownest123')`。
   - `subscribeHouseholdEvents`：模拟 SSE 推送 `item-changed` 事件 -> 验证仅当 `payload` 到来时触发 `getSnapshot` 与 `showToast('实时同步：...')`。
3. **`SpaceViewportEngine.spec.ts` WebGL 无头单测**：
   - 通过 `vi.mock('three', ...)` 替换 `WebGLRenderer`（保留真实的 `Scene`、`OrthographicCamera`、`Vector3`、`BoxGeometry`、`MeshStandardMaterial` 几何计算，仅 Mock GL 上下文渲染与 `info` 对象）；
   - 验证 `syncState` 后执行有限帧动画直至 `moving === false` 后不再递归调用 `requestAnimationFrame`（验证 Dirty-Flag 节能特性）；
   - 验证模拟拖拽位移 `dx=40`（`dist >= 6px`）仅修改 `targetYaw`/`targetPitch` 而不触发 `onSelectFurniture`；位移 `dx=2`（`dist < 6px`）才触发 Raycaster 点击回调；
   - 验证 `dispose()` 与房间切换后，所有创建的 `Geometry` 与 `Material` 的 `dispose()` 被全部调用（防 GPU 内存泄漏）。

---

## 4. Playwright E2E 自动化测试工程（`tests/e2e/`）

### 4.1 工程目录与多视口配置

```text
tests/e2e/
├── package.json                      # @playwright/test
├── playwright.config.ts              # 多端视口 Matrix + SwiftShader WebGL 启动参数
├── fixtures/
│   └── stownest.fixture.ts           # 封装双端账号上下文 (demoContext / momContext)、后端健康等待与数据重置
├── pages/
│   ├── SpaceShellPage.ts             # Page Object：开屏、顶部栏、RoomScrubber、Canvas 交互坐标
│   └── BottomSheetPage.ts            # Page Object：抽屉拖拽挡位、4-Tab、AI 拍照弹窗
└── specs/
    ├── 01-splash-and-baselines.spec.ts   # 4 项交互基线端到端验证
    ├── 02-cross-household-rbac.spec.ts   # demo/mom/dad 切换与 1001/1002 屋企权限验证
    ├── 03-sse-dual-context-sync.spec.ts  # 双独立浏览器 Context SSE 实时同步 + 隔离验证
    ├── 04-offline-fallback.spec.ts       # 拦截 /api/v1/health 模拟离线降级 mockHousehold
    ├── 05-ai-scan-and-search.spec.ts     # AI 识物入库 -> PG 持久化 -> 刷新保留 -> 搜索定位飞镜
    └── 06-responsive-visual.spec.ts      # 多视口布局无遮挡 + Golden Snapshot 视觉对比
```

#### `playwright.config.ts` 关键配置（WebGL 无头稳定渲染）
- **Chromium 启动参数**：`--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`（保障无独立显卡 CI 环境下的 Three.js 正常渲染与截图比对）。
- **视口矩阵（Projects）**：
  - `android-compact`：`360 × 640`, `deviceScaleFactor: 2`, `hasTouch: true`（低端小屏触控）
  - `android-golden`：`390 × 844`, `deviceScaleFactor: 2`, `hasTouch: true`（Lane D 视觉对齐主视口）
  - `android-standard`：`412 × 915`, `deviceScaleFactor: 2.625`, `hasTouch: true`（主流 Pixel / Android 旗舰比例）
  - `tablet-portrait`：`768 × 1024`, `deviceScaleFactor: 2`, `hasTouch: true`（大屏断点 `md:`）
  - `desktop-preview`：`1440 × 900`, `hasTouch: false`（Web 预览分栏）
- **全栈 E2E / CI 后端启动环境变量约定**：启动后端服务前须显式设置 `STOWNEST_LOGIN_IP_LIMIT=400`（默认 `20 次 / 300 秒 / IP` 会在本地回环多上下文 Playwright 自动登录时被打满，触发 429 并使前端回退 mock 模式）。

### 4.2 建议前端补充的稳定 `data-testid` 契约清单
为消除中文文案微调或 Tailwind 类名变动导致的 E2E 脆弱性，建议架构师在下一轮迭代给关键组件加入以下 `data-testid` 属性（零视觉影响）：

| 组件 | 建议 `data-testid` | 说明 |
| :--- | :--- | :--- |
| `SplashScreen.vue` | `splash-overlay`、`splash-enter-btn`、`splash-progress` | 开屏遮罩、进入按钮、进度条 |
| `TopOverlayBar.vue` | `replay-splash-btn`、`household-switcher`、`household-option-{id}`、`alert-toggle-btn`、`alert-popover`、`lens-btn-{normal\|expiry\|seasonal}`、`search-toggle-btn`、`search-input` | 顶部栏各交互控件 |
| `RoomScrubber.vue` | `room-scrubber-track`、`room-scrubber-thumb`、`room-label-{id}` | 左侧阻尼轨道与竖排房间按钮 |
| `SpaceCanvas.vue` | `space-canvas`、`pin-{furnitureId}`、`xray-toggle-btn`、`camera-reset-btn` | 3D 画布、投影标签、透视与重置按钮 |
| `BottomSheetPanel.vue` | `bottom-sheet`、`sheet-drag-handle`、`tab-{space\|search\|inventory\|family}`、`item-row-{id}`、`item-take-btn-{id}`、`account-switch-{username}`、`invite-btn` | 底部面板与核心操作按钮 |
| `PhotoScanModal.vue` | `photo-scan-modal`、`ai-capture-btn`、`ai-preset-{idx}`、`item-name-input`、`submit-item-btn` | AI 识物入库弹窗 |

### 4.3 核心 E2E 剧本设计

#### 剧本 A：双浏览器 Context SSE 实时同步与多屋企隔离验证（`02-sse-dual-context-sync.spec.ts`）
1. 创建两个完全隔离的 `BrowserContext`（互不共享 `localStorage` 与 Cookie）：
   - `ctxDemo`：自动登录 `demo`，停留在 `1001 我的屋企`；
   - `ctxMom`：切换账号为 `mom`，同步停留在 `1001 我的屋企`；
   - `ctxThird`（隔离组）：新建第三个 Context 登录 `dad` 并切换至 `1002 父母家`。
2. 验证网络面板三者均已建立 `/api/v1/households/*/events` 且收到首帧 `connected`。
3. 在 `ctxDemo` 中聚焦 `药箱抽屉`，点击「布洛芬缓释胶囊」旁的「拿走」按钮：
   - 断言 `ctxDemo` 按钮 1 秒内变为「放回」且出现划线；
   - 断言 `ctxMom` 无需刷新页面，在 `<= 2s` 内自动弹出 Toast `实时同步：拿走了「布洛芬缓释胶囊」`，且其清单与动态日志同步更新为「我拿走了」；
   - 断言 `ctxThird`（处于 `1002 父母家`）全程**未收到**任何 `1001` 的 Toast 或事件帧。
4. 清理恢复：在 `ctxMom` 中点击「放回」，验证 `ctxDemo` 实时恢复未借出状态。

#### 剧本 B：断网与后端离线降级验证（`03-offline-fallback.spec.ts`）
1. 在页面打开前注册 `page.route('**/api/v1/health', route => route.abort('failed'))`。
2. 打开首页，跳过开屏后切到「家与我」Tab：
   - 断言右上角状态徽标显示 `本地 Mock`；
   - 断言切换房间、点击家具聚焦、开启 X-Ray、本地拍照入库一个新物品「离线测试护手霜」并标记「拿走」，所有交互正常完成且浏览器 `console.error` / `pageerror` 为 `0`。

#### 剧本 C：全栈 AI 拍照识物入库闭环与 `429` 限流兜底（`04-ai-429-fallback.spec.ts` / `05-ai-scan-and-search.spec.ts`）
1. 在 `online` 模式下模拟 `/ai/photo-scan` 返回 `429` 时，弹窗保留照片不崩溃并支持手动入库；
2. 正常返回 `200 OK` 时自动填入候选，提交后在 `page.reload()` 彻底刷新页面仍可从 `/items/search` 检索并飞镜定位。

---

## 5. Android 模拟器与真机 Appium 测试路线

### 5.1 现状评估与环境前置条件
根据基线文档，`apps/mobile` 已预装 `@capacitor/android@9.1.1`、`camera@9.0.0`、`haptics@9.0.0`、`local-notifications@9.0.0`，但本机 `ANDROID_HOME` 尚未配置、尚未执行 `pnpm cap:add:android`。因此制定三阶段渐进式原生测试路线：

### 5.2 三阶段落地路线图

| 阶段 | 前置依赖 | 测试对象与覆盖重点 | 验证手段与命令 |
| :--- | :--- | :--- | :--- |
| **Phase A：Android 10+ 工程初始化与签名内测 APK 冒烟** | 架构师完成 Android Studio / SDK 配置（**`minSdk >= 29`, Android 10+**）并执行 `pnpm cap:add:android`；配置 Release Keystore 签名与 HTTPS 域名校验 | 1. Capacitor `webDir: dist` 同步完整性<br>2. **签名内测 APK**（`DEC-04`）安装、覆盖升级保留登录态与缓存<br>3. Android 10+ WebView WebGL 2.0 与自建 HTTPS 服务连通性校验 | `pnpm build && npx cap sync android`<br>`./gradlew assembleRelease` + `adb install -r` |
| **Phase B：Appium 2 混合上下文自动化回归** | Appium 2 + `appium-uiautomator2-driver` + WebdriverIO (TypeScript) | 打通 `NATIVE_APP` 与 `WEBVIEW_com.stownest.app` 双上下文切换，重点覆盖 Playwright 无法触及的**原生能力**：<br>1. **相机权限与拍照流**：拦截系统授权弹窗（允许/拒绝），选择相机/相册回传图像经 RustFS 预签名直传至 `PhotoScanModal`<br>2. **本地通知推送**：入库 `<=30` 天临期物品（需先修复 `QA-BUG-015`），拉下系统通知栏断言收到「屋企 3D 临期提醒」<br>3. **物理触觉与返回键**：滑动 `RoomScrubber` 校验无报错；聚焦状态下按 Android 系统物理返回键应「退出特写回到区间大视野」而非直接闪退退出 App<br>4. **前后台切换 & 内存保活**：Home 切后台 30 秒再切回，校验 3D Canvas 未出现黑屏 (`webglcontextlost`) 且 HTTPS SSE 自动重连恢复 | `tests/mobile-appium/`（WebdriverIO + Appium Inspector 定位原生控件） |
| **Phase C：Android 10 (API 29)+ 真机兼容性矩阵** | 真机云测或本地设备池（覆盖 Android 10~15，最低兼容 API 29） | 覆盖高/中/低端 GPU、刘海/挖孔屏、`Android 10~15` 三档代表机型与不同字体放大档位 | 重点核查 `Safe Area` 避让、签名内测 APK 走公网/内网 HTTPS 证书、WebGL `devicePixelRatio` 帧率稳定性、软键盘弹出对 `BottomSheetPanel` 和 `PhotoScanModal` 的顶起行为 |

---

## 6. k6 并发 SSE 与混合检索压测方案（`tests/perf/`）

### 6.1 压测环境与大数据集前置准备
为防止小样本种子数据掩盖性能瓶颈，压测前通过 SQL 初始化脚本在独立压测库造数：
- **数据规模**：`10` 个屋企、`50` 个房间、`300` 件家具、`600` 个储物格、`5,000` 件物品（为全部 5,000 件物品生成随机归一化的 1024 维 `VECTOR(1024)` 向量），对比开启/关闭 `idx_items_embedding_hnsw` 索引前后的检索性能。
- **监控联动**：压测期间全程开启 Grafana (`:3000`)、Prometheus (`:9091`) 与 SkyWalking (`:8088`)，记录 JVM 虚拟线程状态、PostgreSQL 连接池占用、Redis 命中率及 GC 停顿。

### 6.2 压测场景目录与 SLA 通过标准

```text
tests/perf/
├── data/seed_perf_5k.sql             # 5,000 物品 + 1024维向量造数脚本
├── lib/auth.js                       # 登录池与 Token 复用助手
├── sse-fanout.js                     # 场景一：高并发 SSE 订阅与广播风暴压测
├── sse-tls-proxy.js                  # 场景二：HTTPS/TLS 反向代理 SSE 无缓冲与断流重连压测
├── hybrid-search-load.js             # 场景三：pg_trgm + pgvector 混合语义寻物压测
├── ai-ratelimit-verify.js            # 场景四：AI 10次/分 & 100次/日限流并发验证
├── mixed-api-soak.js                 # 场景五：全接口 30 分钟混合稳定性浸泡压测
└── dr-compose/                       # 全自建 Docker Compose + RustFS 容灾演练脚本
```

| 脚本名称 | 并发模型与施压梯度 | 核心业务操作比例 | 严苛 SLA 准出指标 |
| :--- | :--- | :--- | :--- |
| **`sse-fanout.js`** | 200 ~ 500 个虚拟用户长连接订阅 `/events`（分散至 10 个屋企）；另有 10 个写入 VU 每秒执行 5 次 `take/return` | 持续维持 SSE 流 + 触发 `item-changed` 广播（测量写请求返回到订阅端收到 `event:item-changed` 的端到端延迟） | • 建连成功率 `100%`<br>• 广播到达 P95 `< 500ms`<br>• 主动断开后 5 秒内 `stownest_sse_connections` 准确清零，无堆内存持续增长 |
| **`hybrid-search-load.js`** | 阶梯增压：`20 -> 50 -> 100 VU` 持续 `5 分钟` | 随机热词（"药"、"电池"、"冬衣"）与随机冷词（"露营灯"）混合调用 `GET /items/search?q=` | • 错误率 `< 0.1%`<br>• P95 响应时间 `< 250ms`、P99 `< 500ms`<br>• 开启 HNSW 索引后 PG CPU 峰值 `< 70%` |
| **`mixed-api-soak.js`** | 恒定 `60 VU` 持续运行 `30 分钟` | 读快照 40% + 混合搜索 25% + 拿走/放回 20% + AI 识物(Mock) 10% + 预签名 5% | • 错误率 `< 0.5%`（允许预期并发 409 冲突）<br>• Old Gen 内存无锯齿爬坡泄漏<br>• S3 探针 `stownest_s3_up` 全程为 `1` |
| **`sse-tls-proxy.js`** | `200~500 VU` 经 HTTPS/TLS 反向代理维持 SSE 长连接 `10 分钟` | 穿透 Nginx/Caddy TLS 反代 + 期间模拟反代热 reload 与每秒 5 次写入事件 | • 首帧 `< 500ms` 无代理缓冲积压<br>• 10 分钟心跳保活零意外断流；热 reload 后 100% 自动重连并补齐 `snapshotVersion` |
| **`ai-ratelimit-verify.js`** | 单账号并发 20 VU 冲刺 `/ai/photo-scan`（1 分钟 & 单日配额） | 验证 `DEC-02`（`10次/分`、`100次/日`）限流框架原子性 | • 精准仅前 10 次（分钟）/ 100 次（日）返回 `200`，第 11 / 101 次起 100% 返回 `429`，高并发零超发穿透 |

### 6.3 全自建 Docker Compose 容灾与备份恢复演练工程（`tests/perf/dr-compose/`，`DEC-05`）

针对全自建 Docker Compose 部署形态，在上线前及每次 Release Candidate 阶段执行以下 4 套自动化容灾脚本（基于独立演练 Compose 环境）：

| 演练脚本 | 验证目标 | 自动化演练与断言动作 |
| :--- | :--- | :--- |
| **`dr-pg-backup-restore.ps1`** | PG17（`pgvector`）定时 `pg_dump` / WAL 备份与冷恢复 | 写入含 1024 维向量的测试物品 -> 执行定时 `pg_dump` 与 WAL 归档 -> 清空并重建 PG17 数据卷 -> 还原备份与回放 WAL -> 验证 9 表行数、`VECTOR` 维度、HNSW/trgm 索引、自增序列及混合检索全绿。 |
| **`dr-redis-restart.ps1`** | Redis 7 AOF/RDB 持久化与故障重启自愈 | `U_DEMO` 登录并写缓存 -> 执行 `docker compose restart redis` 及 `kill` 模拟宕机重启 -> 立即校验 Sa-Token 会话不失效、角色缓存缺省自动回源重建、服务零崩溃。 |
| **`dr-rustfs-orphan-gc.ps1`** | 自建 RustFS 持久化、自动建桶、大图直传与孤儿回收 | 清空桶重启 `stownest-api` 验证自动建 `stownest-media` -> 上传 5~10MB 大图与模拟孤儿对象 -> 重启 RustFS 校验已上传对象 SHA-256 完整 -> 触发孤儿 GC 验证未引用旧图被清除、在用图零误删。 |
| **`dr-tls-sse-check.ps1`** | HTTPS/TLS 反代下 SSE 首帧无缓冲与断流重连校验 | 经 HTTPS 反代建连 `/events`，核验 `text/event-stream` 响应头与首帧 TTFF `< 500ms` 无缓冲积压，模拟断线重连后拉取 `snapshotVersion` 补齐状态。 |

---

## 7. CI/CD 流水线分层接入蓝图（与资深架构师协同）

| 流水线类型 | 触发条件 | 执行流水线阶段 | 失败策略 |
| :--- | :--- | :--- | :--- |
| **PR Gate 流水线** | Pull Request 创建 / 更新 | 1. 后端：`./mvnw test`（含 ArchUnit + `@WebMvcTest` + Domain 单测）<br>2. 前端：`pnpm type-check && pnpm test && pnpm build`<br>3. 集成：`./mvnw verify -Dgroups=rbac-it`（仅跑核心 Testcontainers RBAC 矩阵） | 任一失败即阻断合并（Blocking） |
| **Nightly 夜间回归** | 每日 `02:00` 定时 | 1. 后端全量 `./mvnw verify`（含并发锁/SSE/pgvector 真库测试）<br>2. 启动完整 `docker-compose` + 前后端服务（后端设置 `STOWNEST_LOGIN_IP_LIMIT=400`，避免回环多上下文自动登录触发 429 回退 mock）<br>3. 运行全量 Playwright 多视口 E2E + 视觉 Diff | 失败自动归档 HTML 报告、Playwright Trace/截图并通知团队 |
| **Release Candidate 门禁** | 发布 Tag / 提测分支 | 1. 全量 E2E 通过<br>2. 运行 k6 `hybrid-search-load` & `sse-fanout` 性能基线校验<br>3. Android Debug/Release APK 构建 + Appium 核心原生冒烟 | 产出测试报告，提交《Go/No-Go 版本发布验收报告》审批 |
