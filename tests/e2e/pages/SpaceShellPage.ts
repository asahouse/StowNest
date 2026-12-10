import { expect, type Locator, type Page } from '@playwright/test';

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

  get authPanel(): Locator {
    return this.page.getByTestId('auth-panel');
  }

  get authError(): Locator {
    return this.page.getByTestId('auth-error');
  }

  get authInfo(): Locator {
    return this.page.getByTestId('auth-info');
  }

  get authAccountInput(): Locator {
    return this.page.getByTestId('auth-account-input');
  }

  get authPasswordInput(): Locator {
    return this.page.getByTestId('auth-password-input');
  }

  get authSubmitBtn(): Locator {
    return this.page.getByTestId('auth-submit-btn');
  }

  get bootErrorPanel(): Locator {
    return this.page.getByTestId('boot-error-panel');
  }

  get enterDemoModeBtn(): Locator {
    return this.page.getByTestId('enter-demo-mode-btn');
  }

  get logoutBtn(): Locator {
    return this.page.getByTestId('logout-btn');
  }

  async gotoHome(): Promise<void> {
    await this.page.goto('/');
  }

  /** 仅关闭启动页，不做任何认证动作（PKG-01 登录态剧本需要断言 AuthPanel） */
  async dismissSplash(): Promise<void> {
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

  /**
   * PKG-01：去掉 demo 硬编码自动登录后，既有剧本需显式完成认证。
   * - 未登录（AuthPanel 可见）→ 用演示账号登录；
   * - 后端不可达（显式错误态）→ 点击开发态「进入演示模式」按钮回落本地 Mock。
   */
  async ensureSession(): Promise<void> {
    if (await this.authPanel.isVisible().catch(() => false)) {
      await this.login();
      return;
    }
    if (await this.enterDemoModeBtn.isVisible().catch(() => false)) {
      await this.enterDemoModeBtn.click();
      await expect(this.authPanel).toBeHidden();
    }
  }

  /** 关闭启动页 + 完成认证（既有剧本的统一入口） */
  async dismissSplashIfVisible(): Promise<void> {
    await this.dismissSplash();
    await this.ensureSession();
  }

  async submitLogin(account = 'demo', password = 'stownest123'): Promise<void> {
    await this.authAccountInput.fill(account);
    await this.authPasswordInput.fill(password);
    await this.authSubmitBtn.click();
  }

  async login(account = 'demo', password = 'stownest123'): Promise<void> {
    await this.submitLogin(account, password);
    await expect(this.authPanel).toBeHidden({ timeout: 15_000 });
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
