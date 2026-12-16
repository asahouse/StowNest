# StowNest（屋企 3D 收纳）UI/UX 设计系统与 Tailwind CSS v4 规范

> 产出角色：`屋企3D收纳-美术设计师` | 对齐基线：`apps/mobile/src/style.css` & `02-ui-3d-asset-integration-spec.md` | 日期：2026-12-09  
> 适用平台：独立 Android App（Capacitor 9，后续扩展 iOS）+ Vue 3 + Tailwind CSS v4

---

## 1. Tailwind CSS v4 `@theme` 与 `:root` 映射方案

完整保留现网 `apps/mobile/src/style.css` 的 **13 个基础 CSS 变量**（命名与色值零破坏），补充状态色、WCAG AA 文字色、8 色家庭成员色、Safe Area 与低端机玻璃降级工具类，供工程在解冻后直接合入 `style.css`：

```css
@import "tailwindcss";

:root {
  /* === 13 个现网保留变量（绝对不改名、不改默认色值） === */
  --bg-studio: #F3F1EC;
  --bg-surface: #FFFFFF;
  --bg-subtle: #EAE6DE;
  --ink-primary: #2B2825;
  --ink-secondary: #756F67;
  --ink-muted: #A49E95;
  --wood-light: #E2CCA9;
  --wood-mid: #CFAF82;
  --terracotta: #D46B43;
  --terracotta-soft: #FBF0EB;
  --amber: #D99B26;
  --amber-soft: #FDF5E6;
  --hairline: #E6E1D8;

  /* === 扩展木质、空间与可读性增强变量 === */
  --bg-studio-dot: #D9D4C9;
  --bg-elevated: #FAF8F4;
  --bg-muted-panel: #F8F6F1;
  --wood-primary: #D4B284;
  --wood-handle: #9C7C55;
  --ink-secondary-strong: #5E5850;
  --ink-muted-accessible: #6E685F;
  --terracotta-hover: #BE5B35;
  --terracotta-ink: #AE4722;
  --amber-ink: #8E5D09;

  /* === 业务状态色 === */
  --status-expired: #C84B31;
  --status-expired-soft: #FDECE8;
  --status-expired-ink: #B03720;
  --status-online: #3F6B42;
  --status-online-soft: #EEF5EE;
  --status-offline: #5E5850;
  --status-offline-soft: #EFECE6;
  --scrubber-return-bg: #1C1B19;

  /* === VIEWER 只读态 === */
  --viewer-disabled-bg: #F3F1EC;
  --viewer-disabled-border: #E6E1D8;
  --viewer-disabled-ink: #827B72;

  /* === 8 色家庭成员莫兰迪头像色板 === */
  --avatar-1: #BA532E;
  --avatar-2: #5D7759;
  --avatar-3: #556D85;
  --avatar-4: #966824;
  --avatar-5: #7D5C7E;
  --avatar-6: #3F726B;
  --avatar-7: #9B5463;
  --avatar-8: #5A524A;

  /* === Safe Area 默认兜底 === */
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
}

@theme {
  --color-studio: var(--bg-studio);
  --color-surface: var(--bg-surface);
  --color-subtle: var(--bg-subtle);
  --color-elevated: var(--bg-elevated);
  --color-ink-primary: var(--ink-primary);
  --color-ink-secondary: var(--ink-secondary);
  --color-ink-secondary-strong: var(--ink-secondary-strong);
  --color-ink-muted: var(--ink-muted);
  --color-ink-muted-accessible: var(--ink-muted-accessible);
  --color-wood-light: var(--wood-light);
  --color-wood-mid: var(--wood-mid);
  --color-wood-primary: var(--wood-primary);
  --color-wood-handle: var(--wood-handle);
  --color-terracotta: var(--terracotta);
  --color-terracotta-hover: var(--terracotta-hover);
  --color-terracotta-ink: var(--terracotta-ink);
  --color-terracotta-soft: var(--terracotta-soft);
  --color-amber: var(--amber);
  --color-amber-ink: var(--amber-ink);
  --color-amber-soft: var(--amber-soft);
  --color-expired: var(--status-expired);
  --color-expired-ink: var(--status-expired-ink);
  --color-expired-soft: var(--status-expired-soft);
  --color-online: var(--status-online);
  --color-online-soft: var(--status-online-soft);
  --color-hairline: var(--hairline);

  --radius-sheet: 24px;
  --radius-card: 16px;
  --radius-item: 12px;
}

/* 等宽数字：面积、剩余天数、数量、坐标防止刷新跳动 */
.tabular-nums-strict {
  font-variant-numeric: tabular-nums;
}

/* 低端机降级：当 html 挂载 .low-end-gpu 或不支持 backdrop-filter 时关闭高斯模糊 */
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass-pill {
    background: rgba(255, 255, 255, 0.96);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
html.low-end-gpu .glass-pill {
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

/* Android 刘海/挖孔屏与全面屏手势条 Safe Area 工具类 */
.pt-safe-top {
  padding-top: calc(0.875rem + var(--safe-top));
}
.pb-safe-bottom {
  padding-bottom: var(--safe-bottom);
}
```

