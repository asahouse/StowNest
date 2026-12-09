# StowNest（屋企 3D 收纳）

以**房屋空间为核心**的整理收纳信息应用，采用前后端分离架构，面向**独立 Android App**（后续平滑扩展至 iOS）。

## 视觉与核心体验基线
- **设计语言**：日式极简暖木建筑风（Japandi / Muji Scale Model），保留暖白墙地与浅原木家具、陶土橙高亮、可选 X-Ray 轻透视开关。
- **标志性交互**：启动页、左侧竖向磁吸阻尼区间滑块（无箭头直排竖写标签，聚焦家具反色黑底「返回房间」）、右上折叠搜索与「！」空间状态提醒弹窗、移动端三段式可拖拉 Bottom Sheet。
- **核心路线**：
  - **一期**：3D 空间可视化（5 层模型与多抽屉联动）+ 拍照识物入库 + 关键词/语义混合寻物 + 多家庭交叉协同。
  - **二期**：屋企 AI 收纳管家 Agent（基于 AgentScope Java 2.x 的多步盘点与人机确认执行）。

## 仓库结构

```text
StowNest/
├── docs/
│   ├── prototype/屋企3D收纳_3d.html   # 交互视觉基线原型
│   ├── 01-architecture.md              # 总体架构与前后端分离设计
│   ├── 02-spatial-schema.md            # 5 层空间模型与参数化家具坐标系协议
│   ├── 03-database-and-rbac.md         # PostgreSQL/pgvector 表结构与多家庭交叉 RBAC
│   ├── 04-api-contract.md              # 首期核心 REST/SSE API 契约
│   └── 05-observability.md             # 全栈可观测性与 Web 可视化监控指南
├── monitoring/                         # Prometheus 与 Grafana 自动配置与预置大盘
├── scripts/                            # 含挂载 SkyWalking Java Agent 的后端启动脚本
├── apps/
│   ├── mobile/                         # Capacitor 9 + Vue 3 + TypeScript + Tailwind v4 + Three.js
│   └── server/                         # Java 21 + Spring Boot 4.1.3 + Maven 6 子模块后端
├── docker-compose.yml                  # PostgreSQL 17 (pgvector) + Redis 7 + MinIO
└── .env.example
```

## 技术栈总览
- **前端移动端 (`apps/mobile`)**：`Capacitor 9` + `Vue 3.5` + `Pinia` + `TypeScript` + `Tailwind CSS v4` + `Three.js`（按需渲染 + 复用 Pin 投影层 + 原生 Haptics/Camera/本地通知桥接）。
- **后端服务 (`apps/server`)**：`Java 21 LTS（Virtual Threads）` + `Spring Boot 4.1.3` + `Maven 多模块`：
  - `stownest-common`：通用响应、错误码、家庭角色与上下文
  - `stownest-auth`：`Sa-Token (boot4)` 跨端设备会话 + `@RequireHouseholdRole` 多家庭 RBAC 切面
  - `stownest-domain`：`MyBatis-Plus (boot4)` + `Flyway` + `PostgreSQL 17 (pgvector)` + 5 层实体
  - `stownest-ai-spi`：纯 Java AI 端口契约（零 Spring / 零第三方 AI 依赖）
  - `stownest-ai-agentscope`：隔离封装 `AgentScope Java 2.0.5`（默认 Mock 模式开箱联调）
  - `stownest-api`：REST Controllers + 按家庭分组的 SSE 事件流 + `springdoc-openapi 3.x`

## 快速启动

### 1. 启动本地基础设施
```powershell
Copy-Item .env.example .env
docker compose up -d
```

### 2. 编译与测试后端 (`apps/server`)
```powershell
cd apps/server
mvn test
# 推荐：挂载 SkyWalking Java Agent 9.8.0 启动后端（含链路追踪与日志 TID）
cd ..\..
.\scripts\start-server-with-skywalking.ps1
```
启动后访问 OpenAPI 文档：`http://localhost:8080/swagger-ui.html`

### 全栈监控 Web 可视化入口
- **SkyWalking UI（全链路追踪 & 拓扑 & 浏览器监控）**：`http://localhost:8088`
- **Grafana（业务 / AI / 3D 渲染 / JVM / PG / Redis / S3 总览大盘）**：`http://localhost:3000`
- **Prometheus（指标采集 Targets 与 PromQL 查询）**：`http://localhost:9091`

### 3. 运行与构建移动端前端 (`apps/mobile`)
```powershell
cd apps/mobile
pnpm install
pnpm dev          # 桌面/手机浏览器实时预览
pnpm type-check   # TypeScript 与 Vue 模板类型校验
pnpm build        # 生成 dist/ 生产包
```

### 4. 生成 Android 原生工程（配置好 `ANDROID_HOME` 与 Android Studio 后）
```powershell
cd apps/mobile
pnpm build
pnpm cap:add:android
pnpm cap:sync
# 打开 Android Studio 调试或打包 APK：npx cap open android
```
