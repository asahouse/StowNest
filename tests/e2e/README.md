# StowNest Playwright E2E 与视觉 Golden Screenshots 工程

## 运行前置条件
1. 安装依赖与 Chromium：
   ```powershell
   cd tests/e2e
   pnpm install
   npx playwright install chromium
   ```
2. 启动前端预览（默认 `http://localhost:5173`，如已启动后端与 Docker Compose 可跑全栈 SSE 同步；若仅跑离线与 Mock 拦截剧本则仅需前端 Vite 服务）：
   ```powershell
   cd apps/mobile
   pnpm dev
   ```
3. 全栈 E2E / CI 后端启动环境变量约定（阈值外部化，避免被测环境自身的限流把剧本打成 429）：
   - `STOWNEST_LOGIN_IP_LIMIT=400`：默认 `20 次 / 300 秒 / IP` 会在本地回环多上下文 Playwright E2E 登录时被打满，触发 429 并影响全栈 SSE 用例；
   - `STOWNEST_PASSWORD_FORGOT_PER_IP=400`、`STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT=400`：PKG-01 找回密码默认 `5 次 / 15 分钟 / IP`、`3 次 / 15 分钟 / 账号`，全量剧本（5 档视口 × 多次运行）会命中该保护；
   - `STOWNEST_INVITE_JOIN_PER_USER=400`：PKG-02 邀请码兑换默认按 `userId` 限流 `10 次 / 15 分钟`（防邀请码枚举），
     `08-household-manage.spec.ts` 在 5 档视口 × 多剧本下会超过该阈值并收到 429，故 E2E 环境同样放开。
   ```powershell
   $env:STOWNEST_LOGIN_IP_LIMIT = "400"
   $env:STOWNEST_PASSWORD_FORGOT_PER_IP = "400"
   $env:STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT = "400"
   $env:STOWNEST_INVITE_JOIN_PER_USER = "400"
   ```

## 核心命令
- 类型检查：`npx tsc --noEmit`
- 全量 E2E 回归：`pnpm test`
- 视觉 Golden Screenshots（`390x844` & `1440x900`）：`pnpm test:visual`
- 首轮或视觉变更后刷新基准图：`pnpm test:visual:update`

## WebGL 无头与稳态策略（对齐 Lane D 冻结基准）
- Chromium 强制启用 `--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`，确保无独立 GPU 的 CI 环境下 Three.js 稳定渲染。
- `toHaveScreenshot` 全局锁定 `maxDiffPixelRatio: 0.015` 与 `animations: 'disabled'`，冻结 `.cube-float`、`.splash-progress-fill` 与 `.amber-pulse` 动画。
- 每次镜头或抽屉状态变更后，调用 `SpaceShellPage.waitForViewportSettled(500)` 等待 `400ms~600ms` 至 `SpaceViewportEngine` Dirty-Flag 动画收敛停帧再抓图。

## 5 档视口矩阵
- `android-compact`: `360 x 640`（`dpr=2`, touch）
- `android-golden`: `390 x 844`（`dpr=2`, touch，Lane D PO 冻结移动端 Golden 视口）
- `android-standard`: `412 x 915`（`dpr=2.625`, touch）
- `tablet-portrait`: `768 x 1024`（`dpr=2`, touch）
- `desktop-preview`: `1440 x 900`（desktop，Lane D PO 冻结桌面端 Golden 视口）
