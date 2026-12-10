# StowNest（屋企 3D 收纳）UI/UX 与 3D 交互模拟测试方案

> 文档版本：v1.2
> 编写角色：屋企3D收纳-资深测试工程师
> 创建日期：2026-12-09（v1.2 更新于 2026-12-09）
> 协同对象：屋企3D收纳-美术设计师（Lane D Item #11 已交付并经 PO 冻结）、屋企3D收纳-需求分析师、屋企3D收纳-资深架构师
> 视觉与交付基线：`DEC-04`（`Android 10 / API 29+`，先发签名内测 APK）；`DEC-05`（全自建 Docker Compose 含 RustFS）；Lane D 冻结基准 `06-tonemapping-and-visual-qa-alignment.md` & `design-tokens.json`
> 源码核对依据：`SplashScreen.vue`、`RoomScrubber.vue`、`TopOverlayBar.vue`、`SpaceCanvas.vue`、`BottomSheetPanel.vue`、`PhotoScanModal.vue`、`SpaceViewportEngine.ts`、`style.css`、`index.html`、`capacitor.config.ts`

---

## 1. 4 项既定交互基线的可重复模拟验证流程

项目负责人已明确沿用原型中的 **4 项既定核心交互基线**。以下为每项基线的自动化与手工模拟验证标准脚本及回归要点。

### 1.1 基线 1：等轴测原木开屏与重播（`SplashScreen.vue` + `TopOverlayBar.vue`）

| 测试项 ID | 模拟操作步骤 | 验收标准（Pass Criteria） |
| :--- | :--- | :--- |
| `UX-SPLASH-01` | 首次打开页面，在 `0ms / 1100ms / 2200ms / 2400ms` 节点观察 DOM 与动画状态 | 1. 等轴测原木抽屉 SVG 图标呈现 `floatCube` 柔和上下浮动（`3.2s` 周期）；<br>2. 进度条从 `0%` 平滑填充至 `100%`（`2.2s`）；<br>3. 第 `2300ms` 自动触发退出，`opacity` 过渡至 `0` 且挂载 `pointer-events-none`，**退场后底层 3D 画布与按钮完全可点击**。 |
| `UX-SPLASH-02` | 在开屏后 `500ms` 内点击「进入我的屋企」按钮 | 立即取消 `2300ms` 定时器并进入主界面；底行房间汇总文案（如 `主卧 · 客厅 · 厨房 · 已同步 3 位家庭成员`）随当前屋企动态准确渲染。 |
| `UX-SPLASH-03` | 点击顶部左上角品牌胶囊「屋企 3D」（`title="重播启动页"`） | `store.splashVisible` 重置为 `true`；开屏遮罩重新淡入，**且进度条 DOM（`v-if="store.splashVisible"`）重新挂载从 `0%` 开始填充**，2300ms 后再次自动收起。 |

### 1.2 基线 2：左侧无箭头竖排贴边房间阻尼条与反色返回键（`RoomScrubber.vue`）

| 测试项 ID | 模拟操作步骤 | 验收标准与基线问题校验 |
| :--- | :--- | :--- |
| `UX-SCRUB-01` | 观察主界面左侧（`left-3 md:left-4 top-1/2`）控件形态 | 1. 垂直竖排标签使用 `.vertical-text`（`writing-mode: vertical-rl; text-orientation: upright`），**严禁出现任何上下箭头图标**；<br>2. 轨道背景 `bg-white/85 backdrop-blur-md`、圆角胶囊滑块高度 `52px`、3 条细横纹抓手。 |
| `UX-SCRUB-02` | `PointerDown` 按住轨道滑块上下拖动跨过停靠点（`TRACK_MIN_TOP=6` ~ `TRACK_MAX_TOP=176`） | 1. 拖动瞬间滑块颜色由深炭黑 `#2B2825` 切换为赤陶橘 `#D46B43` 并带光晕；<br>2. 位移遵循阻尼公式 `nearest + (clamped - nearest) * 0.58`，跨越临界点自动触发 `switchRoom(id, true)` 与原生触觉 `triggerDetentHaptic()`；<br>3. 松手（`pointerup` / `pointercancel`）后 `dragTop` 归零，滑块以 `300ms` 动画吸附至精确停靠点，颜色恢复 `#2B2825`。 |
| `UX-SCRUB-03` | 点击 3D 家具进入特写模式（`focusedMode = true`），观察当前房间竖排标签；再点击该标签 | 1. 当前激活房间标签反色变为**黑底白字**（`bg-[#1C1B19] text-white`），文案由「主卧」变为「返回主卧」；<br>2. 再次点击该反色标签，立即退出特写并平滑恢复「房间大视野」。 |
| `UX-SCRUB-04` | **【基线缺陷回归 `QA-BUG-017`】** 切换到 `1002 父母家`（仅 2 个房间），以及在移动端把 BottomSheet 上拉到全屏（`82vh`） | **当前实况暴露两个待修缺陷**：<br>1. 轨道中间刻痕为硬编码 7 个 `<span>`（固定对应 3 房），在 2 房或未来 4+ 房时中间刻度线与标签位置不对齐；<br>2. 移动端抽屉展开到 `82vh` 时，3D 主视口仅剩 `18vh`（如 `844px` 屏高仅 `152px`），而轨道高 `236px`，上下被 `overflow-hidden` 裁断无法触控。修复后需在 `expanded` 态自动收隐或缩放轨道，且刻度线改由 `sortedRooms.length` 动态生成。 |

