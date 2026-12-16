import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(() => 'tok'),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  getSnapshot: vi.fn(),
  createItem: vi.fn(),
  takeItem: vi.fn(),
  returnItem: vi.fn(),
  createInvite: vi.fn(),
  fetchAiQuota: vi.fn(),
  subscribeHouseholdEvents: vi.fn(() => () => undefined),
  retryHouseholdEventsNow: vi.fn()
}));

const mockNativeBridge = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  triggerDetentHaptic: vi.fn(async () => undefined),
  captureCompartmentPhoto: vi.fn(async () => null),
  scheduleExpiryReminder: vi.fn(async () => undefined)
}));

vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return { ApiError: actual.ApiError, apiClient: mockApiClient };
});

vi.mock('@/services/nativeBridge', () => ({ nativeBridge: mockNativeBridge }));

vi.mock('@/engine/SpaceViewportEngine', () => {
  class FakeEngine {
    syncState(): void {}
    resetCamera(): void {}
    handleResize(): void {}
    invalidate(): void {}
    isIdle(): boolean {
      return true;
    }
    getMotionSnapshot() {
      return { idle: true, lastFrameAt: 0, rafScheduled: false, residuals: {} };
    }
    dispose(): void {}
    projectWorldPoint() {
      return { x: 10, y: 10 };
    }
    clientToFloor() {
      return { x: 0, z: 0 };
    }
    setCameraLocked(): void {}
    forceRebuild(): void {}
    clearRoom(): void {}
  }
  return { SpaceViewportEngine: FakeEngine };
});

vi.mock('@/services/telemetry', () => ({
  reportFrontendError: vi.fn(),
  reportRenderMetrics: vi.fn()
}));

import BottomSheetPanel from '@/components/BottomSheetPanel.vue';
import SpaceCanvas from '@/components/SpaceCanvas.vue';
import TopOverlayBar from '@/components/TopOverlayBar.vue';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import { useSpaceStore } from '@/stores/useSpaceStore';

describe('Offline & reconnecting write entry points (TopOverlayBar / SpaceCanvas / BottomSheetPanel)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
    window.localStorage.clear();
  });

  function seedOnlineOwner() {
    const store = useSpaceStore();
    store.authState = 'authenticated';
    store.backendMode = 'online';
    store.households = [structuredClone(MOCK_HOUSEHOLDS[0])];
    store.activeHouseholdId = 1001;
    store.activeHousehold.myRole = 'OWNER';
    store.activeRoomId = store.activeHousehold.rooms[0].id;
    return store;
  }

  it.each(['offline', 'reconnecting'] as const)(
    'natively disables all write entry buttons in %s mode and re-enables on online',
    async (mode) => {
      const store = seedOnlineOwner();
      store.focusFurniture('bed_medicine_drawer', 'comp_med_top');

      const sheet = mount(BottomSheetPanel);
      const topBar = mount(TopOverlayBar);

      store.backendMode = mode;
      await flushPromises();

      // Bottom tab "+" button
      const tabAdd = sheet.get('[data-testid="tab-add-btn"]');
      expect(tabAdd.attributes('disabled')).toBeDefined();
      expect(tabAdd.attributes('aria-disabled')).toBe('true');

      // Space tab take/return button
      const takeBtn = sheet.get('[data-testid="item-take-btn-i1"]');
      expect(takeBtn.attributes('disabled')).toBeDefined();
      expect(takeBtn.attributes('aria-disabled')).toBe('true');

      // Empty compartment CTA
      store.selectCompartment('comp_entry_mid');
      store.activeHousehold.items = store.activeHousehold.items.filter(
        (it) => it.compartmentId !== 'comp_entry_mid'
      );
      await flushPromises();
      const emptyDrawerAdd = sheet.find('[data-testid="empty-drawer-add-btn"]');
      if (emptyDrawerAdd.exists()) {
        expect(emptyDrawerAdd.attributes('disabled')).toBeDefined();
        expect(emptyDrawerAdd.attributes('aria-disabled')).toBe('true');
      }

      // Inventory tab: batch ingest + item edit buttons
      store.activeTab = 'inventory';
      await flushPromises();
      const batchEntry = sheet.get('[data-testid="batch-ingest-entry"]');
      expect(batchEntry.attributes('disabled')).toBeDefined();
      expect(batchEntry.attributes('aria-disabled')).toBe('true');
      const itemEdit = sheet.get('[data-testid="item-edit-btn-i1"]');
      expect(itemEdit.attributes('disabled')).toBeDefined();
      expect(itemEdit.attributes('aria-disabled')).toBe('true');

      // Family tab: quick invite button
      store.activeTab = 'family';
      await flushPromises();
      const inviteBtn = sheet.get('[data-testid="invite-btn"]');
      expect(inviteBtn.attributes('disabled')).toBeDefined();
      expect(inviteBtn.attributes('aria-disabled')).toBe('true');

      // TopOverlayBar: alert popover -> space-edit-entry
      store.openPopover('alert');
      await flushPromises();
      const spaceEditEntry = topBar.get('[data-testid="space-edit-entry"]');
      expect(spaceEditEntry.attributes('disabled')).toBeDefined();
      expect(spaceEditEntry.attributes('aria-disabled')).toBe('true');

      // 恢复在线 → 全部重新启用
      store.backendMode = 'online';
      await flushPromises();
      expect(sheet.get('[data-testid="tab-add-btn"]').attributes('disabled')).toBeUndefined();
      expect(sheet.get('[data-testid="invite-btn"]').attributes('disabled')).toBeUndefined();
      expect(topBar.get('[data-testid="space-edit-entry"]').attributes('disabled')).toBeUndefined();

      sheet.unmount();
      topBar.unmount();
    }
  );

  it('SpaceCanvas disables empty-state / coach / demo CTAs in offline & reconnecting, and keeps mock enabled', async () => {
    const store = seedOnlineOwner();
    store.activeHousehold.rooms = [];
    const canvas = mount(SpaceCanvas);

    store.backendMode = 'offline';
    await flushPromises();
    expect(canvas.get('[data-testid="space-builder-coach-start"]').attributes('disabled')).toBeDefined();
    expect(canvas.get('[data-testid="space-builder-start"]').attributes('disabled')).toBeDefined();
    expect(canvas.get('[data-testid="builder-load-demo"]').attributes('disabled')).toBeDefined();

    store.backendMode = 'reconnecting';
    await flushPromises();
    expect(canvas.get('[data-testid="space-builder-coach-start"]').attributes('disabled')).toBeDefined();
    expect(canvas.get('[data-testid="space-builder-start"]').attributes('disabled')).toBeDefined();
    expect(canvas.get('[data-testid="builder-load-demo"]').attributes('disabled')).toBeDefined();

    // 显式 mock 演示模式保留本地可用
    store.enterDemoMode();
    store.activeHousehold.rooms = [];
    await flushPromises();
    expect(canvas.get('[data-testid="space-builder-start"]').attributes('disabled')).toBeUndefined();

    // 演示模式下 BottomSheetPanel 写入口也保持可用（不回归 03-offline-fallback）
    const sheet = mount(BottomSheetPanel);
    await flushPromises();
    expect(sheet.get('[data-testid="tab-add-btn"]').attributes('disabled')).toBeUndefined();

    canvas.unmount();
    sheet.unmount();
  });
});
