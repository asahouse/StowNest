# A 组（浮层互斥）验收脚本骨架 —— `tests/e2e/overlay-exclusivity.spec.ts`

> 由 `屋企3D收纳-美术设计师` 按规范 v1.2 §7.4 出稿，交 A 组实施 PR 自行落库。
> **不落仓库、不碰 `apps/`**：这是待粘贴稿，A 的 PR 拥有 `tests/e2e`。
> 口径：**30 个有序组合 + 6 个重入**（不是 15 对）。

## 0. 前置（缺一个就会假绿）

| 需求 | 选择器/接口 | 落地规范 |
| :-- | :-- | :-- |
| 6 个任务层根节点 | `[data-overlay-task="search\|itemEdit\|bulkImport\|household\|scan\|spaceEdit"]` | §8.2、§8.4-10 |
| 6 个入口 | `[data-open-task="<kind>"]` | §8.3-7（缺则加 `window.__stowTest.openTask`，生产剥离） |
| 顶栏 | `[data-testid="top-bar"]` | §8.3-7 |
| 楼层导航 | `[data-testid="floor-nav"]` | §8.3-8 |
| 状态条 | `[data-status-strip]` | §5.3 |
| 编辑态 Pin | `[data-pin][data-state="editing"]` | §4.4.1 |
| 3D 视口容器 | `[data-scene-viewport]` | §6.2 R2 |

## 1. 完整脚本

```ts
// tests/e2e/overlay-exclusivity.spec.ts
import { test, expect, type Page, type Locator } from '@playwright/test';

type Layer = 'search' | 'itemEdit' | 'bulkImport' | 'household' | 'scan' | 'spaceEdit';

const LAYERS: Layer[] = ['search', 'itemEdit', 'bulkImport', 'household', 'scan', 'spaceEdit'];

const visibleTasks = (page: Page): Locator =>
  page.locator('[data-overlay-task]:visible');

// 入口优先用真实用户路径；缺失时退回测试钩子（生产构建不得存在）
async function openTask(page: Page, kind: Layer): Promise<void> {
  const btn = page.locator(`[data-open-task="${kind}"]`);
  if (await btn.count()) {
    await btn.first().click();
    return;
  }
  await page.evaluate((k) => (window as any).__stowTest?.openTask?.(k), kind);
}

async function closeTask(page: Page): Promise<void> {
  const close = page.locator('[data-overlay-task] [data-close-task]');
  if (await close.count()) {
    await close.first().click();
  } else {
    await page.keyboard.press('Escape');
  }
}

const rect = async (l: Locator) => (await l.boundingBox())!;
const overlapArea = (a: any, b: any) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-scene-viewport]')).toBeVisible();
});

// ── A1：全局单例（30 个有序组合）───────────────────────────────
test.describe('A1 任务层全局单例', () => {
  for (const first of LAYERS) {
    for (const second of LAYERS) {
      if (first === second) continue;
      test(`${first} → ${second}`, async ({ page }) => {
        await openTask(page, first);
        await expect(page.locator(`[data-overlay-task="${first}"]`)).toBeVisible();
        await expect(visibleTasks(page)).toHaveCount(1);

        await openTask(page, second);

        // 顺序固定：先断旧层消失，再断新层出现（反了会假绿）
        await expect(page.locator(`[data-overlay-task="${first}"]`)).toHaveCount(0);
        await expect(page.locator(`[data-overlay-task="${second}"]`)).toBeVisible();
        await expect(visibleTasks(page)).toHaveCount(1);

        // 同帧：连续两帧都不允许出现 2 层
        for (let i = 0; i < 2; i++) {
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
          expect(await visibleTasks(page).count()).toBeLessThanOrEqual(1);
        }
      });
    }
  }

  // ── A1′：6 个重入 ──────────────────────────────────────────
  for (const k of LAYERS) {
    test(`重复打开 ${k} 不叠两层`, async ({ page }) => {
      await openTask(page, k);
      await openTask(page, k);
      await expect(page.locator(`[data-overlay-task="${k}"]`)).toHaveCount(1);
      await expect(visibleTasks(page)).toHaveCount(1);
    });
  }
});

// ── A2/A3：次层降级与恢复 ─────────────────────────────────────
test('A2/A3 打开时顶栏降级、关闭后恢复', async ({ page }) => {
  const topBar = page.locator('[data-testid="top-bar"]');
  const nav = page.locator('[data-testid="floor-nav"]');
  const opacity = async () =>
    Number(await topBar.evaluate((el) => getComputedStyle(el).opacity));

  const before = await opacity();
  await expect(nav).toBeVisible();

  await openTask(page, 'itemEdit');
  await expect(topBar).toHaveCSS('pointer-events', 'none');
  expect(await opacity()).toBeLessThanOrEqual(0.45);
  await expect(nav).toBeHidden();

  await closeTask(page);
  await expect(topBar).toHaveCSS('pointer-events', 'auto');
  expect(await opacity()).toBe(before);
  await expect(nav).toBeVisible();
});

// ── A4：气泡被 task 压掉 ──────────────────────────────────────
test('A4 气泡不得浮在 task 上', async ({ page }) => {
  await page.locator('[data-testid="household-switcher"]').click();
  await expect(page.locator('[data-popover]')).toBeVisible();

  await openTask(page, 'search');
  await expect(page.locator('[data-popover]')).toHaveCount(0);
  await expect(visibleTasks(page)).toHaveCount(1);

  // task 打开期间再点气泡入口 → 不弹
  await page.locator('[data-testid="household-switcher"]').click({ force: true }).catch(() => {});
  await expect(page.locator('[data-popover]')).toHaveCount(0);
});

// ── A5：状态条在文档流，不压 canvas / 列表 ────────────────────
test('A5 状态条不叠内容', async ({ page }) => {
  await page.goto('/?state=offline'); // 若无此入口，用 store 注入离线态
  const strip = page.locator('[data-status-strip]').first();
  await expect(strip).toBeVisible();

  const s = await rect(strip);
  const canvas = await rect(page.locator('[data-scene-viewport]'));
  expect(overlapArea(s, canvas)).toBe(0);

  const list = page.locator('[data-testid="bottom-sheet"]');
  if (await list.count()) {
    expect(overlapArea(s, await rect(list))).toBe(0);
  }
});

// ── A6：面板内二级页不新增 z 层 ──────────────────────────────
test('A6 家庭管理二级页不叠新层', async ({ page }) => {
  await openTask(page, 'household');
  const depth = await visibleTasks(page).count();

  const secondary = page.locator('[data-overlay-task="household"] [data-page-push]');
  if (await secondary.count()) {
    await secondary.first().click();
    expect(await visibleTasks(page).count()).toBe(depth); // 仍是 1
    await page.locator('[data-overlay-task="household"] [data-page-back]').click();
  }
  await expect(page.locator('[data-overlay-task="household"]')).toBeVisible();
});

// ── A8：编辑态 Pin 单例 + 描边 ──────────────────────────────
test('A8 编辑卡片只保留被编辑那一件', async ({ page }) => {
  await page.locator('[data-pin]').first().click();
  const pinId = await page.locator('[data-pin]').first().getAttribute('data-pin');
  await openTask(page, 'itemEdit');

  await expect(page.locator('[data-pin][data-state="editing"]')).toHaveCount(1);
  await expect(page.locator('[data-pin]:visible')).toHaveCount(1);

  const editing = page.locator('[data-pin][data-state="editing"]');
  expect(await editing.getAttribute('data-pin')).toBe(pinId);
  const outline = await editing.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth));
  expect(outline).toBeGreaterThanOrEqual(2);
});

// ── A9：空间编辑例外（Pin 低亮不可点）────────────────────────
test('A9 空间编辑保留 Pin 但不可点', async ({ page }) => {
  await openTask(page, 'spaceEdit');
  const pin = page.locator('[data-pin]').first();
  await expect(pin).toBeVisible();
  expect(Number(await pin.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThanOrEqual(0.3);
  await expect(pin).toHaveCSS('pointer-events', 'none');
});
```

