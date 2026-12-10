/**
 * 端侧公共流程：会话重置 / 登录 / 3D 视口收敛等待 / 设备内切账号。
 *
 * 为什么需要单独一层：Android 构建里 `import.meta.env.DEV === false`，演示账号切换器被折叠，
 * 因此「换账号」在端侧只能走「登出 → AuthPanel → 重新登录」这一条真路径。
 */
import { createHash } from 'node:crypto';

import { expect } from '@playwright/test';

import type { Locator } from '@playwright/test';

import type { DeviceController } from './device';
import { attach, type UiSession } from './fixtures';

/**
 * 重新接管当前 WebView 页面。
 *
 * WebView 的 devtools target id 会在渲染进程重建后变化（重载/回收），旧 `page` 句柄随即失效；
 * 这里把 ui 上的 browser/context/page/shell/sheet/cdp 全部换成新的，用例可以继续跑。
 */
export async function reattach(ui: UiSession): Promise<void> {
  const fresh = await attach();
  ui.browser = fresh.browser;
  ui.context = fresh.context;
  ui.page = fresh.page;
  ui.cdp = fresh.cdp;
  ui.shell = fresh.shell;
  ui.sheet = fresh.sheet;
  ui.screenshot = fresh.screenshot;
}

/**
 * 重载 WebView 页面（证书忽略必须在本 session 上已设置，见 fixtures.attach）。
 *
 * 注意：**不要**用 `waitForLoadState('networkidle')` —— 登录后页面会挂一条 SSE 长连接，
 * networkidle 永远等不到，会把用例拖到超时（层 2 首轮实测踩过）。
 */
export async function reloadWebView(ui: UiSession): Promise<void> {
  try {
    await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
  } catch (err) {
    // WebView 渲染进程重建会把旧 target 关掉：重新接管后重试一次（只重试一次，不无限重试）
    console.log(`[flows] reload 失败，重新接管 WebView 后重试一次：${(err as Error).message}`);
    await reattach(ui);
    await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
  }
  await ui.page.waitForFunction(
    () => {
      const has = (id: string) => !!document.querySelector(`[data-testid="${id}"]`);
      return has('splash-overlay') || has('auth-panel') || has('household-switcher') || has('boot-error-panel');
    },
    undefined,
    { timeout: 45_000 }
  );
  await dismissSplash(ui);
}

/**
 * 关闭启动页（幂等）。
 *
 * 实测坑：AuthPanel 是 `z-[55]` 全屏层，会拦截启动页「进入我的屋企」按钮的指针事件，
 * 于是 `click()` 必然动作性超时（层 2 首轮就是在这里白等了 30s/次）。
 * 因此：先等 SplashScreen 自带的 2300ms 自动消失定时器，仍可见则用 DOM `click()` 直接触发。
 */
export async function dismissSplash(ui: UiSession): Promise<void> {
  const overlay = ui.page.getByTestId('splash-overlay');
  if (!(await overlay.isVisible().catch(() => false))) return;
  await overlay.waitFor({ state: 'hidden', timeout: 4_000 }).catch(() => undefined);
  if (await overlay.isVisible().catch(() => false)) {
    await ui.page.evaluate(() => {
      const btn = document.querySelector('[data-testid="splash-enter-btn"]') as HTMLElement | null;
      btn?.click();
    });
    await overlay.waitFor({ state: 'hidden', timeout: 4_000 }).catch(() => undefined);
  }
}

/**
 * 把 App 拉回前台并清掉系统权限弹窗。
 * 系统弹窗抢焦点时：adb 按键全部打到弹窗、WebView 停止合成（CDP 截图挂死）。
 */
export async function stabilizeForeground(ui: UiSession, device?: DeviceController): Promise<void> {
  if (!device) return;
  if (device.resolvePermissionDialog()) {
    console.log('[flows] 已点掉系统权限弹窗');
  }
  device.ensureAppForeground();
  await ui.page.waitForTimeout(300);
}

/** 页面句柄失效（WebView 渲染进程被回收/重建）时重新接管。 */
export async function ensureLive(ui: UiSession): Promise<void> {
  if (!ui.page.isClosed()) return;
  console.log('[flows] 页面句柄已关闭，重新接管 WebView');
  await reattach(ui);
}

