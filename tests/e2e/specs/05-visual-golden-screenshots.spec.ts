import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * Lane D (Item #11) 与 PO 冻结视觉门禁剧本：
 * - 覆盖两档审签分辨率：390x844 (android-golden) 与 1440x900 (desktop-preview)；
 * - 统一采用 animations: 'disabled' 冻结 CSS 呼吸/进度动画 + 500ms Dirty-Flag 停帧等待；
 * - 覆盖 5 张核心 Golden Screenshots + 4 张补充状态规范截图。
 *
 * 基线平台 = win32（18 张 `*-win32.png` 冻结图，见 tests/e2e/README.md）。
 * CI：本剧本只在 `ci-e2e-security.yml` 的 `e2e-visual-golden` job（windows-latest）执行，
 * ubuntu 的 `e2e` job 以 `--grep-invert "Lane D Visual QA"` 排除本文件，
 * 避免用 Linux 渲染结果去比对 win32 冻结基线（那是纯粹的平台差异假红）。
 */
const GOLDEN_VIEWPORTS = new Set(['android-golden', 'desktop-preview']);
/** Golden 视口清单即本项目矩阵中的 2 档冻结视口（与 playwright.config.ts 的 project 名一致） */
const GOLDEN_PROJECT_ORDER = ['android-golden', 'desktop-preview'] as const;
/** 每个 Golden 视口 9 张截图（5 张核心 + 4 张补充状态） */
const GOLDEN_SCREENSHOTS_PER_PROJECT = 9;
/** 冻结基线总数：9 张 × 2 档视口 = 18 张 `*-win32.png` */
const GOLDEN_SCREENSHOTS_TOTAL = GOLDEN_SCREENSHOTS_PER_PROJECT * GOLDEN_PROJECT_ORDER.length;
/**
 * 防假绿计数落盘：Playwright 的 worker 进程按 project 划分（同一 project 内复用），
 * 因此单进程内的计数器无法直接得到 18，需跨 project 汇总。
 */
const GOLDEN_COUNT_FILE = resolve(process.cwd(), 'test-results', 'golden-snapshot-counts.json');

let capturedSnapshots = 0;

function readCounts(): Record<string, number> {
  if (!existsSync(GOLDEN_COUNT_FILE)) return {};
  try {
    return JSON.parse(readFileSync(GOLDEN_COUNT_FILE, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}

function writeCounts(counts: Record<string, number>): void {
  mkdirSync(dirname(GOLDEN_COUNT_FILE), { recursive: true });
  writeFileSync(GOLDEN_COUNT_FILE, JSON.stringify(counts, null, 2));
}

/**
 * 统一封装截图断言：保留原有的 animations/maxDiffPixelRatio 冻结参数（不放宽），
 * 并在每次真正执行 `toHaveScreenshot` 之后 ++，作为「截图确实执行了」的硬证据。
 * 基线缺失时 Playwright 自身会写 actual 并失败，本封装不会吞掉任何失败。
 */
async function expectGolden(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, {
    animations: 'disabled',
    maxDiffPixelRatio: 0.015
  });
  capturedSnapshots += 1;
  console.log(`[golden] captured ${name} (${capturedSnapshots}/${GOLDEN_SCREENSHOTS_PER_PROJECT} this project)`);
}

// 平台门控（PR #1 方案 A）：基线仅在 win32 冻结，本地 Linux/macOS 跳过并打印明确原因；
// CI 一律不命中此分支（CI 的 Golden 只在 windows-latest 的 e2e-visual-golden job 执行）。
test.skip(
  process.platform !== 'win32' && !process.env.CI,
  'golden 基线为 win32 冻结；Linux/macOS 请在 CI 的 windows-latest job 查看'
);

async function setupMockedOnlineSnapshot(
  page: Page,
  snapshotOverride: Record<string, unknown>
): Promise<void> {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'OK', message: 'success', data: { service: 'stownest-api', status: 'UP' } })
    })
  );
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'OK',
        message: 'success',
        data: {
          token: 'golden-token',
          userId: 1,
          username: 'demo',
          nickname: '我',
          avatarBg: '#BA532E',
          deviceType: 'WEB',
          defaultHouseholdId: 1001,
          households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 }]
        }
      })
    })
  );
  await page.route('**/api/v1/households/1001/snapshot', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'OK', message: 'success', data: snapshotOverride })
    })
  );
  await page.route('**/api/v1/households/1001/events', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001}\n\n'
    })
  );
}