---

## 2. WCAG 2.1 AA 对比度核验表（`>= 4.5:1` 硬约束）

针对现网源码与早期草案中部分文字对比度不足的问题，使用精确 sRGB 相对亮度公式计算并完成纠偏：

| 场景用途 | 前景色 | 背景色 | 实测对比度 | 结论与调整说明 |
| :--- | :--- | :--- | :---: | :--- |
| 主标题 / 一级正文（暖白画布） | `#2B2825` | `#F3F1EC` | **12.98 : 1** | AA / AAA 优秀，保持不变 |
| 主标题 / 一级正文（白底卡片） | `#2B2825` | `#FFFFFF` | **14.66 : 1** | AA / AAA 优秀，保持不变 |
| 卡片次级文字（白底） | `#756F67` | `#FFFFFF` | **4.97 : 1** | 达标（在 `#F3F1EC` 上为 4.40，故暖灰底改用 `#5E5850`） |
| 暖灰底增强次级文字 | `#5E5850` | `#F3F1EC` | **6.23 : 1** | **新增**，用于暖灰胶囊/底栏说明与访客标签 |
| 白底辅助文字（替代 `#A49E95`） | `#6E685F` | `#FFFFFF` | **5.51 : 1** | **新增**，原 `#A49E95` 白底仅 2.66:1，仅限纯占位符 |
| 临期浅底标签文字 | `#8E5D09` | `#FDF5E6` | **5.21 : 1** | **修正**，替代原 `#B27912`（3.44:1 不达标） |
| 换季浅底文字 / 图标 | `#AE4722` | `#FBF0EB` | **5.04 : 1** | **修正**，替代原 `#D46B43`（浅底文字仅 3.14:1） |
| **已过期正数红标**（常规胶囊） | `#B03720` | `#FDECE8` | **5.37 : 1** | **新增**，必须配警告三角图标，非纯色传达 |
| **已过期正数红标**（强提醒实心） | `#FFFFFF` | `#C84B31` | **4.66 : 1** | **新增**，用于顶部汇总计数红标 |
| 实时同步在线状态胶囊 | `#3F6B42` | `#EEF5EE` | **5.58 : 1** | 达标（须带绿色圆点+中文文案） |
| 离线本地预览状态胶囊 | `#5E5850` | `#EFECE6` | **5.96 : 1** | 达标（须带云断连图标+中文文案） |
| 实心赤陶主行动按钮（大字号/图标） | `#FFFFFF` | `#D46B43` | 3.51 : 1 | 仅限图标按钮或 `>=14px` 加粗文字大按钮；长按/悬停态 `#BE5B35`（4.43:1） |

---

## 3. 8 色家庭成员莫兰迪头像色板与中文角色徽章（`ART-05` & `UX-09`）

现网 `mockHousehold.ts` 中 `#D46B43`（3.51:1）、`#8FA38B`（2.70:1）、`#6C849C`（3.88:1）对白色首字均低于 WCAG AA。**本版对 8 个莫兰迪头像色统一在同色相内压暗明度**，保留温润日式莫兰迪质感的同时全部突破 `4.8:1`：

| 序号 | 色彩命名 | Hex 色值 | `#FFFFFF` 首字对比度 | 默认分配 / 适用说明 |
| :---: | :--- | :--- | :---: | :--- |
| `1` | 窑红陶土 Terracotta Clay | `#BA532E` | **4.81 : 1** | 默认 `OWNER`（我） |
| `2` | 鼠尾草绿 Sage Moss | `#5D7759` | **4.94 : 1** | 默认 `ADMIN`（妈妈） |
| `3` | 石板灰蓝 Slate Blue | `#556D85` | **5.37 : 1** | 默认 `MEMBER`（爸爸） |
| `4` | 暖茶赭石 Warm Ochre | `#966824` | **4.88 : 1** | 家庭成员扩展色 4 |
| `5` | 烟熏梅褐 Plum Taupe | `#7D5C7E` | **5.67 : 1** | 家庭成员扩展色 5 |
| `6` | 松石青灰 Pine Teal | `#3F726B` | **5.48 : 1** | 家庭成员扩展色 6 |
| `7` | 枯玫瑰木 Rosewood | `#9B5463` | **5.47 : 1** | 家庭成员扩展色 7 |
| `8` | 浓缩深咖 Espresso Charcoal | `#5A524A` | **7.66 : 1** | 默认 `VIEWER`（访客 · 只读） |

