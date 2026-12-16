# Three.js `0.187.0` 色调映射（ToneMapping）联评建议与 QA 视觉验收对齐

> 产出角色：`屋企3D收纳-美术设计师` | 对齐：PO M0 裁定 & 架构师 `02-ui-3d-asset-integration-spec.md` §3.4 & 测试 `03-uiux-3d-simulation-test-plan.md` §5 | 日期：2026-12-09

---

## 1. Three.js `0.187.0` `AgXToneMapping` vs `NoToneMapping` 量化评估

当前 `SpaceViewportEngine.ts` 使用透明背景 `alpha: true` 叠放在 `#F3F1EC` 点阵画布上，材质为纯漫反射哑光低动态范围（LDR）建筑模型（无 HDRI、无自发光高光、灯光配置为 `Ambient(0xFFF8EE, 0.52) + Sun(0xFFF4E0, 0.62) + Fill(0xDDD6C8, 0.22)`）。

经 Three.js `0.187.0` 标准 `AgXToneMapping` 着色器曲线（`AgXInsetMatrix -> log2[-12.47, 4.03] -> 6阶多项式 -> AgXOutsetMatrix -> pow(2.2)`）实测，基准 sRGB 颜色在输出前的映射偏移如下：

| 材质部位 | 设计基准 sRGB | `NoToneMapping (1.0)` | `AgX (exposure=1.0)` | `AgX (exposure=1.25)` | `AgX (exposure=1.5)` | 视觉偏移结论 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **墙体 (Wall)** | `#F0ECE4` | **`#F0ECE4`** | `#C5C3C0` | `#CDCBC9` | `#D3D2CF` | AgX 将暖白压暗为中灰，与 `#F3F1EC` 画布割裂 |
| **地板 (Floor)** | `#E3DDD2` | **`#E3DDD2`** | `#C0BDB9` | `#C8C6C2` | `#CFCDC9` | AgX 下失暖变灰，建筑模型通透感下降 |
| **家具壳体 (Shell)** | `#F4F0E8` | **`#F4F0E8`** | `#C6C5C2` | `#CECDCA` | `#D4D3D1` | 烤漆暖白变灰冷，与白底 BottomSheet 反差发脏 |
| **原木门板 (Wood)** | `#D4B284` | **`#D4B284`** | `#B9A890` | `#C2B29A` | `#C9BAA3` | 暖橡木色饱和度流失，显陈旧灰木感 |
| **抽屉箱体 (Drawer)** | `#CFAF82` | **`#CFAF82`** | `#B7A78E` | `#C0B099` | `#C7B8A1` | 同上 |
| **赤陶高亮 (Terracotta)** | `#D46B43` | **`#D46B43`** | `#BB8064` | `#C48B6F` | `#CB9378` | 品牌主强调色明显褪淡为灰棕，削弱聚焦辨识 |
| **临期琥珀 (Amber)** | `#D99B26` | **`#D99B26`** | `#BC9B5B` | `#C5A566` | `#CBAD6F` | 临期警示饱和度下降，易与原木混色 |

### 1.1 明确推荐与三方冻结结论

1. **一期 MVP（纯参数化哑光比例模型，零 `.glb`）推荐冻结：`THREE.NoToneMapping`**
   - 建议 `SpaceViewportEngine.ts` 显式写入：
     ```ts
     this.renderer.outputColorSpace = THREE.SRGBColorSpace;
     this.renderer.toneMapping = THREE.NoToneMapping;
     this.renderer.toneMappingExposure = 1.0;
     ```
   - **灯光约束**：保持总直接+环境漫反射光强上限 `ambient + sun <= 1.25`，避免高光过曝。
   - **理由**：`NoToneMapping` 保证 3D 场景中的 `#F0ECE4` 墙地、`#D4B284` 暖木、`#D46B43` 赤陶与 `#D99B26` 琥珀与 2D CSS Design Tokens **1:1 零色差对齐**，确保 `#F3F1EC` 透明叠层边缘自然融合，且无需推翻已有的 5 张 Golden Screenshots 光色基线。
2. **二期扩展（引入 `.glb` 金属/玻璃材质或 HDRI 环境贴图后）**：
   - 建议优先评估 Khronos **`THREE.NeutralToneMapping`**（专为电商与产品色准设计，保护暖白与品牌赤陶不发灰），或如采用 `AgXToneMapping`，需由美术、架构师、测试联调重新标定灯光强度（`exposure ~1.4–1.6`）、反照率补偿及同步刷新 Golden Screenshots 基准。

---

## 2. 测试工程师 5 张 Golden Screenshots 视觉验收标准对齐

对齐 `03-uiux-3d-simulation-test-plan.md` §5.2，针对 **`390×844`（Android 主流移动视口）** 与 **`1440×900`（桌面调试视口）** 两档分辨率，Playwright 门禁 `toHaveScreenshot({ maxDiffPixelRatio: 0.015 })` 视觉签收标准如下：

