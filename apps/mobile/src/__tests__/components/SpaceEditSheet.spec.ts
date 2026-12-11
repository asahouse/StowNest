import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SpaceEditSheet from '@/components/SpaceEditSheet.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

function mountSheet() {
  const store = useSpaceStore();
  store.enterDemoMode();
  store.spaceEditOpen = true;
  const wrapper = mount(SpaceEditSheet);
  return { store, wrapper };
}

describe('SpaceEditSheet（PKG-03 空间编辑面板）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('房间 tab：新建房间 → 改名/尺寸 → 删除按钮二次确认', async () => {
    const { store, wrapper } = mountSheet();
    expect(wrapper.find('[data-testid="space-edit-sheet"]').exists()).toBe(true);

    await wrapper.get('[data-testid="room-create-name"]').setValue('书房');
    await wrapper.get('[data-testid="room-create-width"]').setValue('3.2');
    await wrapper.get('[data-testid="room-create-depth"]').setValue('2.8');
    await wrapper.get('[data-testid="room-create-submit"]').trigger('click');
    await flushPromises();

    const room = store.activeRoom;
    expect(room.name).toBe('书房');
    expect(room.areaSqm).toBeCloseTo(8.96);
    expect(wrapper.get(`[data-testid="room-row-${room.id}"]`).text()).toContain('书房');

    await wrapper.get(`[data-testid="room-edit-${room.id}"]`).trigger('click');
    await wrapper.get('[data-testid="room-edit-name"]').setValue('书房 B');
    await wrapper.get('[data-testid="room-edit-width"]').setValue('4');
    await wrapper.get('[data-testid="room-edit-depth"]').setValue('3');
    await wrapper.get('[data-testid="room-edit-save"]').trigger('click');
    await flushPromises();
    expect(store.activeRoom.name).toBe('书房 B');
    expect(store.activeRoom.areaSqm).toBe(12);

    await wrapper.get(`[data-testid="room-delete-${room.id}"]`).trigger('click');
    expect(store.sortedRooms.some((r) => r.id === room.id)).toBe(true);
    expect(wrapper.get(`[data-testid="room-delete-${room.id}"]`).text()).toContain('确认删除');
    await wrapper.get(`[data-testid="room-delete-${room.id}"]`).trigger('click');
    await flushPromises();
    expect(store.sortedRooms.some((r) => r.id === room.id)).toBe(false);
  });

  it('家具 tab：放置家具 → 改尺寸 → 90° 旋转 → 删除（级联抽屉）', async () => {
    const { store, wrapper } = mountSheet();
    store.spaceEditTab = 'furniture';
    await flushPromises();

    await wrapper.get('[data-testid="furniture-create-template"]').setValue('drawer_unit');
    await wrapper.get('[data-testid="furniture-create-submit"]').trigger('click');
    await flushPromises();

    const furniture = store.activeRoom.furnitures.find((f) => f.id === store.selectedFurnitureId)!;
    expect(furniture).toBeTruthy();
    expect(furniture.compartments).toHaveLength(1);

    await wrapper.get(`[data-testid="furniture-edit-${furniture.id}"]`).trigger('click');
    await wrapper.get('[data-testid="furniture-edit-name"]').setValue('书房抽屉柜');
    await wrapper.get('[data-testid="furniture-edit-size-w"]').setValue('1.6');
    await wrapper.get('[data-testid="furniture-edit-size-h"]').setValue('1.5');
    await wrapper.get('[data-testid="furniture-edit-size-d"]').setValue('0.8');
    await wrapper.get('[data-testid="furniture-edit-save"]').trigger('click');
    await flushPromises();
    expect(store.activeRoom.furnitures.find((f) => f.id === furniture.id)!.size).toEqual([1.6, 1.5, 0.8]);

    await wrapper.get(`[data-testid="furniture-rotate-${furniture.id}"]`).trigger('click');
    await flushPromises();
    expect(store.activeRoom.furnitures.find((f) => f.id === furniture.id)!.rotationY).toBe(90);

    await wrapper.get(`[data-testid="furniture-delete-${furniture.id}"]`).trigger('click');
    await wrapper.get(`[data-testid="furniture-delete-${furniture.id}"]`).trigger('click');
    await flushPromises();
    expect(store.activeRoom.furnitures.some((f) => f.id === furniture.id)).toBe(false);
  });

  it('抽屉 tab：新建 → 改名/尺寸 → 上移重排 → 删除', async () => {
    const { store, wrapper } = mountSheet();
    store.spaceEditTab = 'furniture';
    await flushPromises();
    await wrapper.get('[data-testid="furniture-create-submit"]').trigger('click');
    await flushPromises();
    const furniture = store.activeRoom.furnitures.find((f) => f.id === store.selectedFurnitureId)!;

    store.spaceEditTab = 'compartments';
    await flushPromises();
    await wrapper.get('[data-testid="compartment-create-name"]').setValue('工具抽');
    await wrapper.get('[data-testid="compartment-create-submit"]').trigger('click');
    await flushPromises();
    expect(furniture.compartments.map((c) => c.name)).toEqual(['默认储物格', '工具抽']);

    const tool = furniture.compartments[1];
    await wrapper.get(`[data-testid="compartment-edit-${tool.id}"]`).trigger('click');
    await wrapper.get('[data-testid="compartment-edit-name"]').setValue('精密工具抽');
    await wrapper.get('[data-testid="compartment-edit-size-w"]').setValue('0.8');
    await wrapper.get('[data-testid="compartment-edit-size-h"]').setValue('0.2');
    await wrapper.get('[data-testid="compartment-edit-size-d"]').setValue('0.5');
    await wrapper.get('[data-testid="compartment-edit-save"]').trigger('click');
    await flushPromises();
    expect(furniture.compartments[1].name).toBe('精密工具抽');
    expect(furniture.compartments[1].size).toEqual([0.8, 0.2, 0.5]);

    await wrapper.get(`[data-testid="compartment-up-${tool.id}"]`).trigger('click');
    await flushPromises();
    expect(furniture.compartments[0].id).toBe(tool.id);

    await wrapper.get(`[data-testid="compartment-delete-${tool.id}"]`).trigger('click');
    await wrapper.get(`[data-testid="compartment-delete-${tool.id}"]`).trigger('click');
    await flushPromises();
    expect(furniture.compartments.map((c) => c.id)).not.toContain(tool.id);
  });
});