### 1.3 基线 3：顶部默认收起搜索栏（`TopOverlayBar.vue`）

| 测试项 ID | 模拟操作步骤 | 验收标准（Pass Criteria） |
| :--- | :--- | :--- |
| `UX-SEARCH-01` | 初始加载与切换屋企后观察顶部右侧 | 搜索输入框默认处于收起隐藏状态（`store.searchOpen === false`），右上角仅呈现独立圆形玻璃态放大镜图标。 |
| `UX-SEARCH-02` | 点击放大镜按钮 -> 输入 `"药"` -> 按 `ESC` 或点 `X` | 1. 展开搜索框并自动获得输入焦点（`searchInputRef.focus()`），同时互斥关闭 `!` 警报浮层与屋企切换菜单；<br>2. 未输入前显示「常找物品」前 5 条推荐；输入关键词实时过滤并显示所属「房间 · 家具」路径；<br>3. 点击某条目，3D 镜头自动切房间并拉出目标抽屉，同时搜索栏自动收起清空关键词；<br>4. 输入无匹配词（如 `"无人机"`），展示友好空态与提示词建议；按 `ESC` 立即收起。 |
| `UX-SEARCH-03` | **【联调回归 `QA-BUG-016`】** 顶部搜索与 `/items/search` 语义检索联动 | 当前实现仅在前端过滤 `activeItems`，待接入后端 `GET /items/search` 后，需验证 250ms 防抖、语义模糊匹配（如搜 `"发烧头疼"` 命中 `"布洛芬"`）及与本地过滤去重合并展示。 |

### 1.4 基线 4：右上角 `!` 警报浮层与三视图镜头切换（`TopOverlayBar.vue` + `SpaceViewportEngine.ts`）

| 测试项 ID | 模拟操作步骤 | 验收标准（Pass Criteria） |
| :--- | :--- | :--- |
| `UX-ALERT-01` | 观察右上角 `!` 圆形按钮（有临期物品 vs 无临期物品） | `expiringCount > 0` 时右上角显示琥珀色 `#D99B26` 脉冲圆点（`.amber-pulse`）；当无临期物品时脉冲圆点消失。 |
| `UX-ALERT-02` | 点击 `!` 展开浮层，依次点击「常规视图」「过期预警」「换季整理」并观察操作提示文案 | 1. 点击 `!` 时自动互斥收起搜索栏与屋企下拉菜单；点击 3D 背景空白处浮层收起；<br>2. 切「过期预警」：按钮高亮 `#D99B26` 外框，3D 场景中含 30 天内临期物品的抽屉滑出并亮起 `#D99B26` 琥珀色，无临期柜体褪色为灰米色 `#DED9CF`；<br>3. 切「换季整理」：按钮高亮 `#D46B43` 外框，含 `seasonal=true` 物品的抽屉滑出亮起赤陶色 `#D46B43`；当前房间无换季物品时弹出引导 Toast；<br>4. 浮层底部操作提示在概览态与特写态动态切换正确文案。 |

---

## 2. 3D 交互、射线拾取与 WebGL 状态模拟测试（`SpaceViewportEngine.ts` + `SpaceCanvas.vue`）

