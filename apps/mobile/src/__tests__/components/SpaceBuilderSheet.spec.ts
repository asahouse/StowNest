import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SpaceBuilderSheet from '@/components/SpaceBuilderSheet.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

function mountSheet() {
  const store = useSpaceStore();
  const wrapper = mount(SpaceBuilderSheet, { attachTo: document.body });
  return { store, wrapper };
}

describe('SpaceBuilderSheet（搭空间向导）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
  });

  it('收起态点「完成」：dirty 时先展开面板并弹未保存确认，取消保留草稿（must-fix 2）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(1);
    store.updateRoomDraft({ w: 5.5 }, { source: 'input' });
    expect(store.spaceBuilderDirty).toBe(true);
    store.setSpaceEditorMinimized(true);
    const { wrapper } = mountSheet();
    await flushPromises();

    expect(wrapper.find('[data-testid="space-edit-minimized-bar"]').exists()).toBe(true);
    await wrapper.get('[data-testid="space-edit-done"]').trigger('click');
    await flushPromises();

    expect(store.spaceBuilderConfirmOpen).toBe(true);
    expect(store.spaceEditMinimized).toBe(false);
    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(true);
    expect(store.overlayTask).toBe('spaceEdit');

    await wrapper.get('[data-testid="builder-unsaved-cancel"]').trigger('click');
    await flushPromises();
    expect(store.spaceBuilderConfirmOpen).toBe(false);
    expect(store.overlayTask).toBe('spaceEdit');
    expect(store.spaceBuilderRoomDraft.w).toBe(5.5);
    wrapper.unmount();
  });

  it('收起态点「完成」：无草稿时直接关闭任务层', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(1);
    store.setSpaceEditorMinimized(true);
    const { wrapper } = mountSheet();
    await flushPromises();

    await wrapper.get('[data-testid="space-edit-done"]').trigger('click');
    await flushPromises();
    expect(store.overlayTask).toBe('none');
    expect(store.spaceBuilderConfirmOpen).toBe(false);
    wrapper.unmount();
  });

  it('收起态「90°」按钮在离线/只读时原生 disabled + aria-disabled', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(2);
    store.setSpaceEditorMinimized(true);
    // 角色被降为只读（MEMBER/VIEWER 口径）：收起态旋转按钮必须原生 disabled
    store.activeHousehold.myRole = 'VIEWER';
    const { wrapper } = mountSheet();
    await flushPromises();

    const rotate = wrapper.get('[data-testid="space-edit-min-rotate"]');
    expect(rotate.attributes('disabled')).toBeDefined();
    expect(rotate.attributes('aria-disabled')).toBe('true');
    wrapper.unmount();
  });

  it('Step 2 家具尺寸输入：键入只本地校验不写库；非 0.05 整数倍 role=alert 且不可提交；change 后才落库（P1-5）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(2);
    store.setBuilderStep(2);
    const { wrapper } = mountSheet();
    await flushPromises();
    const fur = store.selectedFurniture!;
    expect(fur).toBeTruthy();
    const originalW = fur.size[0];
    const input = wrapper.get('[data-testid="builder-size-w-input"]');
    const el = input.element as HTMLInputElement;

    // 键入非法值（非 0.05 整数倍）：不写库 + role=alert + 下一步不可提交
    el.value = '1.24';
    await input.trigger('input');
    await flushPromises();
    expect(store.selectedFurniture!.size[0]).toBeCloseTo(originalW);
    expect(wrapper.find('[data-testid="builder-furniture-error"]').attributes('role')).toBe(
      'alert'
    );
    expect(wrapper.get('[data-testid="builder-step2-next"]').attributes('disabled')).toBeDefined();

    // 键入合法值但尚未 change：仍不写库（只触发 input，不触发 change）
    el.value = '1.50';
    await input.trigger('input');
    await flushPromises();
    expect(store.selectedFurniture!.size[0]).toBeCloseTo(originalW);

    // change 提交后才写库
    await input.trigger('change');
    await flushPromises();
    expect(store.selectedFurniture!.size[0]).toBeCloseTo(1.5);
    expect(wrapper.find('[data-testid="builder-furniture-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('高级编辑二级页：嵌入后仍只有 1 个 space-edit-sheet，且不新增 data-overlay-task 根', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(2);
    store.openBuilderAdvanced();
    const { wrapper } = mountSheet();
    await flushPromises();

    expect(wrapper.findAll('[data-overlay-task="spaceEdit"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-testid="space-edit-sheet"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="space-builder-advanced-panel"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('Step 3 收纳格名称未提交计入 dirty：返回先弹未保存确认，不静默丢输入（AC-ST-05）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(3);
    const { wrapper } = mountSheet();
    await flushPromises();

    const fur = store.selectedFurniture;
    expect(fur).toBeTruthy();
    const comp = fur!.compartments[0];
    expect(comp).toBeTruthy();
    const input = wrapper.get(`[data-testid="builder-compartment-name-${comp.id}"]`);
    const el = input.element as HTMLInputElement;
    el.value = '换季衣物';
    await input.trigger('input');
    await flushPromises();
    expect(store.spaceBuilderDirty).toBe(true);

    expect(store.requestBuilderExit()).toBe(true);
    expect(store.spaceBuilderConfirmOpen).toBe(true);
    await flushPromises();
    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(true);

    await wrapper.get('[data-testid="builder-unsaved-cancel"]').trigger('click');
    await flushPromises();
    expect(store.spaceBuilderConfirmOpen).toBe(false);
    expect(store.spaceBuilderStep).toBe(3);
    expect(store.spaceBuilderDirty).toBe(true);
    wrapper.unmount();
  });
});
