import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SpaceBuilderSheet from '@/components/SpaceBuilderSheet.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { setKeyboardInsetForTest, resetKeyboardInset } from '@/services/keyboardInset';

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

  it('键盘态：挂载 48dp KeyboardBar，聚焦房间名显示「保存房间名」，pointerdown 不提前清会话，保存后落草稿并收起（AC-ST-06）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(1);
    const { wrapper } = mountSheet();
    await flushPromises();

    setKeyboardInsetForTest(280);
    const input = wrapper.get('[data-testid="builder-room-name"]');
    (input.element as HTMLInputElement).focus();
    await input.trigger('focus');
    await flushPromises();

    expect(wrapper.find('[data-kb-bar]').exists()).toBe(true);
    expect(wrapper.get('[data-kb-bar-label]').text()).toBe('保存房间名');
    const cancel = wrapper.get('[data-kb-cancel]');
    const save = wrapper.get('[data-kb-save]');
    expect(cancel.text()).toContain('取消');
    expect(save.text()).toContain('保存');
    const cancelBox = cancel.element as HTMLElement;
    const saveBox = save.element as HTMLElement;
    expect(cancelBox.className).toContain('min-h-[44px]');
    expect(saveBox.className).toContain('min-h-[44px]');

    const el = input.element as HTMLInputElement;
    el.value = '主卧改';
    await input.trigger('input');
    await flushPromises();
    // 点击保存条按钮的 pointerdown 不得把编辑会话清掉（否则 click 前 bar 消失）
    await save.trigger('pointerdown');
    await flushPromises();
    expect(wrapper.find('[data-kb-bar]').exists()).toBe(true);

    await save.trigger('click');
    await flushPromises();
    expect(store.spaceBuilderRoomDraft.name).toBe('主卧改');
    expect(wrapper.find('[data-kb-bar]').exists()).toBe(false);
    resetKeyboardInset();
    wrapper.unmount();
  });

  it('键盘态：房间尺寸/收纳格名/家具尺寸输入都有具体字段文案，取消恢复原值并收起（AC-ST-06）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(3);
    const { wrapper } = mountSheet();
    await flushPromises();
    setKeyboardInsetForTest(280);

    const fur = store.selectedFurniture!;
    const comp = fur.compartments[0];
    const compInput = wrapper.get(`[data-testid="builder-compartment-name-${comp.id}"]`);
    (compInput.element as HTMLInputElement).focus();
    await compInput.trigger('focus');
    await flushPromises();
    expect(wrapper.get('[data-kb-bar-label]').text()).toBe('保存收纳格名称');
    const cel = compInput.element as HTMLInputElement;
    cel.value = '临时改名';
    await compInput.trigger('input');
    await flushPromises();
    expect(store.spaceBuilderDirty).toBe(true);

    const cancel = wrapper.get('[data-kb-cancel]');
    await cancel.trigger('pointerdown');
    await cancel.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-kb-bar]').exists()).toBe(false);
    expect(wrapper.find(`[data-testid="builder-compartment-name-${comp.id}"]`).element as HTMLInputElement).toBeTruthy();
    expect(cel.value).toBe(comp.name);

    store.setBuilderStep(1);
    await flushPromises();
    const wInput = wrapper.get('[data-testid="builder-room-w-input"]');
    (wInput.element as HTMLInputElement).focus();
    await wInput.trigger('focus');
    await flushPromises();
    expect(wrapper.get('[data-kb-bar-label]').text()).toBe('保存房间尺寸');
    resetKeyboardInset();
    wrapper.unmount();
  });
});
