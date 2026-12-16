# 阶段三 Wave 1 复验遗留（2026-12-10）

来源：`docs/qa/06-stage3-wave1-qa-verify-report.md`（分支 `asahouse/stage3-qa-verify` / 8c3ade0，复验对象 `asahouse/stage3-pr-a3-accounts` / ea82852）。结论 Go，无产品级阻断。

## CI-1（合入后第一笔必修）

`ci-server.yml` 的 `server-integration` job 防假绿断言为「4 类白名单 + `completed>=13` + `skipped==0`」：
- 未含 `PasswordResetAndChangeIT`（4 例）；该类若改名/移出 `**/*IT.java`/`@Disabled`，completed 恰为 13 → CI 仍绿，PKG-01 的核心账号 IT 一条没跑。
- 本分支 IT 已到 8 类 25 例，「补成 5 类/阈值 17」会立刻过期。
- 建议：由源码 `ls apps/server/stownest-api/src/test/java/**/it/*IT.java` 反推类清单、阈值用各类 `@Test` 计数求和；报告 §2.7 有可直接替换的 yaml 片段。

## QA-N1（文档级，P3）

`reset` 的 410 `PASSWORD_RESET_TOKEN_EXPIRED` 在默认 NoOp 通道下 HTTP 层不可达：`AuthDomainService.java:323` 先判 `smsCodePort.channelAvailable()`（恒 503），`:340` 才判过期。现由单测 + `@MockitoBean SmsCodePort` 的 IT 覆盖。建议在 API 文档注明「未配置短信通道时 reset 统一 503」，或把过期判定前移到通道判定之前。

## QA-N2（P3，状态语义）

`apps/mobile/src/stores/useSpaceStore.ts:274` 的 `logout()` 把 `backendMode` 置 `'mock'`，语义应为 `'online'`（已配置后端、只是未登录）。无用户可见错误，但会污染 Family 面板状态文案。

## QA-N3（P3，死代码进包）

`useSpaceStore.ts:370` 的 `switchDemoAccount` 仍硬编码 `'stownest123'`；UI 已被 `import.meta.env.DEV` 门控不可达，但生产 bundle 里带着明文 demo 口令。建议 `import.meta.env.DEV` 包裹整段实现或条件导出，让打包期摇树移除。

## QA-N4（P3，用例补充）

`ItemCreateSeasonalContractIT` 建议补三条：显式 `false` → 200 且落库 false、`"false"` → 400、400 之后 `items` 行数不变（不落库）。本次 QA 已用原始 curl 实测覆盖，未改产品代码。
