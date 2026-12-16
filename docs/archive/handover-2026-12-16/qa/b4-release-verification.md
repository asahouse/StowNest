# B4 v0.2.0-m2.2 正式签名 APK 层 1/层 2 独立验收（最终基线 f39ce68）
- 正式包：StowNest-v0.2.0-m2.2-android-release.apk，4,298,354 B，sha256 fb2779870753457b36c4792a111c0f38f173405de82c8d9a9d44e5fa50cab1ad；SHA256SUMS.txt sha256 9067cbcc7201cec0e44397ff4bb1339ae4fceed2c600909511da88ff39219d41；证书 SHA-256 900e5db8…（v2 only）。
- Smoke 包（同基线/同签名，仅构建期 API base 临时 HTTPS 隧道）：4,298,374 B，sha256 a513d3b1a23918196f81fb4acc06ce864f2396c58bbc8f7e5a21c038d478db22。
- 层1：apksigner PASS/v2；静态安全全过（versionCode3/0.2.0-m2.2/minSdk29/target35/debuggable0/cleartext0/allowMixedContent=false/https）；API37 冷启动 Status ok/fatal0/devtools0/WebView挂载/截图非单色；m2.1→m2.2 同签名覆盖升级 Success、firstInstallTime 不变。
- 层2：A1/A2/E0-B/E0-C/**E0-A 已转绿**（CTA enabled → Step0 新建 MyHome → Step1，无重连/离线；API households=[MyHome]）/示例家/Step1~3/重启持久化 PASS。
- 结论 Go；报告/证据在 b4-release worktree docs/qa/22-* 与 docs/qa/artifacts/20261216-v0.2.0-m2.2-release/（未提交 master）；旧基线 a85997f 证据已移至本地 artifacts/b4-release-obsolete-a85997f 作废。
