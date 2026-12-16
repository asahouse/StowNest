import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const engineMock = vi.hoisted(() => ({
  callbacks: null as null | Record<string, (...args: unknown[]) => void>,
  instances: 0
}));

vi.mock('@/engine/SpaceViewportEngine', () => {
  class FakeEngine {
    constructor(
      _canvas: unknown,
      _container: unknown,
      callbacks: Record<string, (...args: unknown[]) => void>
    ) {
      engineMock.callbacks = callbacks;
      engineMock.instances += 1;
    }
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

import SpaceCanvas from '@/components/SpaceCanvas.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

describe('SpaceCanvas · 搭空间拖拽 ghost（must-fix 1）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    engineMock.callbacks = null;
    engineMock.instances = 0;
    document.body.innerHTML = '';
  });

  it('家具拖拽被中断（pointercancel / 第二指）时 ghost 提示条消失', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(2);
    const wrapper = mount(SpaceCanvas, { attachTo: document.body });
    await flushPromises();
    expect(engineMock.callbacks).toBeTruthy();
    expect(typeof engineMock.callbacks?.onFurnitureDragCancel).toBe('function');

    // 拖拽中：合法/非法 ghost 提示条出现
    engineMock.callbacks!.onFurnitureDragMove!('bed_medicine_drawer', [-0.3, 0.65, -1.75]);
    await flushPromises();
    expect(wrapper.find('[data-testid="builder-ghost-preview"]').exists()).toBe(true);

    // 中断：提示条必须清掉（不留残影）
    engineMock.callbacks!.onFurnitureDragCancel!('bed_medicine_drawer');
    await flushPromises();
    expect(wrapper.find('[data-testid="builder-ghost-preview"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
