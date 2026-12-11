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
| [15-pkg-usability-a-group-overlay.md](./15-pkg-usability-a-group-overlay.md) | `v1.0` | issue #41 §A 浮层互斥（`item:64`）：任务层单例 30+6、顶栏降级、气泡压层、状态条在文档流、面板内二级页、z 值 CI 门禁（A7）、编辑态 Pin 例外、探针不进生产包 |
| [16-first-screen-visibility-09d.md](./16-first-screen-visibility-09d.md) | `v1.0` | `item:71` / 09d 首屏可见性：启动页改 `authBooting` 状态驱动（判定完成即从 DOM 移除，不参与 z / DOM 顺序）、`elementFromPoint`+focus+真实输入三件套、两视口×两链、两条反证（常驻覆盖 / 常驻在下层都必须红）、golden 18/18 用原基线通过 |

## 2. 仓库自动化工程入口

| 层级 | 工程路径 | 常用执行命令 |
| :--- | :--- | :--- |
| 后端 L1 单测 & ArchUnit 守卫 | `apps/server/` | `mvn test "-DexcludedGroups=expected-red-baseline"` |
| 后端基线缺陷回归红灯组（`QA-BUG-001~008`） | `apps/server/` | `mvn test "-Dgroups=expected-red-baseline"` |
| 前端 Vitest 单元测试与契约守卫 | `apps/mobile/` | `pnpm type-check; pnpm test` |
| Playwright 多视口 E2E & Golden Screenshots | `tests/e2e/` | `npx tsc --noEmit; pnpm test; pnpm test:visual` |
| k6 性能压测与 5,000 物品向量造数 | `tests/perf/` | `k6 run tests/perf/hybrid-search-load.js` |
| 全自建 Docker Compose 容灾演练（`DEC-05`） | `tests/perf/dr-compose/` | `pwsh/powershell -File tests/perf/dr-compose/dr-pg-backup-restore.ps1` |
| Android 外壳 / 签名 APK 构建（层 1） | `apps/mobile/android/` | `pnpm android:assemble:debug` / `pnpm android:assemble:release`（详见 `apps/mobile/android/README.md`） |

## 3. Android 层 1 闸门归档约定（`docs/qa/artifacts/`）

每轮 Android 层 1 闸门（模拟器首帧 + logcat 断言）在 `docs/qa/artifacts/<YYYYMMDD>-<short-sha>/` 下落一份
证据，`<short-sha>` 是**被构建的那个提交**（不是归档提交自己）。目录结构固定：

```text
artifacts/20261210-e931c0b/
  APK.txt          # versionName / versionCode / commit / 构建命令 / apksigner 签名指纹
  APK.sha256       # APK 校验和
  devices.txt      # AVD 名、ro.build.version.sdk、ro.build.version.release、density、分辨率
  report.md        # 层 1 逐项结果（命令 + 实际输出 + 判定）
  screens/         # 01-first-frame.png（首屏截图）+ ui.xml（uiautomator 导出）
  logs/            # logcat-head.txt（裁剪后的关键片段，≤200 行）、notification-channel.txt
  app-release.apk  # 仅本地留档，不入库
```

**入库 / 不入库边界**

| 内容 | 入库 | 原因 |
| :--- | :-: | :--- |
| `APK.txt`、`APK.sha256`、`devices.txt`、`report.md` | ✅ | 可审阅的闸门结论与可复现元数据 |
| `screens/*.png`、`screens/ui.xml` | ✅ | 首帧与 UI 树的视觉/结构证据 |
| `logs/logcat-head.txt`（≤200 行） | ✅ | 关键断言片段，体量可控 |
| `logs/notification-channel.txt` | ✅ | 通知通道/权限的 `dumpsys` 输出（层 1 补充验证） |
| `*.apk` / `*.aab` | ❌（`.gitignore` 的 `*.apk`） | 二进制体积大，可从 `APK.txt` 的命令重建 |
| 完整 logcat（通常上千行） | ❌ | 噪声大，仅本地保留，报告里给出断言命令与计数 |
| keystore（`*.jks`/`*.keystore`）、`keystore.properties`、口令 | ❌ | 安全红线，永不入库；见 `apps/mobile/android/README.md` §5 |
| `apps/mobile/android/app/build/`、`.gradle/`、`local.properties` | ❌ | 构建产物与本机路径 |

闸门脚本与命令见 `apps/mobile/android/README.md` §9；签名配置见同文件 §5。
