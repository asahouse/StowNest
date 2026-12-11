# D 组 golden 区域证据（基 c212ca9，head 4b723fb）

> 基于 `c212ca9`（含 #54/#56）取证；此前基于 `fffddd3` 的全部作废。
> `git rev-parse origin/master` 实测输出：`c212ca9dbc9e8f2341d1676ce8372eab3e602c0a`

本目录三图命名：`<state>--<project>--1-before.png`（`git show origin/master:<png>`）、
`--2-after.png`（合并后基线）、`--3-diff.png`（Playwright 失败时的像素差分图）。

## 1. 逐张 ratio（同一轮全量 `--update-snapshots` 之前、用 origin/master 原基线跑出来的失败读数）

| state | android-golden | desktop-preview |
| :--- | ---: | ---: |
| 02-bedroom-overview | 0.15 | 0.11 |
| 03-medicine-focused | 0.17 | 0.10 |
| 04-expiry-lens-xray | 0.17 | 0.10 |
| 05-photo-scan-modal | 0.05 | 0.06 |
| 07-state-empty-drawer | 不变（通过） | 0.02 |
| 08-state-offline-banner | 0.17 | 0.12 |
| 09-state-viewer-readonly | 0.17 | 0.10 |

## 2. 分区计数（`region-table.json` 是机器可读版）

口径：`m = |before-after| > 16`（16/255），坐标为 CSS px。`nav+safe` = 桌面 y≥841 / 移动 y≥780
（5-Tab 顶边 + 安全区）；`shift36_residual` = 把 before 的 canvas 列整体下移 36px 后与 after 的残差。

| state/project | bbox | topbar 带 | 状态条带(58–94) | 5-Tab+safe | canvas 列 |
| :--- | :--- | ---: | ---: | ---: | ---: |
| 02-android | 0,14,389,784 | 17610 | 20298 | **0** | 72710 |
| 02-desktop | 24,0,1439,894 | 12397 | 13348 | 2537 | 198303 |
| 03-android | 0,0,389,784 | 24089 | 15323 | **0** | 78659 |
| 03-desktop | 0,0,1439,899 | 30745 | 24892 | 9654 | 210347 |
| 04-android | 0,0,389,784 | 24089 | 13877 | **0** | 86702 |
| 04-desktop | 0,0,1416,899 | 25198 | 25569 | 7033 | 199303 |
| 05-android | 0,0,339,100 | 25063 | 0 | **0** | 0 |
| 05-desktop | 0,0,1420,899 | 30583 | 17718 | 4604 | 97015 |
| 07-desktop | 1,0,1439,899 | 10460 | 1431 | 2769 | 16300 |
| 08-android | 0,14,389,784 | 17610 | 20298 | **0** | 63466 |
| 08-desktop | 24,0,1415,778 | 6696 | 12681 | **0** | 198303 |
| 09-android | 0,0,389,766 | 24413 | 15017 | **0** | 52487 |
| 09-desktop | 0,0,1439,899 | 30123 | 24598 | 5163 | 125127 |

- 移动档 **5-Tab 与安全区 0 变化**（`nav+safe = 0`）。
- 桌面档 `nav+safe` 有 2.5k–9.6k 像素差，是**一条 5px 的既有基线陈旧**，见第 4 节，与 D 组改动无关。

## 3. ③ D7 的真实区域效果：canvas 让位 + 相机重新取景（不是纯 36px 下移）

`SpaceCanvas` 的规则是「**有任何状态行** → canvas `relative flex-1`（从顶栏/状态条下方开始）；
没有状态行 → `absolute inset-0`（铺满整列，含顶栏背后）」。因此把「离线预览/访客只读」收进
StatusStrip 后，demo/只读态多了 1 行，canvas 会从「铺满整列」变成「顶栏+状态条之下」，
**容器高度变小 → 正交相机横轴按 aspect 重算 → 3D 场景重新取景**：