### 2.1 镜头手势、射线拾取与抽屉开合模拟清单

| 用例编号 | 测试维度 | 模拟输入与观测点 | 验收标准与基线缺陷记录 |
| :--- | :--- | :--- | :--- |
| `3D-CAM-01` | 轨道手势阻尼与俯仰限位 | 在 `<canvas>` 上按住水平拖动 `±300px`、垂直上滑 `500px` 与下滑 `500px` | 水平 `yaw` 可 `360°` 自由环视；垂直 `pitch` 严格限制在 `[0.35, 1.05]` 弧度区间，绝不翻转穿透地板或翻顶；松手后惯性平滑收敛。 |
| `3D-CAM-02` | 拖拽 vs 点击阈值分离 | 移动距离 `dist = 4px` 抬起 vs 移动 `dist = 15px` 抬起 | `dist < 6px` 触发 Raycaster 拾取并聚焦；`dist >= 6px` 仅旋转视角，绝不误触选中柜体。 |
| `3D-CAM-03` | 触摸中断防卡死 | 按住 `<canvas>` 拖拽过程中模拟 `pointercancel`（如 Android 下拉通知栏/弹窗抢焦） | **【基线缺陷 `QA-BUG-019`】** 当前未绑定 `pointercancel` 监听，`isDragging` 会永久保持 `true` 导致帧渲染死循环空转；修复后 `pointercancel` 必须同步复位 `isDragging = false`。 |
| `3D-CAM-04` | 重置视角按钮行为区分 | 分别在「区间大视野」和「单柜特写」旋转偏离角度后，点击右下角重置视角图标 | 大视野下重置 `yaw=π/4, pitch=0.62, zoom=1.0, lookAt=(0,0.55,0)`；特写模式下重置 `yaw` 与 `pitch` 回正，保持 `zoom=1.85` 聚焦当前柜体不丢失焦点。 |
| `3D-PIN-01` | 3D 投影 Pin 坐标与边缘裁剪 | 旋转视角让某家具靠近屏幕边缘，检查 `SpaceCanvas.vue` 投影 Pin DOM | Pin 在 `x ∈ [56, w-24]` 且 `y ∈ [60, h-30]` 内平滑跟随，超出视口安全边界自动隐藏避免与左侧 Scrubber / 顶部栏重叠；特写态下仅保留当前选中家具 Pin。 |
| `3D-DRAWER-01` | 多抽屉独立滑出与高亮 | 聚焦「衣柜 A · 药箱抽屉」（双抽屉），先点击上层再点击下层抽屉胶囊 | 被选中的抽屉平滑滑出（`slideProgress -> 1`）并染为 `#D46B43`，同柜体未选中抽屉缩回（`slideProgress -> 0`）且呈 `#DCC6A4` 浅暖木色。 |
| `3D-DRAWER-02` | **【基线缺陷 `QA-BUG-018`】** 家具朝向 `rotationY` 适配 | 切至 `1001 客厅`，聚焦 `1007 客厅电视矮柜`（`rotationY=180`, `slideDir=[0,0,-0.40]`） | **当前实况缺陷**：引擎未读取 `fur.rotationY`，门板依然建在 `+Z` 侧，而抽屉向 `-Z` 滑出导致从背面穿模；修复后模型朝向与 `slideDir` 必须一致朝向房间内部。 |
| `3D-XRAY-01` | X-Ray 轻透视叠加三镜头 | 分别在 `normal`、`expiry`、`seasonal` 镜头下切换右下角「轻透视」 | 开启时非聚焦壳体 `opacity=0.36`、聚焦壳体 `0.28`、木门 `0.32`，清晰透出内部 3 个分层小盒轮廓；关闭时恢复 `opacity=1.0`。 |
| `3D-MEM-01` | Dirty-Flag 休眠与几何体防泄漏 | 1. 画面静止 `2s` 后监听 `requestAnimationFrame` 调用频次<br>2. 连续切换房间 `主卧 <-> 客厅 <-> 厨房` 共 30 次 | 1. 动画收敛后 `tick` 停止自调度（0 FPS 静止休眠省电）；<br>2. `renderer.info.memory.geometries` 应稳定回落（**【基线缺陷 `QA-BUG-019`】** 当前第 425 行临时 `BoxGeometry` 未 `dispose()`，每次切换会永久泄漏 10+ 个几何体，需纳入数值门禁）。 |
| `3D-ERR-01` | WebGL 上下文丢失降级 | Chrome DevTools / Playwright 触发 `WEBGL_lose_context` 扩展 `loseContext()` | 拦截 `webglcontextlost`，调用 `reportFrontendError('webgl', ...)` 上报指标 `stownest_frontend_errors_total{kind="webgl"}`；并应展示友好恢复提示与 2D 列表兜底入口。 |

