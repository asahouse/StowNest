// QA 阶段三 Wave 1 · 任务 2.4 生产构建冒烟（不在默认 E2E 套件内，需先 `pnpm build && pnpm preview --port 4173`）：
// 断言生产 build（`import.meta.env.DEV === false`）下：
//  场景 A：/api/v1/health 失败 → 显式可重试错误态（boot-error-panel），且**不渲染**演示模式入口
//          → 证明「mock 仅显式开关（VITE_USE_MOCK=true）可进」，生产构建没有 UI 后门。
//  场景 B：/api/v1/health 正常但没有 token → 直接落在 AuthPanel，且**一次都没有** /auth/login
//          → 证明 bootstrap() 里的 demo 硬编码自动登录确实被移除（生产同样不回落 mock）。
import { chromium } from '@playwright/test';

const target = process.env.QA_PROD_URL ?? 'http://localhost:4173/';
const results = [];
const failures = [];

async function runScenario(name, routeMode) {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

  const apiCalls = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/api/')) apiCalls.push(`${req.method()} ${url.replace(/^https?:\/\/[^/]+/, '')}`);
  });

  await page.route('**/api/v1/health', (route) =>
    routeMode === 'abort'
      ? route.abort('failed')
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'OK', message: 'success', data: { status: 'UP' } })
        })
  );

  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="splash-enter-btn"]', { timeout: 15000 }).catch(() => {});
  const enter = page.locator('[data-testid="splash-enter-btn"]');
  if (await enter.count()) await enter.first().click().catch(() => {});
  await page.waitForTimeout(2000);

  const scenario = {
    name,
    bootErrorVisible: await page.locator('[data-testid="boot-error-panel"]').isVisible().catch(() => false),
    bootErrorMessage: await page.locator('[data-testid="boot-error-message"]').innerText().catch(() => ''),
    retryBtnCount: await page.locator('[data-testid="boot-retry-btn"]').count(),
    demoEntryCount: await page.locator('[data-testid="enter-demo-mode-btn"]').count(),
    authPanelVisible: await page.locator('[data-testid="auth-panel"]').isVisible().catch(() => false),
    householdSwitcherCount: await page.locator('[data-testid="household-switcher"]').count(),
    loginCalls: apiCalls.filter((c) => c.includes('/auth/login')),
    apiCalls
  };
  results.push(scenario);
  await browser.close();
  return scenario;
}

const a = await runScenario('A: /health 失败', 'abort');
if (!a.bootErrorVisible) failures.push('A: 未进入 boot-error-panel 显式错误态（疑似静默 mock）');
if (a.retryBtnCount === 0) failures.push('A: 错误态缺少可重试按钮');
if (a.demoEntryCount !== 0) failures.push(`A: 生产构建不得渲染演示模式入口，实际 ${a.demoEntryCount} 个`);
if (a.householdSwitcherCount !== 0) failures.push('A: 后端不可达却渲染出主界面（等于静默 mock）');

const b = await runScenario('B: /health 正常且无 token', 'ok');
if (!b.authPanelVisible) failures.push('B: 无 token 时应渲染 AuthPanel');
if (b.loginCalls.length !== 0) failures.push(`B: 生产构建不得自动请求 /auth/login，实际 ${b.loginCalls.length} 次`);
if (b.householdSwitcherCount !== 0) failures.push('B: 未登录却渲染出主界面（等于自动登录）');

console.log(JSON.stringify({ target, results, failures }, null, 2));
if (failures.length) {
  console.error('FAIL: ' + failures.join(' | '));
  process.exit(1);
}
console.log('PASS: 生产构建无 demo 自动登录、无演示模式入口、后端不可达时进入可重试错误态');
