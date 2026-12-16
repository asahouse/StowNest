# StowNest（屋企 3D 收纳）Lane D 首轮视觉与 3D 资产交付总索引

- **交付角色**：`屋企3D收纳-美术设计师`
- **追踪 Item**：`item 11`
- **日期**：2026-12-09
- **对齐基线**：PO M0 裁定、需求分析师 `v1.1`（`ART-01~06`、`UX-01~10`）、架构师 `02-ui-3d-asset-integration-spec.md`、测试 `03-uiux-3d-simulation-test-plan.md`（且未改动 `C:\Users\Benjamin\orca\projects\StowNest` 仓库任何文件）。

> **【同步确认 `msg_338665d6b0d9` / `msg_556434fed981` / `msg_72b7293a5fe1`】**：已将项目负责人长期红线（**Antigravity 订阅额度/usage limit 耗尽时立即停止本角色及下属 worker 推进、严禁盲目重试，第一时间向 `屋企3D收纳-PO` 上报待项目负责人确认恢复**）写入 `C:\Users\Benjamin\.orca\bots\3d-5\MEMORY.md`；收到 PO Item #12「确认继续」恢复指令后已完成全量资产校验并闭环，产出已完整兼容对齐 BA `v1.1` 新增的 `ART-02 #7`（私有 RustFS 照片签名过期静默重试兜底暖木占位图）与 `ART-04`（AI 每日 `100次/日` 剩余次数轻徽章与区分式 `429` 冷却提示条）。

---

## 1. 交付产物全清单（全部沉淀于 `C:\Users\Benjamin\.orca\bots\3d-5\memory\`）

| 交付类别 | 文件绝对路径 | 核心内容摘要 |
| :--- | :--- | :--- |
| **Design Tokens (JSON)** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\design-tokens.json` | 完整保留 13 个现有 `style.css` 变量；补全 WCAG AA 文字色、过期红 `#C84B31`、8 色莫兰迪头像、4 级中文角色徽章、`VIEWER` 只读态、Safe Area 与 3D 场景材质 Token |
| **Design System & CSS** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\01-design-system-and-tokens.md` | Tailwind CSS v4 `@theme` 映射代码、WCAG AA 对比度实测表、8 色莫兰迪头像、4 级中文角色徽章、`VIEWER` 只读规范、Safe Area 修正、`UX-05` 合并 `+` 按钮与 `UX-08` 阻尼条动态刻度 |
| **36 键物品图标规范** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\02-item-icons-36-spec.md` | 20 现网已用 + 16 一期扩展完整 36 键值词典、五级状态/品类着色优先级、前端 `itemIconRegistry.ts` 回退契约（`dumbbell` 留作 #37 扩展候选） |
| **首批 20 现网物品 SVG** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\assets\icons-v1\*.svg`（共 20 枚） | `pill`、`heart-pulse`、`bandage`、`shirt`、`layers`、`package`、`snowflake`、`bed-double`、`book-open`、`scissors`、`key-round`、`sparkles`、`coffee`、`package-open`、`battery-charging`、`wrench`、`wheat`、`soup`、`droplet`、`cup-soda`（严格 `24×24 / 1.75px / currentColor / <= 2 KB`，零硬编码色） |
| **ART-01 Android 图标规范** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\03-art01-android-icons-and-splash.md` | 自适应图标 66dp 安全区核验、多密度导出矩阵、`capacitor.config.ts` 更新契约（`ic_stat_stownest`）、`SplashScreen.vue` 矢量精修与浅/深色系统状态栏规则 |
| **ART-01 Android 原生 SVG** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\assets\android\*.svg`（共 5 枚） | `ic_launcher_foreground.svg` (`432×432`)、`ic_launcher_background.svg` (`432×432`)、`ic_launcher_monochrome.svg` (`432×432`)、`ic_stat_stownest.svg` (`24×24` 纯白剪影)、`splash_icon_android12.svg` (`288×288`) |
| **ART-03/04/06 3D 与 AI 规范** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\04-art03-3d-parametric-and-ai-bbox-spec.md` | 零 `.glb` 坐标系与 `+Z` 正面修复（`UX-01`）、9 款参数化家具比例与去门板改造（`UX-02`）、抽屉空/半满/满三态色板（`UX-03`）、房间地毯语义（`UX-04`）、Pin 防重叠（`UX-10`）、编辑态网格/吸附视觉、`bbox` 五态框选及 **BA v1.1 每日配额轻徽章与区分式 `429` 冷却条** |
| **ART-02(v1.1)/05 空态与红标规范** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\05-art05-empty-states-and-expired-badge.md` | 8 套空态/异常/占位插画文案与 `VIEWER` 互斥规则、RustFS 照片签名过期静默重试视觉流、正数红标「已过期 N 天」四档组件样式（修复 `余 -X 天`）及离线/只读横幅样式 |
| **ART-02/05 状态插画 SVG** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\assets\illustrations\*.svg`（共 8 枚） | `illu-empty-room.svg`、`illu-empty-drawer.svg`、`illu-empty-search.svg`、`illu-offline.svg`、`illu-permission-viewer.svg`、`illu-webgl-fallback.svg`、`illu-healthy-clear.svg`、**`illu-photo-fallback.svg`**（BA v1.1 RustFS 占位） |
| **ToneMapping 与 QA 对齐** | `C:\Users\Benjamin\.orca\bots\3d-5\memory\06-tonemapping-and-visual-qa-alignment.md` | `AgXToneMapping` vs `NoToneMapping` sRGB 量化偏移对比、一期冻结结论、5 张 Golden Screenshots + 4 张补充状态图视觉验收与 Playwright 稳态截图建议 |