---

## 3. 多屏幕尺寸、手势联动与 Safe Area 适配矩阵

依据 `App.vue`、`BottomSheetPanel.vue`（`md:` 768px 断点）及 `DEC-04` 拍板（**最低兼容 `Android 10 (API 29)+`，首期先发签名内测 APK**），建立 6 档分辨率与 Safe Area 验收矩阵（真机与模拟器均要求系统 >= Android 10 / API 29 并校验证书连通性）：

| 设备档位 | 视口尺寸 (px) | 布局模式 | BottomSheet 挡位 / 联动核验要点 | 关键通过标准 |
| :--- | :--- | :--- | :--- | :--- |
| **Android 紧凑小屏** | `360 × 640` | 移动端上下分栏 | `collapsed(15vh)` / `half(46vh)` / `expanded(82vh)` | 顶部两枚右侧圆按钮不与左侧「屋企名称 + Role」徽标挤换行；`half` 态下 3D 视口仍完整可见当前房间核心柜体；弹窗最大高度 `88vh` 内滚动不截断按钮。 |
| **Android 主流全面屏** | `412 × 915` | 移动端上下分栏 | 上下轻滑（`abs(dy) > 30px`）与点击手柄切换挡位 | `ResizeObserver` 在 Sheet 过渡 `300ms` 后重算相机视锥体（`w < 520 ? 8.8 : 7.8`），家具不贴边裁切；悬浮「AI 拍照入库」按钮位于底部导航上方 `74px`，不遮挡最后一条物品「拿走」按钮。 |
| **大字号无障碍适配** | `390 × 844` (`1.3x` 字体) | 移动端上下分栏 | 验证系统字体放大至 130% 后所有卡片与标签 | 长物品名（如 `真空压缩收纳袋 (4个)`）自动 `truncate`，右侧 `余 N 天` 与 `拿走` 按钮不被挤出容器右边界；`RoomScrubber` 竖排文字不溢出胶囊。 |
| **Android 刘海/挖孔屏 + 手势条** | `412 × 915` (模拟 `inset-top: 36px`, `inset-bottom: 24px`) | Capacitor 全屏沉浸式 WebView（Android 10+ 签名内测 APK） | **【基线缺陷 `QA-BUG-020` 专项验收】** | `index.html` 已配 `viewport-fit=cover`，但当前组件均未应用 `env(safe-area-inset-top/bottom)`。修复后顶部栏必须避开状态栏与摄像头挖孔；底部 5-Tab 导航必须留足底部手势条安全间距。 |
| **Android 平板竖屏** | `768 × 1024` | `md:` 断点左右分栏 | 左侧自适应 3D 视口 + 右侧固定 `w-[390px]` 面板 | 拖拽手柄自动隐藏（`md:hidden`）；底部 5-Tab 导航固定在右侧面板底部；屏幕旋转横竖屏切换时 `SpaceViewportEngine.handleResize()` 无黑边、无拉伸变形。 |
| **Web 调试桌面预览** | `1440 × 900` | 左右分栏 | 左侧 3D 视口 + 右侧 `lg:w-[420px]` 面板 | 所有 `hover:` 态反馈正常；窗口拖拽缩放实时重排无卡顿。 |

---

## 4. 3D 渲染性能基线与全栈可观测性联动测试

`SpaceViewportEngine.ts` 每 `4.5s` 采集一次渲染样本，通过 `telemetry.ts` 上报至 `POST /api/v1/telemetry/frontend`，并暴露为 Prometheus 指标（`stownest_frontend_frame_ms`、`stownest_frontend_draw_calls`、`stownest_frontend_geometries`）与 Grafana 大盘可视化展示。

### 4.1 渲染性能分级阈值表（SLA）

