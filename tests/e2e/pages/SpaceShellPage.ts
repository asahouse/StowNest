import type { Locator, Page } from '@playwright/test';

export class SpaceShellPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  get splashOverlay(): Locator {
    return this.page
      .getByTestId('splash-overlay')
      .or(this.page.locator('div.fixed.inset-0.z-\\[60\\]'));
  }

  get splashEnterBtn(): Locator {
    return this.page
      .getByTestId('splash-enter-btn')
      .or(this.page.getByRole('button', { name: /进入我的屋企/ }));
  }

  get splashProgress(): Locator {
    // 注意：不能用 `.or('.splash-progress-fill')` 回退，命中轨道与子填充条两个不同元素会触发严格模式违例
    return this.page.getByTestId('splash-progress');
  }

  get replaySplashBtn(): Locator {
    return this.page
      .getByTestId('replay-splash-btn')
      .or(this.page.getByTitle('重播启动页'));
  }

  get householdSwitcher(): Locator {
    // 仅使用 data-testid：文案回退（/我的屋企|父母家/）会同时命中启动页「进入我的屋企」按钮，导致严格模式违例
    return this.page.getByTestId('household-switcher');
  }

  householdOption(householdId: number, fallbackName: string): Locator {
    return this.page
      .getByTestId(`household-option-${householdId}`)
      .or(this.page.locator('div.sheet-card button', { hasText: fallbackName }));
  }

  get alertToggleBtn(): Locator {
    return this.page
      .getByTestId('alert-toggle-btn')
      .or(this.page.getByTitle('空间提醒（过期预警与换季）'));
  }

  get alertPopover(): Locator {
    return this.page
      .getByTestId('alert-popover')
      .or(this.page.locator('div.sheet-card', { hasText: '空间状态提醒' }));
  }

  lensBtn(lens: 'normal' | 'expiry' | 'seasonal'): Locator {
    const labelMap = {
      normal: '常规视图',
      expiry: '过期预警',
      seasonal: '换季整理'
    } as const;
    return this.page
      .getByTestId(`lens-btn-${lens}`)
      .or(this.page.locator('div.sheet-card button', { hasText: labelMap[lens] }));
  }

  get searchToggleBtn(): Locator {
    return this.page
      .getByTestId('search-toggle-btn')
      .or(this.page.getByTitle('搜索全屋物品'));
  }

  get searchInput(): Locator {
    return this.page
      .getByTestId('search-input')
      .or(this.page.getByPlaceholder(/搜物品或房间/));
  }

  get searchCloseBtn(): Locator {
    return this.page
      .getByTestId('search-close-btn')
      .or(this.page.getByTitle('收起搜索栏'));
  }

  get scrubberTrack(): Locator {
    return this.page
      .getByTestId('room-scrubber-track')
      .or(this.page.getByTitle('上下拖动或点击切换房间区间'));
  }

  roomLabel(roomId: string, fallbackName: string): Locator {
    return this.page
      .getByTestId(`room-label-${roomId}`)
      .or(this.page.locator('button.vertical-text', { hasText: fallbackName }));
  }

  get canvas(): Locator {
    return this.page.getByTestId('space-canvas').or(this.page.locator('canvas'));
  }

  get xrayToggleBtn(): Locator {
    return this.page
      .getByTestId('xray-toggle-btn')
      .or(this.page.getByTitle('切换轻透视模式'));
  }

  get cameraResetBtn(): Locator {
    return this.page
      .getByTestId('camera-reset-btn')
      .or(this.page.getByTitle('重置建筑视角'));
  }

  pin(furnitureId: string, fallbackShortName: string): Locator {
    return this.page
      .getByTestId(`pin-${furnitureId}`)
      .or(this.page.locator('div.cursor-pointer', { hasText: fallbackShortName }));
  }

  async gotoHome(): Promise<void> {
    await this.page.goto('/');
  }

  async dismissSplashIfVisible(): Promise<void> {
    const enterBtn = this.splashEnterBtn;
    if (await enterBtn.isVisible().catch(() => false)) {
      // SplashScreen 内置 2300ms 自动消失定时器（SplashScreen.vue scheduleAutoDismiss），
      // 可见性检查与点击之间可能发生自动消失竞态；此处做有界点击容错，避免无意义的 45s 超时。
      await enterBtn.click({ timeout: 5000 }).catch(() => undefined);
    }
    await this.page
      .locator('[data-testid="splash-overlay"]')
      .waitFor({ state: 'hidden', timeout: 5000 })
      .catch(() => undefined);
    await this.page.waitForTimeout(350);
  }

  async switchRoom(roomId: string, fallbackName: string): Promise<void> {
    await this.roomLabel(roomId, fallbackName).click();
    await this.waitForViewportSettled(500);
  }

  async selectLens(lens: 'normal' | 'expiry' | 'seasonal'): Promise<void> {
    await this.alertToggleBtn.click();
    await this.lensBtn(lens).click();
    await this.waitForViewportSettled(500);
  }

  /**
   * 等待 SpaceViewportEngine Dirty-Flag 缓动动画完全收敛并进入静止休眠，避免截图出现帧间微差
   */
  async waitForViewportSettled(settleMs = 500): Promise<void> {
    await this.page.waitForTimeout(settleMs);
    await this.page.evaluate(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      });
    });
  }
}