| 读数（03 场景，390×844，focused） | origin/master | D 组分支 |
| :--- | :--- | :--- |
| `[data-scene-viewport]` top / height | 0 / 455.8 | **94 / 361.8** |
| `canvas` top / height | 0 / 456 | **94 / 362** |
| `[data-status-strip]` height / rows | 0 / 0 | **36 / 1** |
| `OrthographicCamera` left/right | ±3.763 | **±4.74** |
| `OrthographicCamera` top/bottom | ±4.4 | ±4.4（不变） |
| `camera.zoom` | 1.85 | 1.85（不变） |

命令（在 `/tmp/opah-d2/tests/e2e` 下跑的一次性探针，登录/快照全打桩）：

```js
// 读 getBoundingClientRect + engine.camera（__STOWNEST_VIEWPORT__ 只读探针）
const engine = window.__STOWNEST_VIEWPORT__;
({ stage: r('[data-scene-viewport]'), canvas: r('[data-testid="space-canvas"]'),
   strip: r('[data-status-strip]'), nav: r('[data-testid="tab-bar"]'),
   camera: { left: engine.camera.left, right: engine.camera.right,
             top: engine.camera.top, bottom: engine.camera.bottom, zoom: engine.camera.zoom } })
```

结论：`top/bottom` 不动、`left/right` 从 ±3.763 → ±4.74，正好是 `8.8 × (390/361.8) / 2`；
即**不是平移，而是按新容器高度重新取景**。顶栏背景也从「3D 场景透视」变成「页面点阵背景」，
所以顶栏带（0–58 CSS）的像素变化占比在 03-android 是 **8551/22620 = 37.8%**，
bbox `(0,0)-(272,57)`——这正是第 2 节里 topbar 带数字的来源，属于 D7 的连带构图变化，
不是顶栏布局/胶囊档位的变化（胶囊布局本身只在桌面 focused 态因 D5 变化：`返回区间大视野` → `更多`）。

## 4. ④ 桌面 5-Tab 的 5px：既有基线陈旧（实测自证）

- 基线 png 的 nav 顶边（`#EAE5DC` 横线）在 **836**；用 `origin/master` 的**干净 checkout**
  （`/tmp/opah-new`，`git worktree add /tmp/opah-new c212ca9`）起 dev server 实测：

```json
"desktop-07-focused:master-c212ca9": { "nav": { "top": 841, "height": 59 } }
"desktop-07-focused:branch-4b723fb": { "nav": { "top": 841, "height": 59 } }
```

即 **master 的代码与 D 组分支渲染完全一致（841/59），而基线图里是 836**。
master 之所以在 CI 里是绿：这 5px 位移占整图 0.2%，低于 `maxDiffPixelRatio: 0.015` 的容差。

测量基线图那一行的方法（不依赖任何分支代码）：

```python
from PIL import Image; import numpy as np
img = np.array(Image.open('tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/'
                          '07-state-empty-drawer-desktop-preview-win32.png').convert('RGB')).astype(int)
rows = [y for y in range(820, 900)
        if ((img[y, 1030:1420].max(axis=1) < 250) & (img[y, 1030:1420].min(axis=1) > 200)).mean() > 0.85]
# -> [836]
```

因此这张图上的 5-Tab 差异是「新基线记录 master 当前真实渲染（841）」，
与 D 组改动无关，需要在 PR 说明里单独标注（若 PO 要求「5-Tab 零变化」按基线图逐像素兑现，
则只能先把这批桌面基线在 master 上单独刷新，再重跑 D 组的 13 张）。

## 5. ⑤ 品牌 compact：确定性修复（不是抖动）

`03/04/05` 的 android 档同时有顶栏品牌文字显隐翻转（`屋企 3D` 由隐藏 → 显示）。
根因：`TopOverlayBar.decideBrandCompact()` 只在 mount 时判一次，首帧字体未就绪 → 量到 fallback
字形宽度 → 判「放不下」并**锁死**；修法是在 `document.fonts.ready` 后再判一次（本次提交）。
修后 android 03/04/05 是**确定值 = 可见**（`overflowWhenRendered = 0`），
`09h` 里新增的「正常网络 / 慢网 >3s / fonts.ready 永不来」三条交叉确认用例守住它。
`region-table.json` 中这部分计为「确定性变化」，不是抖动。
