# 01. StowNest 系统架构设计（前后端分离与模块化隔离）

## 1. 总体前后端分离架构

StowNest 采用**独立移动客户端 + Java 模块化服务端**的前后端分离架构：
- **移动客户端 (`apps/mobile`)**：首发独立 Android App（`Capacitor 9 + Vue 3 + TypeScript + Three.js`），同一套工程可无痛构建为 iOS App。
- **后端服务 (`apps/server`)**：基于 `Java 21（开启虚拟线程） + Spring Boot 4.1.3` 构建，采用 6 个 Maven 子模块实现业务、鉴权、持久层与 AI 引擎彻底隔离。

```mermaid
flowchart TD
    subgraph MobileClient["独立客户端 apps/mobile (Android 首发 / iOS 扩展)"]
        VueUI["Vue 3 + Tailwind v4 UI 层 (三段式 Bottom Sheet / 阻尼滑块)"]
        Pinia["Pinia 状态中心 + 离线快照缓存规划"]
        ThreeEngine["SpaceViewportEngine (Three.js 按需渲染 / Pin 复用投影)"]
        NativeBridge["Capacitor Native Bridge (Haptics / Camera / 本地通知)"]
    end

    subgraph Backend["Java 后端 apps/server (Java 21 + Spring Boot 4.1.3)"]
        ApiLayer["stownest-api: REST Controllers + SSE 实时事件流 + OpenAPI 3"]
        AuthLayer["stownest-auth: Sa-Token (Boot 4) + @RequireHouseholdRole RBAC 切面"]
        DomainLayer["stownest-domain: MyBatis-Plus + Flyway + 5层空间模型"]
        AiSpi["stownest-ai-spi: 纯 Java 端口契约 (VisionScanPort / EmbeddingPort / StewardAgentPort)"]
        AiScope["stownest-ai-agentscope: AgentScope Java 2.0.5 适配与隔离层"]
        CommonLayer["stownest-common: ApiResponse / BizException / HouseholdRole / Context"]
    end

    subgraph Infra["基础设施与存储"]
        PG["PostgreSQL 17 + pgvector + pg_trgm"]
        Redis["Redis 7 (Sa-Token 会话 + 家庭角色缓存)"]
        MinIO["S3 / MinIO 对象存储 (客户端 Presigned 直传)"]
        Providers["外部多模态视觉 / Embedding 模型 (后置按需接入)"]
    end

    VueUI --> Pinia
    Pinia --> ThreeEngine
    VueUI --> NativeBridge
    Pinia -->|HTTPS REST + SSE| ApiLayer
    NativeBridge -->|Presigned URL 直传照片| MinIO

    ApiLayer --> AuthLayer
    ApiLayer --> DomainLayer
    ApiLayer --> AiSpi
    ApiLayer --> CommonLayer
    AuthLayer --> CommonLayer
    DomainLayer --> AuthLayer
    DomainLayer --> CommonLayer
    AiScope --> AiSpi
    ApiLayer -.->|运行时装配实现类| AiScope

    AuthLayer --> Redis
    DomainLayer --> PG
    ApiLayer --> MinIO
    AiScope -.->|STOWNEST_AI_MODE=agentscope| Providers
```

---

## 2. 前端架构分层 (`apps/mobile`)

| 分层 | 模块路径 | 职责边界与性能基线 |
| :--- | :--- | :--- |
| **表现层** | `src/components/*.vue` | 严格继承 [屋企3D收纳_3d.html](../prototype/屋企3D收纳_3d.html) 的日式暖木建筑风与 4 项标志微交互；移动端采用三段式可拖拉 Bottom Sheet（收起 15% / 半屏 46% / 展开 85%）。 |
| **状态层** | `src/stores/useSpaceStore.ts` | 管理当前屋企（支持跨多家庭切换）、当前房间、聚焦家具与抽屉 `compartmentId`、滤镜（常规/临期/换季）、轻透视及本地/远程同步状态。 |
| **3D 渲染层** | `src/engine/SpaceViewportEngine.ts` | 与 Vue 响应式完全解耦的纯 TypeScript Three.js 类：<br>1. **按需渲染（Dirty-Flag）**：仅在镜头插值、抽屉滑出动画、拖拽或视图状态变更时请求 `requestAnimationFrame`，静止后自动停帧省电；<br>2. **多抽屉独立动画**：单件家具内每个 `Compartment` 拥有独立网格组并按各自 `slideDir` 平滑滑出；<br>3. **Pin 节点复用**：引擎仅计算屏幕 2D 投影坐标输出，Vue 组件用 `v-for` + CSS `transform: translate3d(...)` 更新位置，避免每帧重建 DOM。 |
| **原生桥接层** | `src/services/nativeBridge.ts` | 封装 Capacitor 插件：`Haptics`（竖向阻尼滑块切房刻度震动）、`Camera`（AI 拍照识物）、`LocalNotifications`（根据 `expireAt` 预约本地临期提醒），桌面浏览器下自动安全降级。 |
| **网络层** | `src/services/apiClient.ts` | 统一附加 Sa-Token 鉴权头与显式 `X-Household-Id` 请求头，支持 Phase 0 本地 Mock 与后端联调无缝切换。 |