- **头像尺寸规范**：特写抽屉共享头像叠放 `24×24px`（`-ml-1.5`、`2px solid #FFFFFF` 外描边）；「家与我」成员列表 `40×40px`、`14px` 半粗体白色首字。
- **4 级中文角色徽章规范**（消除 `UX-09` 英文枚举 `OWNER / ADMIN / MEMBER / VIEWER`）：
  - `OWNER` -> **「主理人」**：`bg-[#FBF0EB] text-[#AE4722]` + 微型皇冠/家徽圆点
  - `ADMIN` -> **「管理员」**：`bg-[#EEF5EE] text-[#3F6B42]`
  - `MEMBER` -> **「成员」**：`bg-[#EEF2F6] text-[#4A6178]`
  - `VIEWER` -> **「访客 · 只读」**：`bg-[#EAE6DE] text-[#5E5850]` + 眼睛小图标（12px）
- **状态文案去工程化（`UX-09`）**：
  - `PG 后端实时在线` -> **「云端同步中」**（`bg-[#EEF5EE] text-[#3F6B42]`）
  - `本地 Mock` -> **「离线预览」**（`bg-[#EFECE6] text-[#5E5850]`）

---

## 4. `VIEWER` 只读角色视觉规范（PO M0 裁定）

当 `activeHousehold.myRole === 'VIEWER'` 时，前端按以下规范控制视觉态（后端 `@RequireHouseholdRole` 保持 `403` 兜底）：

| 界面位置 | `MEMBER+` 正常态 | `VIEWER` 只读态规范 |
| :--- | :--- | :--- |
| **底部 5-Tab 居中 `+` 按钮** | 赤陶实心圆角方块（`#D46B43`） | **隐藏或替换为只读占位禁用态**（推荐置灰禁用态：`bg-[#F3F1EC] text-[#827B72] border border-[#E6E1D8] opacity-55`，点击弹出温和提示 Toast「访客仅可查看，联系主理人升级权限」；绝不保留误导性赤陶 CTA） |
| **物品列表「拿走 / 放回」按钮** | 描边按钮可点击 | **统一置灰禁用**（`disabled` + `bg-[#F3F1EC] border-[#E6E1D8] text-[#827B72] opacity-55 cursor-not-allowed`），无 hover 变色 |
| **「邀请家人」与「空间布置」入口** | 可见可操作 | **完全隐藏**（不展示「邀请家人」「+ 放家具」「编辑空间」） |
| **只读身份横幅提示** | 无 | 在 BottomSheet 顶部或「家与我」头部展示轻量只读条：`bg-[#EAE6DE]/75 text-[#5E5850]` + 锁/眼图标「当前以访客身份浏览 · 仅支持查找与查看」 |

---

## 5. Android Safe Area 与核心交互基线修正规范

1. **Android Safe Area（`QA-BUG-020`）**：
   - `TopOverlayBar.vue`：顶部内边距 `padding-top: calc(14px + env(safe-area-inset-top, 0px))`（避开挖孔与状态栏），右侧 `!` 与搜索按钮触摸热区外扩至 **`44×44 dp`**（视觉圆形 `36×36 px` 外嵌透明热区 `p-1` 或直接 `w-11 h-11`）。
   - `BottomSheetPanel.vue` 底部导航栏：`height: calc(64px + env(safe-area-inset-bottom, 0px))`，底部加 `padding-bottom: env(safe-area-inset-bottom, 0px)`；列表容器底部留白 `pb-24` 确保最后一项不被遮挡。
2. **唯一入库入口合并（`UX-05`）**：
   - 移除右下角悬浮 `AI 拍照入库` 胶囊，将底部 5-Tab 居中 `+` 升级为 **`48×48px` 赤陶主胶囊按钮**（`rounded-2xl bg-[#D46B43] text-white shadow-md shadow-[#D46B43]/25`），点击唤起「AI 拍照识物 / 手动入库」弹窗。
3. **左侧 `RoomScrubber.vue` 动态刻度与小屏退让（`UX-08` / `QA-BUG-017`）**：
   - **严禁出现任何上下箭头图标**，保留竖排 `.vertical-text` 与聚焦反色黑底 `#1C1B19`「返回XX」。
   - 刻度线按 `N = sortedRooms.length` 动态生成：`N` 条主刻度（`w-2.5 h-[1px] bg-[#8E877D]`），每两档之间插入 2 条次刻度（`w-1.5 h-[1px] bg-[#B7B0A4]`）；当 `N <= 2` 轨高收缩至 `168px`，`N = 3` 保持 `236px`，`N >= 4` 按 `min(300px, 60 + 58 * N)` 弹性扩展。
   - **移动端 `expanded`（`82vh`）避让**：当 `< 768px` 且 `sheetSnap === 'expanded'` 时，阻尼条应用 `opacity-0 -translate-x-3 pointer-events-none transition-all duration-200` 自动收隐，避免被 3D 视口剩余 `18vh` 上下裁断。