/** 清掉本地 token 并回到未登录态（AuthPanel）。 */
export async function resetToAuthPanel(ui: UiSession): Promise<void> {
  await ensureLive(ui);
  await withPageRetry(ui, async () => {
    await ui.page.evaluate(() => window.localStorage.clear());
    await reloadWebView(ui);
    await dismissSplash(ui);
  });
  await expect(ui.shell.authPanel).toBeVisible({ timeout: 20_000 });
}

export async function loginAs(ui: UiSession, account: string, password: string): Promise<void> {
  await expect(ui.shell.authPanel).toBeVisible({ timeout: 20_000 });
  await ui.shell.submitLogin(account, password);
  await expect(ui.shell.authPanel).toBeHidden({ timeout: 30_000 });
  await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
  await dismissSplash(ui);
}

/** 登出（真实点击）并停在 AuthPanel。 */
export async function logout(ui: UiSession): Promise<void> {
  await ui.sheet.tab('family').click();
  await expect(ui.shell.logoutBtn).toBeVisible({ timeout: 15_000 });
  await ui.shell.logoutBtn.click();
  await expect(ui.shell.authPanel).toBeVisible({ timeout: 20_000 });
}

/** 直接写入 token 再重载：用于「已登录态冷启动」验证（等价 App 重启后的会话恢复）。 */
export async function restoreSession(ui: UiSession, token: string): Promise<void> {
  await ui.page.evaluate((t: string) => window.localStorage.setItem('stownest_token', t), token);
  await reloadWebView(ui);
}

export async function currentToken(ui: UiSession): Promise<string | null> {
  return ui.page.evaluate(() => window.localStorage.getItem('stownest_token'));
}

export async function bodyText(ui: UiSession): Promise<string> {
  return ui.page.evaluate(() => document.body.innerText);
}

/** WebGL 上下文存活探测（A4/A10 的「无 WebGL context lost」半条命）。 */
export async function webglContextAlive(ui: UiSession): Promise<{ canvases: number; lost: number; alive: number }> {
  return ui.page.evaluate(() => {
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let lost = 0;
    let alive = 0;
    for (const canvas of canvases) {
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (!gl) continue;
      if (gl.isContextLost()) lost += 1;
      else alive += 1;
    }
    return { canvases: canvases.length, lost, alive };
  });
}

/**
 * 「页面句柄失效」重试包装：WebView 渲染进程被系统回收/重建时，Playwright 会抛
 * `Target page, context or browser has been closed`。这里重新接管后重试一次（只一次）。
 */
export async function withPageRetry<T>(ui: UiSession, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const message = (err as Error).message ?? '';
    if (!/has been closed|Target closed|page, context or browser/i.test(message)) throw err;
    console.log(`[flows] 页面句柄失效，重新接管后重试：${message.split('\n')[0]}`);
    await reattach(ui);
    return fn();
  }
}

/**
 * 真机输入路径写入（`adb shell input text`），带「聚焦确认 + 落值确认 + 最多 2 次重试」。
 *
 * 为什么不能只 `locator.click()` + `inputText()`：模拟器上软键盘弹出会带来一次布局位移，
 * 偶发出现「点击时焦点还没落到输入框」的情况，于是 adb 注入的按键落到空处（层 2 实测：姓名框为空，
 * 表单 `required` 拦下提交、弹窗不关闭）。这里显式校验 `document.activeElement` 与最终 value。
 */
export async function typeWithDeviceInput(
  device: DeviceController,
  target: Locator,
  text: string,
  attempts = 3
): Promise<string> {
  for (let i = 0; i < attempts; i += 1) {
    await target.click({ timeout: 15_000 });
    await target
      .evaluate(
        (el, ms) =>
          new Promise<void>((resolve) => {
            const started = performance.now();
            const tick = () => {
              if (document.activeElement === el || performance.now() - started > ms) resolve();
              else requestAnimationFrame(tick);
            };
            tick();
          }),
        1_500
      )
      .catch(() => undefined);
    await target.evaluate((el) => (el as HTMLInputElement).select?.()).catch(() => undefined);
    device.inputText(text);
    await target.page().waitForTimeout(400);
    const value = await target.inputValue();
    if (value === text) return value;
    console.log(`[flows] 真机输入第 ${i + 1} 次落值="${value}"（期望 "${text}"），重试`);
  }
  return target.inputValue();
}

