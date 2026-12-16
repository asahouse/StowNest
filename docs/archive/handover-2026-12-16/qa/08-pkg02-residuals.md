# PKG-02 复验遗留（2026-12-10）

来源：`docs/qa/07-stage3-pkg02-qa-verify-report.md`（分支 `asahouse/stage3-qa-pkg02-verify` / 28fe5db，复验对象 `asahouse/stage3-pkg-02-household` / 23a0aad）。结论 **Go，无阻断项**。

## 建议开后续小修票（按优先级）

1. **N1 邀请码失败态不中性（P2，安全口径）** — `HouseholdDomainService:387/411/414`：过期码 404、格式错 400、超限 409 的组合可被用来区分「码存在但过期」与「码不存在」。建议统一为同一文案 + 同一状态码（或至少不能区分存在性）。
2. **N6 CI 守卫两处 fail-open（P2，门禁强度）** — `it/` 下非 `*IT.java` 的测试类既不执行也不计入 `expected_sum`；surefire 侧无同类守卫。建议：`it/` 目录内所有 `*Test*.java` 也纳入统计，或加一条「`it/` 内非 `*IT.java` 文件必须为空」的断言；surefire 侧补「各模块 `@Test` 求和 == surefire completed」。
3. **N2 审计载荷含用户输入 —— PO 已放宽口径（2026-12-10），不改代码**：`activity_logs.summary` 允许包含屋企名与成员昵称（对同屋企成员本非秘密）。原「标签不含用户输入」针对**指标标签与日志字段键**（基数爆炸/注入），不是审计文案。保留三条约束：① 审计文案不得进任何指标 label；② 不得对非成员可见（现有实现已满足，dissolve 行仅 service 倒查）；③ PKG-06 落地后文案不得泄漏受限柜位置。→ 本项关闭，仅作记录。
4. **N5 新 UI 无 golden（P3）** — `HouseholdManageSheet.vue` 未纳入视觉基线，建议补 1 张（成员管理态）；PO 定为随 PKG-03 一起补。

> 处置状态（2026-12-10，PO）：N1 / N5 / N6 / N7 / N8 / N9 已由 PO 开成 GitHub issue 并排进 Wave 3（N6 的 fail-open 与 N1 的邀请码可枚举优先，N5 随 PKG-03 补）；N2 口径放宽不改代码。我方等 Wave 3 派发时接手测试/守卫口径类工作。

## 记录即可（P3）

5. **N3** `HouseholdDomainService:400-407`：已是成员兑换已撤销/过期码 early-return 200 —— 无安全影响但对调用方语义含糊，建议返回 409「已是成员」。
6. **N4** 未映射路由被 `GlobalExceptionHandler:103` 兜成 500（既有缺陷，不属本笔 diff），建议后续统一 404。
7. **N7** `08-household-manage.spec.ts:117` 的 `test.skip(!healthOk)` 软跳过：CI 上若健康检查偶发失败，剧本会静默变绿。建议改用 `expect(healthOk).toBe(true)`。
8. **N8** `RedisRateLimitService:307` 花括号格式回归（可读性）。
9. **N9** `action_type` 新旧命名风格不一（`household_dissolve` vs 早期风格），建议一次性对齐。

## 任务书与实测的口径差异（非缺陷）

- 任务书说「Playwright 子集 2 + 5」，那是**剧本数**；实际执行是 08 的 10（2 剧本 × 5 视口）与 05 的 10（5 剧本 × 2 基准视口），另 15 按 `GOLDEN_VIEWPORTS` 设计 skip。
- 任务书假设 V6 已存在，实测 **V6 与 V7 都是本笔新增**，无既有迁移被改、零 checksum 漂移。
- `ci-e2e-security.yml` 的 `pnpm --dir tests/e2e test` 无 grep/project 过滤 → 8 spec × 5 project 全量执行，**无矩阵缺口**；但 CI `retries=1` 需书面化（重试会掩盖偶发失败）。
