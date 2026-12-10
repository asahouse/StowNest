# StowNest（屋企 3D 收纳）质量保障与测试文档中心（`docs/qa/`）

> 对齐基线：M0 战略拍板（`DEC-02/03/04/05`）+ Lane D 美术与 PO 冻结视觉门禁（`v1.2`）
> 目标平台：独立 `Android 10 (API 29)+`（先发签名内测 APK，后续扩展 iOS）+ 全自建 Docker Compose 后端（PostgreSQL 17 `pgvector` + Redis 7 + 自建 RustFS + HTTPS/TLS 反代）+ `stownest-ai-spi` / `AgentScope Java 2.0.5`

## 1. 文档索引

| 文档 | 版本 | 核心内容 |
| :--- | :---: | :--- |
| [00-qa-standards-and-templates.md](./00-qa-standards-and-templates.md) | `v1.1` | 跨角色 RACI、测试计划模板、用例编写规约、缺陷分级 SLA、Go/No-Go 发布准出模板（含 `DEC-05` 四项强验收） |
| [01-test-case-matrix.md](./01-test-case-matrix.md) | `v1.1` | 跨家庭 RBAC 矩阵、认证限流、5 层空间结构、乐观锁、混合检索、AI/RustFS、SSE 容灾与 `QA-BUG-001~020` 基线缺陷总表 |
| [02-automation-e2e-plan.md](./02-automation-e2e-plan.md) | `v1.1` | L1~L4 测试金字塔：后端 JUnit5+ArchUnit+Testcontainers、前端 Vitest、Playwright E2E、Appium 真机、k6 压测与 `dr-compose` 容灾演练 |
| [03-uiux-3d-simulation-plan.md](./03-uiux-3d-simulation-plan.md) | `v1.2` | 4 项既定交互基线、3D 渲染与 RUM SLA、`THREE.NoToneMapping` (`SRGBColorSpace`) 锁定、WCAG AA 色值、Golden Screenshots（5 核心 + 4 状态） |

## 2. 仓库自动化工程入口

| 层级 | 工程路径 | 常用执行命令 |
| :--- | :--- | :--- |
| 后端 L1 单测 & ArchUnit 守卫 | `apps/server/` | `mvn test "-DexcludedGroups=expected-red-baseline"` |
| 后端基线缺陷回归红灯组（`QA-BUG-001~008`） | `apps/server/` | `mvn test "-Dgroups=expected-red-baseline"` |
| 前端 Vitest 单元测试与契约守卫 | `apps/mobile/` | `pnpm type-check; pnpm test` |
| Playwright 多视口 E2E & Golden Screenshots | `tests/e2e/` | `npx tsc --noEmit; pnpm test; pnpm test:visual` |
| k6 性能压测与 5,000 物品向量造数 | `tests/perf/` | `k6 run tests/perf/hybrid-search-load.js` |
| 全自建 Docker Compose 容灾演练（`DEC-05`） | `tests/perf/dr-compose/` | `pwsh/powershell -File tests/perf/dr-compose/dr-pg-backup-restore.ps1` |
