# 阶段发版硬规：按处理阶段打包签名 APK 发布 GitHub Release 与版本说明（2026-12-12）

> 来源：项目负责人要求 + `StowNest-PO` 裁定（`msg_58740833ae34`，2026-12-12）。

## 1. 阶段发版节奏与规划

- **首个阶段版 `v0.2.0-m2.1`（Pre-release）**：在 **PR #60 与 PR #61 合入 `master` 后立即执行**，作为阶段三迄今 P0 核心业务闭环与 P0 可用性（A/B/C/D 组 + 启动页 + 返回键守卫）的阶段里程碑交付。
- **后续阶段节奏**：
  - `v0.2.0-m2.2`（Pre-release）：PKG-05 二期 16 枚 SVG + PKG-06 单柜隐私 `V9` + 离线只读态完善合入后；
  - `v0.2.0`（Release）：M2 全部收口；
  - M3 / 后续按语义化版本推进。

## 2. 版本号与签名验收标准

- Git Tag 与 Android `versionName` 保持对应；
- 每次对外发布的阶段构建，`versionCode` 必须**严格单调递增**（当前 `apps/mobile/android/app/build.gradle` 为 `versionCode 1 / versionName "0.1.0"` → `v0.2.0-m2.1` 拟升为 `versionCode 2 / versionName "0.2.0-m2.1"`）；
- 必须使用同一套正式发布签名（`android:assemble:release`），支持同签名覆盖安装升级。

## 3. 产物与安全红线（零容忍）

- **附件白名单**：只允许包含正式签名 Release APK（建议命名 `StowNest-<tag>-android-release.apk`）与 `SHA256SUMS.txt`；
- **严禁上传**：debug APK、keystore、签名口令、测试账号密码、API 密钥或本机绝对路径；
- **层 1 端侧闸门**（发布前必须全部实测通过）：
  1. `apksigner verify` 校验通过；
  2. release 构建关闭 WebView 远程调试且禁止明文混合内容；
  3. Android 10 (API 29+) 模拟器冷启动与同签名覆盖安装实测通过。

## 4. 中文版本说明（Release Notes）5 段式验收标准

面向项目负责人与内测/测试人员，**禁止出现内部 worker / dispatch / session ID**：

1. **① 版本定位与适用范围**（阶段目标、是否 Pre-release、`Android 10 (API 29)+`、对应 `master` SHA）
2. **② ✨ 本阶段新增功能**（按用户可感知能力分组）
3. **③ 🛠 体验优化与缺陷修复**
4. **④ ⚠️ 已知限制与待续范围**
5. **⑤ 📦 安装与校验说明**（APK 文件名、完整 SHA-256、覆盖安装提示、GitHub Compare 链接）

## 5. 分工与交付边界

- **PM（本角色）职责**：
  - 同步更新 GitHub Wiki（`端侧测试与-APK-留档`、`分支与-PR-规范`）；
  - 在 PR #60 / #61 合入后组织版本号更新、签名打包、层 1 闸门验证、`SHA256SUMS.txt` 生成及 Release Notes 草稿拟定；
  - 就绪后将 **APK 路径与 SHA-256、层 1 实测证据、对应 `master` SHA 及 Release Notes 草稿**交 PO 审定。
- **PO 职责**：执行 GitHub 打 Tag 与 `gh release create` 发布（PM 不直接对外发布 Release）。
- **视觉基冻结红线**：在 PR #60 合入前保持视觉基冻结，不得让版本/打包 PR 提前动到 `apps/mobile` 渲染或打断 #60/#61 合入。