## 2. 覆盖策略（跑不完时）

| 视口 | 跑什么 |
| :-- | :-- |
| 411×914 @130% | **全量 30 + 6**（保底，必须绿） |
| 411×914 @100% | 全量 30 + 6（基准） |
| 360×640 @130% | 抽 1/3，但这 6 条必跑：`search→itemEdit`、`itemEdit→scan`、`scan→household`、`household→bulkImport`、`bulkImport→search`、`spaceEdit→itemEdit` |
| 411×914 @115% / 360×640 @100,115 | 各抽 1/6（冒烟） |

## 3. 容易假绿的五个坑

1. **先断新层出现再断旧层消失** → 动画重叠期会漏。顺序固定：旧层 `toHaveCount(0)` → 新层 `toBeVisible()`。
2. **用 `toHaveCount(1)` 但没限定 `:visible`** → 退出动画期的 DOM 残留会被算成第二层。必须 `:visible`。
3. **点击入口时用 `force: true` 绕过遮挡** → 正好掩盖了 A2 要验的降级失败。除 A4 的反向验证外一律不许 `force`。
4. **只等 `domcontentloaded` 就断言** → Pin 与面板首帧未完成布局。`beforeEach` 里等 `[data-scene-viewport]` 可见。
5. **CSS 断言用 `toBe(0)` 比 opacity** → 浏览器返回 `"0"` 字符串、或有过渡中间值。统一 `parseFloat` + `<=` 判定。

## 4. 交付说明

- 该骨架与规范 §7.4 同源；§7.4 是摘要，本文件是可直接粘贴的完整版。
- A 组 PR 落库时只需补：真实入口选择器、`?state=offline` 的实际注入方式、`[data-close-task]` 的存在性。
- 断言对应 §11 A 组验收点 A1–A9；A7（z 值收敛）建议做成 CI 静态检查（§8.6-15），不进 Playwright。