test.describe('Lane D Visual QA & Golden Screenshots Gate', () => {
  /**
   * 单用例上限从全局 45s 提到 120s：只给「自适应等待」留够窗口，不改任何断言/容差。
   * 根据：windows-latest + SwiftShader 实测 110~130ms/帧，聚焦缩放的缓动需要 ~50 帧（≈6s），
   * Core-5 用例里有多处镜头/抽屉过渡，45s 会被这些真实耗时吃掉（PR #18 首轮失败日志：
   * viewport 在 5000ms 内未静止（引擎 idle=false, zoomResidual=0.0057, frameDiff=3.6%, maxRafGap=313ms））。
   * 单次等待仍有 20000ms 硬上限且超时必抛错，截图次数与跳过数不变。
   */
  test.describe.configure({ timeout: 120_000 });
  test.beforeAll(({}, workerInfo) => {
    capturedSnapshots = 0;
    // 计数文件由首个 Golden project 的 worker 清理（worker 进程按 project 划分，顺序由 config 决定）
    if (workerInfo.project.name === GOLDEN_PROJECT_ORDER[0]) {
      rmSync(GOLDEN_COUNT_FILE, { force: true });
    }
    console.log(
      `[golden] beforeAll project=${workerInfo.project.name} platform=${process.platform} CI=${process.env.CI ?? 'false'} capturedSoFar=${capturedSnapshots} expectedTotal=${GOLDEN_SCREENSHOTS_TOTAL}`
    );
  });

  test.afterAll(({}, workerInfo) => {
    const project = workerInfo.project.name;
    if (!GOLDEN_PROJECT_ORDER.some((name) => name === project)) {
      console.log(`[golden] project=${project} is not a golden viewport; skipped, captured=${capturedSnapshots}`);
      return;
    }
    const counts = readCounts();
    counts[project] = capturedSnapshots;
    writeCounts(counts);
    const total = GOLDEN_PROJECT_ORDER.reduce((sum, name) => sum + (counts[name] ?? 0), 0);
    console.log(
      `[golden] afterAll project=${project} captured=${capturedSnapshots}/${GOLDEN_SCREENSHOTS_PER_PROJECT} aggregate=${total}/${GOLDEN_SCREENSHOTS_TOTAL} counts=${JSON.stringify(counts)}`
    );
    if (!process.env.CI) return;
    // 防假绿 1：单档视口必须恰好执行 9 张（skipped/failed 都会让计数不足）
    expect(
      capturedSnapshots,
      `golden project ${project} must execute ${GOLDEN_SCREENSHOTS_PER_PROJECT} screenshots (no skips, no early failures)`
    ).toBe(GOLDEN_SCREENSHOTS_PER_PROJECT);
    // 防假绿 2：最后一个 Golden 视口收尾时，跨 project 汇总必须恰好 18 张
    if (project === GOLDEN_PROJECT_ORDER[GOLDEN_PROJECT_ORDER.length - 1]) {
      expect(
        total,
        `golden run must execute ${GOLDEN_SCREENSHOTS_TOTAL} screenshots across ${GOLDEN_PROJECT_ORDER.join(' + ')}`
      ).toBe(GOLDEN_SCREENSHOTS_TOTAL);
    }
  });

  test.beforeEach(({}, testInfo) => {
    test.skip(
      !GOLDEN_VIEWPORTS.has(testInfo.project.name),
      'Golden screenshot gates run specifically on android-golden (390x844) and desktop-preview (1440x900)'
    );
  });

  test('Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)', async ({ page }) => {
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.waitForViewportIdle();

    // 01: Splash Screen
    await expect(shell.splashOverlay).toBeVisible();
    await expectGolden(page, '01-splash-screen.png');

    // 02: Bedroom Overview + Pins + RoomScrubber
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportIdle();
    await expectGolden(page, '02-bedroom-overview.png');

    // 03: Medicine Drawer Focused + Inverted Room Return Label
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportIdle();
    await expectGolden(page, '03-medicine-focused.png');

    // 04: Expiry Lens + X-Ray Overlay
    await shell.selectLens('expiry');
    await shell.xrayToggleBtn.click();
    await shell.waitForViewportIdle();
    await expectGolden(page, '04-expiry-lens-xray.png');

    // 05: AI Photo Scan Modal
    await shell.xrayToggleBtn.click();
    await shell.selectLens('normal');
    await sheet.openPhotoScanModal();
    await shell.waitForViewportIdle();
    await expectGolden(page, '05-photo-scan-modal.png');
  });

  test('Supplementary State 06: Empty Room (no furnitures)', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: 1,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: []
        }
      ],
      items: [],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportIdle();

    await expectGolden(page, '06-state-empty-room.png');
  });

  test('Supplementary State 07: Empty Drawer (0 items in focused compartment)', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: 1,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: '1002',
              roomId: '101',
              name: '衣柜 A · 药箱与日用抽屉',
              shortName: '药箱抽屉',
              subtitle: '空抽屉引导验证',
              templateType: 'drawer_unit',
              pos: [-0.3, 0.65, -1.75],
              size: [1.45, 1.3, 0.72],
              rotationY: 0,
              sharedMemberIds: [1],
              compartments: [
                {
                  id: '10003',
                  furnitureId: '1002',
                  parentId: null,
                  name: '上层常备药格',
                  kind: 'drawer',
                  localOffset: [0, 0.24, 0.02],
                  size: [1.22, 0.36, 0.6],
                  slideDir: [0, 0, 0.52]
                }
              ]
            }
          ]
        }
      ],
      items: [],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportIdle();

    await expectGolden(page, '07-state-empty-drawer.png');
  });

  test('Supplementary State 08: Offline Banner & Family View', async ({ page }) => {
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.tab('family').click();
    await shell.waitForViewportIdle();

    await expectGolden(page, '08-state-offline-banner.png');
  });

  test('Supplementary State 09: VIEWER Read-Only Mode', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'VIEWER',
      snapshotVersion: 12,
      members: [{ userId: 4, name: '访客', initials: '访', avatarBg: '#5A524A', role: 'VIEWER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: '1002',
              roomId: '101',
              name: '衣柜 A · 药箱与日用抽屉',
              shortName: '药箱抽屉',
              subtitle: '双层抽屉 · 家庭共享',
              templateType: 'drawer_unit',
              pos: [-0.3, 0.65, -1.75],
              size: [1.45, 1.3, 0.72],
              rotationY: 0,
              sharedMemberIds: [4],
              compartments: [
                {
                  id: '10003',
                  furnitureId: '1002',
                  parentId: null,
                  name: '上层常备药格',
                  kind: 'drawer',
                  localOffset: [0, 0.24, 0.02],
                  size: [1.22, 0.36, 0.6],
                  slideDir: [0, 0, 0.52]
                }
              ]
            }
          ]
        }
      ],
      items: [
        {
          id: '1',
          householdId: 1001,
          compartmentId: '10003',
          name: '布洛芬缓释胶囊',
          category: '药品',
          icon: 'pill',
          quantity: 1,
          expireAt: '2026-12-23',
          seasonal: false,
          takenByName: null,
          updatedByName: '我',
          version: 1
        }
      ],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportIdle();

    await expectGolden(page, '09-state-viewer-readonly.png');
  });
});
