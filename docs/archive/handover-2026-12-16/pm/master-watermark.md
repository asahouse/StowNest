# master 水位（每次汇总前核对）

用途：PO 定「每次汇总前跑一次 `git rev-parse origin/master`，与上次记录不同就在汇总里提一句『master 已前进到 X』」。
起因：2026-12-11 D 组那次假红——master 静默前进（#49 合入并重定了 03/04/09 三张 golden），worker 基线陈旧 → 得出「03/04/05 红是 D 组波及」这个看起来合理但错误的结论。

不自建 checkout（家目录不放代码），取 SHA 用：

```
gh api repos/asahouse/StowNest/commits/master --jq '{sha: (.sha|.[0:7]), date: .commit.committer.date, msg: (.commit.message|split("\n")[0])}'
```

## 记录

| 核对时间 (UTC) | origin/master | 说明 |
| --- | --- | --- |
| 2026-12-11T14:2xZ | `0d40a5f` | #54（D1 修复 + IME 端侧补证）合入；此前 `b3c8a5f` = #49 |
| 2026-12-11T15:21Z | `226f981` | #58（commit-marker 守卫，CI+文档）合入；此前 `3121cca` = #59（D1 文档固化）、`c212ca9` = #56（启动页 authBooting）。相对 `c212ca9` 零 `apps/mobile` 改动。 |
| 2026-12-13T02:00Z | `6df458d` | #61（item 82 确认层键盘态断言）合入；此前 `9b0cf2f` = #60（D 组 Pin/胶囊/状态条 + 13 张 golden 重定），视觉基冻结解除。 |
| 2026-12-13T02:51Z | `71ed243` | #62（v0.2.0-m2.1 版本递增：`versionCode 2` / `versionName "0.2.0-m2.1"`）合入，作为 `v0.2.0-m2.1` 正式打包与打 Tag 基线。 |