| 场景规模 | 目标设备档位 | `frameMs` (单帧耗时) | `drawCalls` (绘制调用) | `geometries` (几何体缓存) | `textures` (纹理数) | `triangles` (三角面) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **标准户型**<br>（单房 3~5 柜，如 `1001 主卧`） | 桌面预览 / 中高端 Android | 🟢 `<= 8 ms`<br>🟡 `8~16 ms`<br>🔴 `> 16.6 ms` | 🟢 `<= 65`<br>🟡 `66~100`<br>🔴 `> 120` | 🟢 `<= 90`<br>🟡 `91~140`<br>🔴 持续单调递增（泄漏） | `<= 8` | `<= 8,000` |
| **标准户型** | 低端 / 老旧 Android（WebGL 降级考察） | 🟢 `<= 16.6 ms`<br>🟡 `16.6~33 ms`<br>🔴 `> 33 ms` | 🟢 `<= 65`<br>🔴 `> 100` | 同上（严禁切房累加） | `<= 8` | `<= 8,000` |
| **压测大户型**<br>（单房 15~30 柜、100+ 抽屉、500 物品） | 中端 Android（待 `InstancedMesh` 合批优化） | 🟢 `<= 16.6 ms`<br>🟡 `16.6~25 ms`<br>🔴 `> 33 ms` | 🔴 **合批前** `~350+`<br>🟢 **合批后目标** `<= 80` | 🟢 **共享几何体复用后** `<= 120` | `<= 16` | `<= 40,000` |

### 4.2 全栈 RUM 联调验证步骤
1. 打开 Grafana `StowNest 全栈可观测性总览`（`http://localhost:3000`）与 SkyWalking UI（`http://localhost:8088`）。
2. 在前端页面连续旋转 3D 镜头并切换 3 次房间，等待 `5~10s`。
3. 验证指标与链路闭环：
   - 浏览器 Network 面板确认 `POST /api/v1/telemetry/frontend` 返回 `200 OK` 且请求体包含 `frameMs / drawCalls / geometries / textures`；
   - 浏览器 Network 面板确认 SkyWalking `skywalking-client-js` 上报 `/browser/perfData` 返回 `200 OK`；
   - 验证 SkyWalking UI 的 **Browser** 面板出现 `stownest-mobile`（解决基线 1.5 节待确认事项）且 Grafana 上 3D 渲染延迟曲线同步跳动；
   - **【基线缺陷跟踪 `QA-BUG-016`】** 督促架构师在 `StowNestMetrics` 补充注册 `stownest_frontend_textures` Gauge，避免上报数据在后端被丢弃。

---

## 5. 视觉验收标准与美术设计师联合审签清单

为配合 `屋企3D收纳-美术设计师` 开展 UI/UX 与 3D 视觉质量把关，制定以下可量化视觉验收清单：

### 5.1 日式原木风色彩、ToneMapping 与 WCAG AA Token 冻结核验表

> **一期渲染色彩冻结基准（Lane D PO 拍板）**：`SpaceViewportEngine.ts` 显式锁定 `renderer.outputColorSpace = THREE.SRGBColorSpace`、`renderer.toneMapping = THREE.NoToneMapping`、`renderer.toneMappingExposure = 1.0`，灯光总直接+环境漫反射光强上限 `ambient + sun <= 1.25`（保障 3D 场景与 2D CSS Tokens 1:1 零色差；二期引入 `.glb`/HDRI 时再评估 `NeutralToneMapping` 或重新标定 `AgX`）。

