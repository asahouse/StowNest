import type { Locator, Page } from '@playwright/test';

export class BottomSheetPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  get sheet(): Locator {
    return this.page.getByTestId('bottom-sheet').or(this.page.locator('aside'));
  }

  get dragHandle(): Locator {
    return this.page
      .getByTestId('sheet-drag-handle')
      .or(this.page.locator('aside > div.md\\:hidden'));
  }

  tab(tab: 'space' | 'search' | 'inventory' | 'family'): Locator {
    const labelMap = {
      space: '3D 空间',
      search: '搜物',
      inventory: '清单',
      family: '家与我'
    } as const;
    return this.page
      .getByTestId(`tab-${tab}`)
      .or(this.page.locator('aside nav button', { hasText: labelMap[tab] }));
  }

  accountSwitch(username: 'demo' | 'mom' | 'dad'): Locator {
    return this.page
      .getByTestId(`account-switch-${username}`)
      .or(this.page.locator('aside button', { hasText: `(${username})` }));
  }

  furnitureCard(fallbackName: string): Locator {
    return this.page.locator('aside button', { hasText: fallbackName }).first();
  }

  itemTakeBtn(itemId: string, fallbackItemName: string): Locator {
    return this.page
      .getByTestId(`item-take-btn-${itemId}`)
      .or(
        this.page
          .locator('div.group', { hasText: fallbackItemName })
          .locator('button', { hasText: /拿走|放回/ })
      );
  }

  get openPhotoScanBtn(): Locator {
    // Lane D+ UI 已将入口收敛为底部导航居中赤陶「+」(tab-add-btn) 或空抽屉引导按钮；
    // 旧的 `open-photo-scan-btn` / 「AI 拍照入库」文案按钮已下线，保留为兼容回退。
    return this.page
      .getByTestId('tab-add-btn')
      .or(this.page.locator('aside button', { hasText: '拍照或手动入库' }))
      .or(this.page.getByTestId('open-photo-scan-btn'))
      .or(this.page.locator('aside button', { hasText: 'AI 拍照入库' }));
  }

  get photoScanModal(): Locator {
    return this.page
      .getByTestId('photo-scan-modal')
      .or(this.page.locator('div.fixed.inset-0.z-50'));
  }

  get aiCaptureBtn(): Locator {
    return this.page
      .getByTestId('ai-capture-btn')
      .or(this.page.locator('div.fixed.inset-0.z-50 button', { hasText: /触发 AI 识物|打开相机/ }));
  }

  get itemNameInput(): Locator {
    return this.page
      .getByTestId('item-name-input')
      .or(this.page.getByPlaceholder(/例如：护手霜/));
  }

  get expireDaysInput(): Locator {
    return this.page
      .getByTestId('item-expire-days-input')
      .or(this.page.getByPlaceholder('如 15'));
  }

  get submitItemBtn(): Locator {
    return this.page
      .getByTestId('submit-item-btn')
      .or(this.page.locator('button[type="submit"]', { hasText: /确认入库/ }));
  }

  async openPhotoScanModal(): Promise<void> {
    await this.tab('space').click();
    await this.openPhotoScanBtn.click();
    await this.photoScanModal.waitFor({ state: 'visible' });
  }
}