/**
 * 打开「入库」表单（底部导航居中赤陶「+」）。
 *
 * 为什么不直接用 `BottomSheetPage.openPhotoScanBtn`：该复合定位器在「已聚焦某抽屉」时会同时命中
 * 空抽屉引导按钮「拍照或手动入库」与 `tab-add-btn`，触发 Playwright 严格模式违例（层 2 实测）。
 * 这里直接用 testid 单一元素，语义等价。
 */
export async function openItemForm(ui: UiSession): Promise<void> {
  await ui.sheet.tab('space').click();
  await ui.page.getByTestId('tab-add-btn').click({ timeout: 15_000 });
  await expect(ui.sheet.photoScanModal).toBeVisible({ timeout: 20_000 });
}

/** 当前 rAF 帧率（mm 级证据：模拟器只有 15~18fps，固定毫秒等待不可靠）。 */
export async function measureRafFps(ui: UiSession, windowMs = 1000): Promise<number> {
  return ui.page.evaluate(
    (ms: number) =>
      new Promise<number>((resolve) => {
        let frames = 0;
        const start = performance.now();
        const loop = () => {
          frames += 1;
          if (performance.now() - start < ms) requestAnimationFrame(loop);
          else resolve(Math.round((frames * 1000) / (performance.now() - start)));
        };
        requestAnimationFrame(loop);
      }),
    windowMs
  );
}

export interface IdleReport {
  stableFrames: number;
  samples: number;
  elapsedMs: number;
  fps: number;
  hashes: string[];
}

/**
 * 等 3D 视口真正静止：**按「画面连续 N 帧 hash 相同」判定**，不用固定 sleep。
 *
 * 依据：`SpaceViewportEngine.tick` 只在 `moving === true` 时继续 `requestAnimationFrame`，
 * 缓动收敛后不再排帧（`rafId` 停在 null），所以「合成帧不再变化」与「引擎 idle」等价。
 * 引擎目前**没有**对外暴露 idle 查询 API（`rafId` 是 private），这一点已在报告里记为依赖项。
 *
 * `page.screenshot()` 取的是合成后的帧，因此对 WebGL 画布同样有效（不需要 preserveDrawingBuffer）。
 */
export async function waitForViewportIdle(
  ui: UiSession,
  options: { requiredStable?: number; timeoutMs?: number; intervalMs?: number } = {}
): Promise<IdleReport> {
  const requiredStable = options.requiredStable ?? 3;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 150;
  const started = Date.now();
  const hashes: string[] = [];
  let stableFrames = 0;
  let samples = 0;

  while (Date.now() - started < timeoutMs) {
    // 截图必须带超时：一旦系统页/权限弹窗抢到前台，WebView 会停止合成，`screenshot()` 无超时会一直挂到
    // 用例级超时（5 分钟白等，且拿不到任何定位信息）。这里显式超时，让它报错而不是挂死。
    const shot = await ui.page.screenshot({ animations: 'disabled', timeout: 15_000 });
    const hash = createHash('sha1').update(shot).digest('hex').slice(0, 12);
    samples += 1;
    hashes.push(hash);
    if (hashes.length > 1 && hashes[hashes.length - 2] === hash) {
      stableFrames += 1;
      if (stableFrames >= requiredStable) break;
    } else {
      stableFrames = 0;
    }
    await ui.page.waitForTimeout(intervalMs);
  }

  const fps = await measureRafFps(ui, 600);
  const report: IdleReport = { stableFrames, samples, elapsedMs: Date.now() - started, fps, hashes };
  if (stableFrames < requiredStable) {
    throw new Error(
      `3D 视口在 ${timeoutMs}ms 内未收敛（连续相同帧 ${stableFrames}/${requiredStable}，采样 ${samples} 次，fps≈${fps}）：${hashes.join(',')}`
    );
  }
  return report;
}