| 视觉元素 | PO 冻结 Token / 色值 | 代码核对出处 | 视觉与 WCAG AA 验收要点 |
| :--- | :--- | :--- | :--- |
| 背景网格画布 | `#F3F1EC` + 22px 点阵 `#D9D4C9` | `style.css` `--bg-studio` / `.studio-grid` | 暖调纸感微点阵，3D 透明背景与之自然融合无边界割裂 |
| 墙体与地面材质 | 墙 `#F0ECE4` / 地 `#E3DDD2` / 尺寸线 `#BDB4A5` | `SpaceViewportEngine.ts` L343-L345 | 柔光阴影自然（`PCFShadowMap` 无锯齿黑斑），`NoToneMapping` 下墙体不压暗变灰 |
| 原木柜体与抽屉 | 柜门 `#D4B284` / 抽屉 `#CFAF82` / 空抽屉内底 `#C4A478` / 拉手 `#9C7C55` / 壳体 `#F4F0E8` | `SpaceViewportEngine.ts` L401-L416 | 保持日式无印暖木哑光质感（`roughness 0.55~0.92`），禁止过亮高光塑料感 |
| 品牌赤陶交互高亮 | 图形 `#D46B43` / 按下 `#BE5B35` / **浅底文字 `--terracotta-ink: #AE4722`**（浅底 `#FBF0EB`） | `design-tokens.json` `brand.*` | 激活态抽屉、选中 Tab、换季标记色调统一；浅底/白底赤陶文字对比度 `>= 5.0:1 (AA)` |
| 临期琥珀预警 | 指示 `#D99B26` / **文字 `--amber-ink: #8E5D09`**（浅底 `#FDF5E6`） | `design-tokens.json` `status.amber*` | `!` 脉冲点、3D Pin 呼吸点及临期抽屉色彩协调；标签文字对比度 `5.21:1 (AA)`（替代原 `#B27912`） |
| 已过期与今日到期红标 | 主警示 `#C84B31` / **深红文字 `--status-expired-ink: #B03720`**（浅底 `#FDECE8`） | `design-tokens.json` `status.expired*` | `days < 0` 必须显示正数红标「已过期 N 天」，`days === 0` 显示「今日到期」，对比度 `5.37:1 (AA)` |
| 非命中态退让色调 | 壳体 `#F2EFEA` / 木门 `#E6E2DA` / 抽屉 `#DED9CF` | `SpaceViewportEngine.ts` L531-L565 | 开启过期/换季滤镜时，未命中家具温和退为低饱和米灰，形成明确视觉景深 |
| 8 色莫兰迪家庭成员头像 | `#BA532E` / `#5D7759` / `#556D85` / `#966824` / `#7D5C7E` / `#3F726B` / `#9B5463` / `#5A524A` | `design-tokens.json` `avatar.1~8` | 全 8 色搭配白色首字均满足 `>= 4.8:1 (WCAG AA)`；同步核验 4 级中文角色徽章 |

### 5.2 联合验收门禁与 Golden Screenshots 稳态回归
1. **Golden Screenshots（5 张核心基准 + 4 张状态图，PO 冻结稳态规则）**：由 `屋企3D收纳-美术设计师`（Lane D Item #11）与测试共同审签 **`390×844`（Android 主流视口）** 与 **`1440×900`（桌面调试视口）** 两档分辨率，Playwright 截图门禁强制启用：
   - **稳态防抖策略**：统一启用 `animations: 'disabled'` 冻结 `.cube-float`、`.splash-progress-fill` 与 `.amber-pulse` CSS 动画，并在触发镜头/抽屉切换后等待 `400ms~600ms` 至 `SpaceViewportEngine` Dirty-Flag 渲染完全静止再抓图，断言 `toHaveScreenshot({ maxDiffPixelRatio: 0.015 })`。
   - **5 张核心基准图**：
     - `01-splash-screen.png`（开屏原木图标与排版）
     - `02-bedroom-overview.png`（主卧大视野 + 投影 Pin + 左侧 Scrubber）
     - `03-medicine-focused.png`（聚焦药箱双抽屉 + 反色「返回主卧」+ `item.icon` 彩色徽章 + 正数红标）
     - `04-expiry-lens-xray.png`（过期预警滤镜 + 轻透视叠加态）
     - `05-photo-scan-modal.png`（AI 拍照识物半屏弹窗：含顶部「今日余 N/100 次」、`bbox` 多态框与 Safe Area）
   - **4 张补充状态规范截图**：`empty-room`（空房间暖木引导）、`empty-drawer`（空抽屉凹槽底 `#C4A478` + 引导插画）、`offline-banner`（顶部暖灰离线预览横幅 `#EFECE6`）、`viewer-readonly`（`VIEWER` 访客置灰禁用态）。
2. **物品图标与通知配置核验（Lane D 同步项）**：
   - 验证首批 **20 枚现网 `item.icon`**（`24×24 / 1.75px / currentColor`）在 `BottomSheetPanel.vue` 动态映射替换原 `<Package>`；
   - 核验过期物品正数红标「已过期 N 天」/「今日到期」文案与 `#B03720 / #FDECE8` 样式；
   - 核验 `capacitor.config.ts` 本地通知小图标配置对齐 `ic_stat_stownest`。