---

## 3. 后端 Maven 6 模块依赖拓扑与 Jackson 2/3 共存隔离原则

### 模块依赖有向无环图

- `stownest-common`：无 Spring Web/DB 依赖，提供统一返回体、异常枚举、`HouseholdRole` 等级枚举与 `HouseholdContext`。
- `stownest-auth` → `stownest-common`：负责 Sa-Token 跨端会话认证与多家庭角色校验切面，通过 `HouseholdMemberRoleLoader` SPI 向外解耦查库逻辑。
- `stownest-domain` → `stownest-common`, `stownest-auth`：MyBatis-Plus 实体、Mapper、Flyway SQL 迁移与 `DbHouseholdMemberRoleLoader`。
- `stownest-ai-spi`：**纯 Java 21 模块**（零 Spring、零 AgentScope 依赖），定义 `VisionScanPort`、`EmbeddingPort`、`StewardAgentPort` 及纯 Java `record` DTO。
- `stownest-ai-agentscope` → `stownest-ai-spi`：**全仓库唯一引入 `io.agentscope:agentscope-core` 的模块**。
- `stownest-api` → 聚合以上 5 个模块：REST Controllers、按 `householdId` 分组的 SSE 推送、S3 预签名客户端、springdoc 3.x 与全局异常处理。

### Spring Boot 4 + AgentScope Java 2.x 隔离硬性规范

Spring Boot 4.1.3 默认采用 **Jackson 3 (`tools.jackson.databind.*`)**，而 `agentscope-core:2.0.5` 内部使用 **Jackson 2 (`com.fasterxml.jackson.databind.*`)**。两者包名相互独立，但在工程上必须严格守住以下边界：
1. **禁止引入 All-in-One 与 Boot 3 Starter**：只引入模块化 `io.agentscope:agentscope-core`，不引 `io.agentscope:agentscope` 或 `agentscope-spring-boot-starter`，在 `AgentScopeAiConfiguration` 中显式编写 `@Bean` 手动装配。
2. **严禁泄漏 AgentScope 类型**：`stownest-domain`、`stownest-api` 与 `stownest-auth` 源码中禁止出现任何 `import io.agentscope.*`。所有 `Msg` / 事件 / 多态对象必须在 `stownest-ai-agentscope` 内部转换为 `stownest-ai-spi` 的纯 Java `record` 再向上返回，彻底免疫 Jackson 3 多态 `type` 字段冲突问题。
3. **Sa-Token Redis 插件选型**：使用 `sa-token-spring-boot4-starter`（自带 `sa-token-jackson3`）搭配 `sa-token-redis-template`，禁止引入依赖 Jackson 2 的 `sa-token-redis-jackson`。

---

## 4. 分期演进路线

| 阶段 | 核心目标 | 后端 AI 模块状态 | 前端客户端状态 |
| :--- | :--- | :--- | :--- |
| **阶段 0（骨架，已完成）** | 设计契约定型 + 双端骨架跑通编译与测试 | `STOWNEST_AI_MODE=mock`，SPI 契约 + AgentScope 隔离边界验证完毕 | 原型能力 Vue 3 模块化落地 + Mock 多家庭/多抽屉交互闭环 |
| **阶段三（当前；`v0.2.0-m2.2` 已发布）** | 「搭空间」SpaceBuilder Phase A/B、单柜隐私 V10（PR #71，未合入）、离线只读（PR #70，未合入）、二期 36 图标（未接入前端）；每阶段收口发 Release | AI 仍全 Mock：`STOWNEST_AI_MODE` 未驱动真实 provider | 空间编辑 / 物品生命周期 / 混合寻物 / SSE 同步已上线；隐私前端、二期图标、离线持久化待补 |
| **一期（MVP）** | 3D 空间编辑 + AI 拍照识物 + 关键词/语义寻物 + 多家庭共享 | 接入真实多模态模型完成 `VisionScanPort` 与 `EmbeddingPort`（写入 `items.embedding`） | 对接真实 API、相机压缩直传 MinIO/OSS、离线缓存与 Android APK 打包 |
| **二期（管家 Agent）** | 屋企 AI 收纳管家（巡检临期、换季清点、人机确认调仓） | 激活 `StewardAgentPort` 下的 `AgentScope ReActAgent / HarnessAgent`，按 `(householdId, userId)` 隔离会话 | 对话式管家抽屉 + SSE 流式展示规划步骤与一键确认卡片 |

> 分期目标的真实完成度以 `docs/project-status-2026-12-16.md` 与 `docs/handover/` 为准；上表「一期/二期」是**目标描述**，不代表已交付。
