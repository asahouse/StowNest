## 变更摘要 (Summary)
<!-- 说明本 PR 解决的缺陷、架构任务或交付范围 -->

## 架构红线自检 (Architecture Guardrails)
- [ ] **AI 隔离**：`stownest-ai-spi` 保持纯 Java 零 Spring / AgentScope 依赖；未引入 Spring AI；`AiSpiIsolationTest` 与 `ArchitectureBoundaryTest` 全绿。
- [ ] **多屋企 RBAC**：Session 未存储 `currentHouseholdId`；所有 `/api/v1/households/{householdId}` 接口均声明 `@RequireHouseholdRole` 且无跨屋企 IDOR 泄漏。
- [ ] **并发与持久化**：变更物品状态已严格校验 `expectedVersion` 乐观锁；Flyway 迁移遵循 Expand-and-Contract（含 `LF` 换行）；禁止使用 `:latest` 镜像标签与硬编码生产密码。
- [ ] **移动端兼容性**：Android 保持 `minSdkVersion >= 29`（API 29+），严禁微信小程序或明文 HTTP 放行。

## 本地验证结果 (Local Verification)
- [ ] 前端 (`apps/mobile`)：`pnpm type-check`、`pnpm test`、`pnpm build` 通过
- [ ] 后端 (`apps/server`)：`./mvnw -B test` / `.\mvnw.cmd -B test` 全模块通过
- [ ] 编排与脚本：`docker compose ... config -q`、`bash -n scripts/ops/*.sh` 与 LF 换行校验通过
