# 阶段二遗留风险登记（2026-12-10）

来源：`docs/qa/05-stage2-pr-a2-acceptance-report.md` §5.3、§6（branch `asahouse/stage2-qa-verify` / b44b791）。项目负责人在 Orca item 28 拍板：**CI 跑 IT + Jackson 契约并入 PR-A3，其余登记待办**（本文件即待办登记处）。

## 并入 PR-A3（已排期，未开始）

1. **CI 跑 Testcontainers IT（关闭 R-18 的 CI 缺口）**
   - 现状：3 类 11 例 IT 需要 `.\mvnw.cmd -pl stownest-api -am verify` 才运行；`ci-server.yml` 若只跑 `mvnw test`，IT 完全不触发，R-18 的自动化收益只在本地方生效。
   - 待做：`.github/workflows/ci-server.yml`（或新增 job）增加 verify 步骤/独立 IT job，并保证 runner 上 Docker 可用。
2. **Jackson 3 原始 boolean 缺省即 400**
   - 现状：`CreateItemRequest.seasonal` 是原始 `boolean`，请求体省略该字段 → 400 `Cannot map null into type boolean`（Spring Boot 4 默认开 `FAIL_ON_NULL_FOR_PRIMITIVES`）。
   - 待做：改 `Boolean seasonal` + 服务层 `Boolean.TRUE.equals(...)`，或关 `spring.jackson.deserialization.fail-on-null-for-primitives`；补一条「省略 seasonal 应默认 false」的 IT/单测。

## 登记待办（不排期，触发条件明确）

3. **ARCH-05 媒体读路径客户端无消费者（P3，集成缺口）**
   - 现状：`SpaceDtos.ItemDto`、snapshot DTO 均无 `photoUrl` / `object_key`；`apps/mobile/src` 无 `presign` / `presign-read` 引用。后端能力已就绪但前端拿不到图。
   - 触发条件：产品要展示物品照片时，随下一阶段把 `photoObjectKey`（或短期 `photoReadUrl`）下发并在物品卡片/详情消费，同时补一张「有照片的物品」视觉基线。
4. **HNSW 在多租户过滤形态下未被规划器选中（P3，性能）**
   - 现状：4 万行语料下 `vec_hits`（`WHERE household_id=? ... ORDER BY <=> LIMIT 30`）走 `idx_items_household_comp` + top-N 排序（16.73ms），纯 ANN 路径才走 HNSW（1.37ms）；单租户 4,000 行 23ms 可接受。
   - 触发条件：单租户物品规模 >10 万时评估「先 ANN 全局 top-K 再租户过滤」或高频租户 partial HNSW 索引，并用 `hnsw.iterative_scan = relaxed_order` 保召回。
5. **`scripts/ops/*.sh` 在 Windows Git-Bash 的兼容坑（P3，环境）**
   - 现状：MSYS 会把 `/tmp/...` 转成 `C:\tmp\...`，导致 `docker cp` 与容器内 `pg_restore /tmp/restore.dump` 失败；另 `VERIFY_IMAGE` 默认 `pgvector/pgvector:0.8.0-pg17` 与 compose 的 `pg17` 不一致。
   - 待做（运维脚本，QA 未代改）：脚本头 `export MSYS_NO_PATHCONV=1`（仅 MSYS 生效，Linux CI 无副作用），`VERIFY_IMAGE` 默认统一 `pgvector/pgvector:pg17`。

## 非缺陷但需知会

- `http_server_requests_active_seconds`（Micrometer in-flight 计时器）仍保留 2 条 `uri="UNKNOWN"`，请求结束即消失，与 QA-BUG-021 的 `/error` 分发污染不同源；若纳入 SLO 面板需排除该标签。
- Testcontainers IT 与 `db/devdata` 共用 Flyway 数据源，`FlywayHnswEmbeddingIT` 会插入 320 行 `QA-ANN-*` 语料（仅存在于一次性容器内，随容器销毁）；如需更纯净再引入 `db/testdata` 或 `@Sql` 清理。