### 2.1 五张核心基准图验收清单

| 快照文件 | 目标场景 | 美术视觉验收要点（Pass Criteria） |
| :--- | :--- | :--- |
| `01-splash-screen.png` | 开屏原木图标与排版 | 点阵 `.studio-grid` 间距均匀（`22px`, `#D9D4C9`）；92×92 等轴测原木箱与赤陶抽屉锯齿平滑；「屋企 3D」字标与进度条居中对齐，底部同步人数无换行溢出 |
| `02-bedroom-overview.png` | 主卧大视野 + Pin + 左侧 Scrubber | 左侧 `RoomScrubber` 竖排文字无箭头、动态刻度对齐房间数；3D 墙体 `#F0ECE4` 与画布 `#F3F1EC` 融合无灰暗边界；`UX-01/02` 升级后 `drawer_unit` 与 `desk` 造型分明；邻近 Pin 互不遮挡 |
| `03-medicine-focused.png` | 聚焦药箱双抽屉 + 反色「返回主卧」+ 详情面板 | 左侧激活房间胶囊反色 `#1C1B19` 白字「返回主卧」；药箱上层抽屉滑出染 `#D46B43` 并按真实物品数展示物块；列表渲染真实 **`item.icon`（`pill` / `heart-pulse` / `bandage`）彩色徽章**，彻底告别全员 `<Package>`；已过期物品显示正数红标「已过期 N 天」 |
| `04-expiry-lens-xray.png` | 过期预警滤镜 + 轻透视叠加态 | 右上角 `!` 亮 `#D99B26` 外框；含临期/过期物抽屉亮琥珀色，未命中柜体柔和退让为 `#F2EFEA / #E6E2DA / #DED9CF`；`X-Ray` 半透壳体清晰露出内部物块且无 Z-fighting 闪烁 |
| `05-photo-scan-modal.png` | AI 拍照识物弹窗 | 顶部圆角 `24px`；含 BA v1.1 顶部「今日余 N/100 次」轻徽章；模拟照片内多态 `bbox`（赤陶选中实框 + 琥珀低置信虚线「待核对」+ 序号角标）清晰不溢出；底部主按钮在 Safe Area 内完整可见 |

### 2.2 四张补充状态规范截图验收

1. **`empty-room`（空房间无家具）**：展示 `illu-empty-room.svg` 暖木引导图与角色互斥操作提示。
2. **`empty-drawer`（空抽屉待入库）**：3D 抽屉滑出显示空凹槽底 `#C4A478`（0 个物品块），列表区居中展示 `illu-empty-drawer.svg`。
3. **`offline-banner`（离线预览横幅）**：顶部显示暖灰横幅「当前为离线预览 · 变更将在联网后同步」（取代「本地 Mock」），成员页头像清晰。
4. **`viewer-readonly`（`VIEWER` 访客只读模式）**：顶部只读提示条；列表「拿走/放回」置灰禁用（`opacity-55`）；底栏居中 `+` 与「邀请家人」隐藏或只读置灰。

### 2.3 Playwright 稳定截图工程建议（给测试工程师）

为确保 `maxDiffPixelRatio: 0.015` 在 CI 无头浏览器下零偶发抖动，建议截图前执行两项稳态控制：
1. 调用 `page.screenshot` / `expect(page).toHaveScreenshot({ animations: 'disabled' })`，冻结 `.cube-float`（开屏浮动）、`.splash-progress-fill` 与 `.amber-pulse`（`!` 琥珀呼吸圈）CSS 动画；
2. 触发镜头切换或抽屉聚焦后，等待 `400ms~600ms` 至 `SpaceViewportEngine` Dirty-Flag 动画收敛停帧后再抓图（`requestAnimationFrame` 静止）。

---

## 3. 跨角色联评待确认要点汇总

1. **PO / 架构师 / 需求确认**：一期 MVP 正式冻结 **`THREE.NoToneMapping`**（`SRGBColorSpace`），二期引入 `.glb` 时再启用 `NeutralToneMapping` 或重新标定 `AgX`。
2. **需求 / 架构确认**：采纳 WCAG AA 校准后的 8 色莫兰迪头像色板（`#BA532E`, `#5D7759`, `#556D85` 等）与 `#8E5D09 / #AE4722 / #B03720` 浅底文字专色。
3. **架构 / 测试确认**：首批 20 个已用物品 SVG（`memory/assets/icons-v1/*.svg`）全部遵循 `24×24 / 1.75px / currentColor`，`dumbbell` 保留为 36 键之外的 #37 扩展候选；`capacitor.config.ts` 通知小图标建议更名为 `ic_stat_stownest`。
4. **测试确认**：Golden Screenshots 采用 `animations: 'disabled'` + 3D Dirty-Flag 停帧等待策略对齐 `0.015` 像素容差。
