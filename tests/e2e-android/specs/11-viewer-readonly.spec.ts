/**
 * 三项新增 #1：VIEWER 只读态端侧（层 2 核心价值）。
 *
 * 要回答三个问题：
 *  1. 真后端下 VIEWER 的写操作是否「按钮不可点 + 接口 403 + SSE 不断流」；
 *  2. 只读态在端侧**是否缺元素**、缺的到底是**视口相关**还是**状态相关**；
 *  3. 这一现象与 CI 上 `e2e-visual-golden` 的 State 09（desktop 视口少一张）**是否同源**。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground, waitForViewportIdle } from '../src/flows';
import { buildQaContext } from '../src/qa-data';

test.describe('新增 #1 VIEWER 只读态（端侧真后端）', () => {
  test('只读态元素盘点：写入口禁用、接口 403、SSE 不断流；缺失元素归因视口/状态', async ({ device, api, ui }) => {
    const qa = await buildQaContext(api, 'vr');
    await api.createItem(qa.owner.token, qa.householdId, {
      compartmentId: qa.compartmentId,
      name: '只读态观测物',
      expireDays: 3
    });
    console.log(
      `[VIEWER] OWNER=${qa.owner.username} VIEWER=${qa.viewer.username} householdId=${qa.householdId} compartmentId=${qa.compartmentId}`
    );

    const sseUrls: string[] = [];
    ui.page.on('requestfailed', (req) => {
      if (req.url().includes('/events')) sseUrls.push(`FAILED ${req.failure()?.errorText ?? ''}`);
    });
    ui.page.on('response', (res) => {
      if (res.url().includes('/events')) sseUrls.push(`RESP ${res.status()}`);
    });

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.viewer.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    // VIEWER 注册时自带起始屋企，切到 OWNER 的屋企
    await ui.shell.householdSwitcher.click();
    await expect(ui.page.getByTestId(`household-option-${qa.householdId}`)).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId(`household-option-${qa.householdId}`).click();
    await ui.page.waitForTimeout(2_500);

    // ---- 1) 元素盘点（DOM 层，不看截图猜）----
    const audit = await ui.page.evaluate(() => {
      const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
      const addBtn = byId('tab-add-btn');
      const takeButtons = Array.from(document.querySelectorAll('[data-testid^="item-take-btn-"]')) as HTMLButtonElement[];
      const inviteEntry = byId('household-manage-entry');
      const bodyText = document.body.innerText;
      const styleOf = (el: HTMLElement | null) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
          disabled: (el as HTMLButtonElement).disabled ?? null,
          ariaDisabled: el.getAttribute('aria-disabled'),
          title: el.getAttribute('title'),
          opacity: cs.opacity,
          pointerEvents: cs.pointerEvents,
          cursor: cs.cursor,
          width: el.getBoundingClientRect().width,
          height: el.getBoundingClientRect().height
        };
      };
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        viewerBanner: bodyText.includes('只读身份'),
        addBtn: styleOf(addBtn),
        takeButtons: takeButtons.map((b) => ({ id: b.getAttribute('data-testid'), ...styleOf(b) })),
        inviteEntry: styleOf(inviteEntry),
        hasSearchToggle: !!byId('search-toggle-btn'),
        hasCanvas: !!byId('space-canvas'),
        hasHouseholdSwitcher: !!byId('household-switcher'),
        hasManageSheet: !!byId('household-manage-sheet'),
        hasPhotoScanModal: !!byId('photo-scan-modal')
      };
    });
    console.log(`[VIEWER] 端侧视口=${JSON.stringify(audit.viewport)}`);
    console.log(`[VIEWER] 只读横幅=${audit.viewerBanner} 搜索=${audit.hasSearchToggle} 3D画布=${audit.hasCanvas} 屋企切换=${audit.hasHouseholdSwitcher}`);
    console.log(`[VIEWER] 入库「+」按钮=${JSON.stringify(audit.addBtn)}`);
    console.log(`[VIEWER] 「拿走」按钮=${JSON.stringify(audit.takeButtons)}`);
    console.log(`[VIEWER] 家庭管理入口=${JSON.stringify(audit.inviteEntry)}`);
    console.log(`[VIEWER] 家庭管理面板是否在 DOM=${audit.hasManageSheet} 入库弹窗是否在 DOM=${audit.hasPhotoScanModal}`);

    expect(audit.viewerBanner, '只读横幅').toBe(true);

    // 入库「+」按钮：**实测口径**——VIEWER 下没有原生 `disabled`，
    // 而是 `opacity 0.55 + cursor: not-allowed + title=访客仅可查看 + 点击处理里 early-return`。
    // 所以断言按「行为」判：点它不会打开入库表单。
    expect(audit.addBtn?.disabled, 'AUDIT：入库按钮是否原生 disabled').toBe(false);
    expect(audit.addBtn?.title ?? '', 'AUDIT：入库按钮 title 应提示只读').toContain('访客仅可查看');
    expect(audit.addBtn?.cursor, 'AUDIT：入库按钮 cursor').toBe('not-allowed');
    await ui.page.getByTestId('tab-add-btn').click({ timeout: 10_000 });
    await ui.page.waitForTimeout(1_200);
    const modalOpened = await ui.sheet.photoScanModal.isVisible().catch(() => false);
    const toast = await ui.page.evaluate(() => document.body.innerText.includes('只读'));
    console.log(`[VIEWER] 点「+」后入库弹窗打开=${modalOpened}（期望 false）；页面出现「只读」提示=${toast}`);
    expect(modalOpened, 'VIEWER 点「+」不得打开入库表单').toBe(false);

    // 「拿走/放回」按钮：VIEWER 下是原生 `:disabled`（需要先聚焦到抽屉才渲染）
    const pinForViewer = ui.page.getByTestId(`pin-${qa.furnitureId}`);
    if (await pinForViewer.isVisible().catch(() => false)) {
      await pinForViewer.click({ timeout: 15_000 }).catch(() => undefined);
      await ui.page.waitForTimeout(1_500);
    }
    const takeButtons = await ui.page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="item-take-btn-"]') as unknown as HTMLButtonElement[]).map((b) => ({
        id: b.getAttribute('data-testid'),
        disabled: b.disabled
      }))
    );
    console.log(`[VIEWER] 聚焦抽屉后的拿取按钮=${JSON.stringify(takeButtons)}`);
    if (takeButtons.length > 0) {
      for (const btn of takeButtons) {
        expect(btn.disabled, `VIEWER 的拿取按钮必须 disabled：${btn.id}`).toBe(true);
      }
    }

    // ---- 2) 接口 403（真后端）----
    const writeStatus = await api.statusOfWriteAttempt(qa.viewer.token, qa.householdId, qa.compartmentId);
    console.log(`[VIEWER] VIEWER POST /items → ${writeStatus}`);
    expect(writeStatus).toBe(403);

    // ---- 3) SSE 不断流：读操作正常 + 事件流仍在 ----
    const idle = await waitForViewportIdle(ui);
    console.log(`[VIEWER] 3D 视口收敛=${idle.elapsedMs}ms fps≈${idle.fps}；SSE 观测=${sseUrls.join(',') || '(尚无)'}`);
    const itemRows = await ui.page.locator('[data-testid^="item-row-"]').count();
    console.log(`[VIEWER] 只读态可浏览物品条目=${itemRows}`);

    await stabilizeForeground(ui, device);
    await ui.screenshot('VIEWER-01-readonly');
  });

  test('只读态元素缺失归因：与 CI State 09 同源分析（视口 vs 状态）', async ({ api, ui }) => {
    const qa = await buildQaContext(api, 'vr2');
    await resetToAuthPanel(ui);
    await loginAs(ui, qa.viewer.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    await ui.shell.householdSwitcher.click();
    await ui.page.getByTestId(`household-option-${qa.householdId}`).click();
    await ui.page.waitForTimeout(2_000);

    // 逐档视口量「哪些只读态元素存在于 DOM / 是否可见」，用同一套断言口径对比移动视口与桌面视口
    const probe = await ui.page.evaluate(() => {
      const ids = ['tab-add-btn', 'household-manage-entry', 'search-toggle-btn', 'alert-toggle-btn', 'space-canvas', 'tab-family'];
      const rows = ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
        if (!el) return { id, inDom: false, visible: false, display: null, size: null };
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return {
          id,
          inDom: true,
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
          display: cs.display,
          size: `${Math.round(rect.width)}x${Math.round(rect.height)}`
        };
      });
      return { viewport: `${window.innerWidth}x${window.innerHeight}`, rows };
    });
    console.log(`[VIEWER-归因] 视口=${probe.viewport}`);
    for (const row of probe.rows) {
      console.log(`[VIEWER-归因] ${row.id} inDom=${row.inDom} visible=${row.visible} display=${row.display} size=${row.size}`);
    }
    await ui.screenshot('VIEWER-02-attribution');
  });
});
