# ART-01：Android 启动图标、通知小图标与开屏等轴测矢量规范

> 产出角色：`屋企3D收纳-美术设计师` | 对齐：`02-ui-3d-asset-integration-spec.md` §5.1 & `SplashScreen.vue` | 日期：2026-12-09  
> 资产目录：`memory/assets/android/`

---

## 1. 交付文件与安全区验收标准

| 文件名 | 画布规格 | 安全区限制 | 用途说明 |
| :--- | :---: | :---: | :--- |
| `ic_launcher_foreground.svg` | `432×432 px` (`108×108 dp`) | 核心立方体与抽出抽屉全部落在中心 **`264×264 px` (`66 dp`, `r <= 132 px`)** 安全圆内 | Android 自适应启动图标前景层（透明底，等轴测原木箱 + 抽出赤陶抽屉） |
| `ic_launcher_background.svg` | `432×432 px` (`108×108 dp`) | 全幅铺满（无边框裁剪敏感元素） | 自适应图标背景层（`#F3F1EC` 暖白纸感渐变 + `.studio-grid` 微弱建筑点阵） |
| `ic_launcher_monochrome.svg` | `432×432 px` (`108×108 dp`) | 中心 `264×264 px` 安全圆内 | Android 13+ Material You 主题单色图标（纯 `#000000` + 负空间缝隙供系统动态染色） |
| `ic_stat_stownest.svg` | `24×24 px` (`24×24 dp`) | `[3.2, 21.5]` 安全框内 | **替换 `capacitor.config.ts` L12 占位符 `ic_stat_icon_config_sample`**，仅含纯白 `#FFFFFF` 与透明通道 |
| `splash_icon_android12.svg` | `288×288 px` (`288×288 dp`) | 居中直径 **`152 px`**（严格小于 Android 12+ `192 dp` 圆形裁切安全区） | Android 12+ 原生 `SplashScreen` API 中心图标，搭配背景色 `#F3F1EC` |

---

## 2. 多厂商启动器遮罩兼容性核验

`ic_launcher_foreground.svg` 的几何最远顶点距离中心 `(216, 216)` 仅为 **`110 px`**（相对 `432 px` 画布占 `50.9%`），抽出赤陶抽屉最远端距中心 **`102 px`**，在以下主流 Android 桌面裁剪遮罩下均保有 `>= 22 px` 安全余量，零裁切风险：
- **标准圆形（Pixel / 原生 Android）**：`r = 132 px` -> 四周留白充足；
- **圆角矩形 / Squircle（小米 MIUI / HyperOS、OPPO ColorOS、vivo OriginOS）** -> 四角完全不碰边；
- **水滴形 / 护盾形（部分定制 ROM）** -> 下沿与右斜边均落在安全圆内。

---

## 3. Android 工程导出密度与配置变更建议（供工程接入）

### 3.1 `mipmap` / `drawable` 导出像素矩阵

| 资源名称 | `mdpi` (`1x`) | `hdpi` (`1.5x`) | `xhdpi` (`2x`) | `xxhdpi` (`3x`) | `xxxhdpi` (`4x`) | 建议接入方式 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `ic_launcher`（自适应前景/背景/单色） | `108 px` | `162 px` | `216 px` | `324 px` | `432 px` | Android Studio Vector Asset 转 `res/drawable/ic_launcher_*.xml` + `mipmap-anydpi-v26/ic_launcher.xml` |
| `ic_stat_stownest`（通知小图标） | `24 px` | `36 px` | `48 px` | `72 px` | `96 px` | `res/drawable-*/ic_stat_stownest.png`（或 Vector Drawable），必须纯白 `#FFFFFF` |
| `splash_icon_android12` | `288 px` | `432 px` | `576 px` | `864 px` | `1152 px` | 优先使用单份 `drawable/splash_icon_android12.xml` Vector Drawable |

### 3.2 `apps/mobile/capacitor.config.ts` 更新契约

```ts
plugins: {
  LocalNotifications: {
    smallIcon: 'ic_stat_stownest', // 替换占位符 ic_stat_icon_config_sample
    iconColor: '#D46B43'           // 通知展开/图标底衬品牌赤陶橘
  }
}
```

---

## 4. 启动页等轴测矢量精修与系统状态栏适配

### 4.1 `SplashScreen.vue` 矢量精修要点（保留交互基线 1）
保留 `SplashScreen.vue`（L54–L64）的 `92×92` 画布与 `floatCube`（`3.2s`）动画曲线，在工程精修时建议补充两项细节提升 2x/3x 高分屏质感：
1. 增加顶面交界极细高光线（`#FAF7F2`，`stroke-width="1"`）以区分原木顶板与侧板受光；
2. 增加赤陶抽屉滑出后的凹槽阴影面（`#8C6E4A`），使等轴测立体抽屉更具真实物理进深。

### 4.2 浅色/深色系统状态栏与导航栏对比规则
- Android 应用主主题保持日间暖白基调：状态栏背景透明沉浸（`edgeToEdge`），系统状态栏文字与图标固定为 **深色图标（`lightStatusBars = true`）**，以确保在 `#F3F1EC` 背景下具备最高对比度。
- 当用户设备开启系统级深色模式时，**Android 12+ 系统自动启动页（Splash）仍建议锁定浅暖底 `#F3F1EC` 与深色状态栏图标**，防止与 WebView 首帧暖白画布之间出现黑屏闪烁；通知栏由系统自动以 `#FFFFFF` 剪影 + `iconColor: #D46B43` 着色，浅/深色通知抽屉均清晰可辨。