---

## 2. Three.js `0.187.0` 色调映射推荐方案

- **推荐结论**：**一期 MVP（零 `.glb` 纯参数化暖木比例模型）明确冻结使用 `THREE.NoToneMapping`**（显式配置 `renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;` + LDR 光强上限 `ambient + sun <= 1.25`）。
- **核心依据**：按 Three.js `0.187.0` `AgXToneMapping` 着色曲线实测，`AgX(exposure=1.0)` 会将暖白墙面 `#F0ECE4` 压灰至 `#C5C3C0`、原木 `#D4B284` 褪淡至 `#B9A890`、品牌赤陶 `#D46B43` 压淡至 `#BB8064`，导致透明 Canvas 与 `#F3F1EC` 画布割裂。保留 `NoToneMapping` 可实现 3D 场景与 2D CSS Tokens 1:1 零色偏；二期引入 `.glb` 与 HDRI 时，建议优先评估 **`THREE.NeutralToneMapping`**。

---

## 3. 需 PO / 需求 / 架构 / 测试确认的 4 项要点

1. **ToneMapping 三方冻结**：确认一期统一在 `SpaceViewportEngine.ts` 显式冻结 `THREE.NoToneMapping`（二期 `.glb` 阶段再评估切换）。
2. **WCAG AA 校准色值合入**：现网 `#B27912`（浅底 `3.44:1`）、`#D46B43` 浅底文字（`3.14:1`）及原 3 个头像色对白色首字均低于 `4.5:1`，建议统一合入本版校准后的 `--amber-ink: #8E5D09`、`--terracotta-ink: #AE4722`、`--status-expired-ink: #B03720` 与 8 色莫兰迪头像（均 `>= 4.8:1`）。
3. **36 键图标词典排期**：首批 20 枚现网已用 SVG 已全部就绪可直接接入替换 `<Package />`；其余 16 枚扩展 SVG 将在后端 AI 识物白名单联调前交付，`dumbbell` 留作 #37 扩展候选。
4. **Android 通知图标配置与截图门禁**：建议将 `capacitor.config.ts` 中 `LocalNotifications.smallIcon` 从 `ic_stat_icon_config_sample` 更新为 `ic_stat_stownest`；建议测试团队对 5 张 Golden Screenshots 启用 Playwright `animations: 'disabled'` 并等待 Dirty-Flag 静止后再比对。
