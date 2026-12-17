<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  Box,
  Check,
  Layers,
  Move3d,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  X
} from 'lucide-vue-next';
import { FURNITURE_TEMPLATE_OPTIONS } from '@/engine/spaceLayout';
import { useSpaceStore } from '@/stores/useSpaceStore';
import type { Furniture, FurnitureTemplateType, Vec3 } from '@/types/spatial';

/**
 * PKG-03 空间编辑面板。
 *
 * 设计约束：
 * - 入口收在「空间状态提醒」浮层里，不改变默认首屏的可见控件（golden 基线零变动）；
 * - 沿用既有日式原木风 token（暖白 / 浅木 / 赤陶橙），不重做视觉；
 * - 3D 拖拽由 SpaceViewportEngine 在 `editMode` 下处理，落点吸附后调用
 *   `store.commitFurnitureDrag` 才落库；本面板只做结构化 CRUD。
 */
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

const store = useSpaceStore();
const writesBlocked = computed(() => store.spaceBuilderWritesBlocked || store.spaceEditBusy);

const pendingDelete = ref<string>('');
let pendingDeleteTimer: number | null = null;

const roomForm = reactive({ name: '', widthM: 5, depthM: 4.5 });
const furnitureTemplate = ref<FurnitureTemplateType>('drawer_unit');
const editingRoomId = ref<string | null>(null);
const roomEditForm = reactive({ name: '', widthM: 5, depthM: 4.5 });
const editingFurnitureId = ref<string | null>(null);
const furnitureEditForm = reactive({ name: '', shortName: '', w: 1, h: 1, d: 1 });
const compartmentName = ref('');
const editingCompartmentId = ref<string | null>(null);
const compartmentEditForm = reactive({ name: '', w: 1, h: 1, d: 1 });

const activeFurniture = computed<Furniture | null>(() => {
  const room = store.activeRoom;
  if (!room) return null;
  return room.furnitures.find((f) => f.id === store.selectedFurnitureId) ?? room.furnitures[0] ?? null;
});

const orderedCompartments = computed(() => activeFurniture.value?.compartments ?? []);

watch(
  () => store.selectedFurnitureId,
  () => {
    editingFurnitureId.value = null;
    editingCompartmentId.value = null;
    compartmentName.value = '';
  }
);

watch(
  () => store.activeRoomId,
  () => {
    editingRoomId.value = null;
    editingFurnitureId.value = null;
    editingCompartmentId.value = null;
  }
);

function confirmDelete(key: string, action: () => Promise<unknown>): void {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  if (pendingDelete.value !== key) {
    pendingDelete.value = key;
    if (pendingDeleteTimer !== null) window.clearTimeout(pendingDeleteTimer);
    pendingDeleteTimer = window.setTimeout(() => {
      if (pendingDelete.value === key) pendingDelete.value = '';
      pendingDeleteTimer = null;
    }, 3000);
    return;
  }
  pendingDelete.value = '';
  if (pendingDeleteTimer !== null) window.clearTimeout(pendingDeleteTimer);
  pendingDeleteTimer = null;
  void action();
}

function startEditRoom(roomId: string): void {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  const room = store.sortedRooms.find((r) => r.id === roomId);
  if (!room) return;
  editingRoomId.value = roomId;
  roomEditForm.name = room.name;
  roomEditForm.widthM = room.size.w;
  roomEditForm.depthM = room.size.d;
}

async function saveRoomEdit(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  if (!editingRoomId.value) return;
  const ok = await store.updateRoom(editingRoomId.value, {
    name: roomEditForm.name,
    widthM: roomEditForm.widthM,
    depthM: roomEditForm.depthM
  });
  if (ok) editingRoomId.value = null;
}

async function submitNewRoom(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  const ok = await store.createRoom({
    name: roomForm.name,
    widthM: roomForm.widthM,
    depthM: roomForm.depthM
  });
  if (ok) {
    roomForm.name = '';
    roomForm.widthM = 5;
    roomForm.depthM = 4.5;
  }
}

function selectRoom(roomId: string): void {
  store.switchRoom(roomId);
  const room = store.sortedRooms.find((r) => r.id === roomId);
  store.selectedFurnitureId = room?.furnitures[0]?.id ?? null;
  store.selectedCompartmentId = room?.furnitures[0]?.compartments[0]?.id ?? null;
  store.spaceEditTab = 'furniture';
}

function selectFurniture(furniture: Furniture): void {
  store.selectFurnitureForEdit(furniture.id);
}

function startEditFurniture(furniture: Furniture): void {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  editingFurnitureId.value = furniture.id;
  furnitureEditForm.name = furniture.name;
  furnitureEditForm.shortName = furniture.shortName;
  furnitureEditForm.w = furniture.size[0];
  furnitureEditForm.h = furniture.size[1];
  furnitureEditForm.d = furniture.size[2];
}

async function saveFurnitureEdit(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  if (!editingFurnitureId.value) return;
  const size: Vec3 = [furnitureEditForm.w, furnitureEditForm.h, furnitureEditForm.d];
  const ok = await store.updateFurniture(editingFurnitureId.value, {
    name: furnitureEditForm.name,
    shortName: furnitureEditForm.shortName,
    size
  });
  if (ok) editingFurnitureId.value = null;
}

async function submitNewFurniture(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  await store.createFurniture(store.activeRoom.id, furnitureTemplate.value);
}

async function submitNewCompartment(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  if (!activeFurniture.value) return;
  const created = await store.createCompartment(activeFurniture.value.id, compartmentName.value);
  if (created) compartmentName.value = '';
}

function startEditCompartment(compartmentId: string): void {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  const comp = orderedCompartments.value.find((c) => c.id === compartmentId);
  if (!comp) return;
  editingCompartmentId.value = compartmentId;
  compartmentEditForm.name = comp.name;
  compartmentEditForm.w = comp.size[0];
  compartmentEditForm.h = comp.size[1];
  compartmentEditForm.d = comp.size[2];
}

async function saveCompartmentEdit(): Promise<void> {
  if (writesBlocked.value) {
    store.rejectWhileDisconnected();
    return;
  }
  if (!editingCompartmentId.value) return;
  const ok = await store.updateCompartment(editingCompartmentId.value, {
    name: compartmentEditForm.name,
    size: [compartmentEditForm.w, compartmentEditForm.h, compartmentEditForm.d]
  });
  if (ok) editingCompartmentId.value = null;
}

function formatM(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
</script>

<template>
  <div
    v-if="props.embedded ? true : store.spaceEditOpen && !store.spaceEditMinimized"
    :data-testid="props.embedded ? undefined : 'space-edit-overlay'"
    :class="
      props.embedded
        ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
        : 'fixed inset-0 z-[var(--z-task)] flex items-end md:items-center justify-center bg-[#2B2825]/30 backdrop-blur-[2px] px-0 md:px-6'
    "
    @click.self="props.embedded ? undefined : store.closeSpaceEditor()"
  >
    <section
      :data-testid="props.embedded ? 'space-builder-advanced-panel' : 'space-edit-sheet'"
      :class="
        props.embedded
          ? 'w-full flex-1 min-h-0 bg-white flex flex-col overflow-hidden'
          : 'w-full md:max-w-lg max-h-[78vh] md:max-h-[84vh] bg-white rounded-t-3xl md:rounded-3xl border border-[#EAE5DC] shadow-2xl flex flex-col overflow-hidden'
      "
    >
      <header v-if="!props.embedded" class="shrink-0 px-5 pt-4 pb-3 border-b border-[#EAE5DC] flex items-start justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <span class="w-7 h-7 rounded-xl bg-[#FBF0EB] text-[#AE4722] flex items-center justify-center">
              <Move3d class="w-4 h-4" />
            </span>
            <h2 class="text-h2 font-semibold text-[#2B2825]">空间编辑</h2>
            <span
              v-if="store.spaceEditBusy"
              data-testid="space-edit-busy"
              class="text-micro px-2 py-0.5 rounded-full bg-[#FDF5E6] text-[#8E5D09]"
            >保存中…</span>
          </div>
          <p class="text-caption text-[#756F67] mt-1.5 leading-relaxed">
            3D 视口内直接拖动家具，落点自动吸附 0.05m 网格与墙面；旋转按 90° 步进并持久化。
          </p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="space-edit-minimize"
            class="h-11 px-2.5 rounded-xl bg-[#FBF0EB] border border-[#D46B43]/40 text-[#AE4722] text-micro font-medium flex items-center gap-1"
            title="收起面板，在 3D 视口继续拖动家具"
            @click="store.setSpaceEditorMinimized(true)"
          >
            <Move3d class="w-3.5 h-3.5" />收起拖拽
          </button>
          <button
            type="button"
            data-testid="space-edit-close"
            data-close-task="spaceEdit"
            class="w-11 h-11 rounded-xl bg-[#F3F1EC] hover:bg-[#EAE5DC] text-[#5E5850] flex items-center justify-center transition shrink-0"
            title="关闭空间编辑"
            @click="store.closeSpaceEditor()"
          >
            <X class="w-4 h-4" />
          </button>
        </div>
      </header>

      <div
        v-if="store.isNetworkReadOnly"
        role="status"
        data-testid="space-edit-offline-hint"
        class="mx-4 mt-2 rounded-xl bg-[#EFECE6] border border-[#E6E1D8] px-3 py-2 text-caption text-[#5E5850]"
      >
        {{ store.backendMode === 'reconnecting' ? '重连中，暂时不能修改空间；已填写的草稿会保留' : '当前离线，暂时不能修改空间；已填写的草稿会保留' }}
      </div>

      <div class="shrink-0 px-4 pt-3 flex items-center gap-1.5">
        <button
          type="button"
          data-testid="space-edit-tab-rooms"
          class="flex-1 min-h-[44px] rounded-xl text-caption font-medium transition flex items-center justify-center gap-1.5"
          :class="store.spaceEditTab === 'rooms' ? 'bg-[#2B2825] text-white' : 'bg-[#F3F1EC] text-[#756F67]'"
          @click="store.spaceEditTab = 'rooms'"
        >
          <Box class="w-3.5 h-3.5" />房间
        </button>
        <button
          type="button"
          data-testid="space-edit-tab-furniture"
          class="flex-1 min-h-[44px] rounded-xl text-caption font-medium transition flex items-center justify-center gap-1.5"
          :class="store.spaceEditTab === 'furniture' ? 'bg-[#2B2825] text-white' : 'bg-[#F3F1EC] text-[#756F67]'"
          @click="store.spaceEditTab = 'furniture'"
        >
          <Box class="w-3.5 h-3.5" />家具
        </button>
        <button
          type="button"
          data-testid="space-edit-tab-compartments"
          class="flex-1 min-h-[44px] rounded-xl text-caption font-medium transition flex items-center justify-center gap-1.5"
          :class="store.spaceEditTab === 'compartments' ? 'bg-[#2B2825] text-white' : 'bg-[#F3F1EC] text-[#756F67]'"
          @click="store.spaceEditTab = 'compartments'"
        >
          <Layers class="w-3.5 h-3.5" />抽屉
        </button>
      </div>

      <div class="flex-1 overflow-y-auto custom-scroll px-4 pt-3 pb-6">
        <!-- 房间 CRUD + 重排 -->
        <template v-if="store.spaceEditTab === 'rooms'">
          <div class="flex flex-col gap-2">
            <div
              v-for="(room, idx) in store.sortedRooms"
              :key="room.id"
              :data-testid="`room-row-${room.id}`"
              class="rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] px-3 py-2.5"
            >
              <div class="flex items-center gap-2">
                <span class="text-micro font-semibold text-[#A49E95] w-5 tabular-nums-strict">{{ idx + 1 }}</span>
                <button
                  type="button"
                  class="flex-1 text-left min-w-0"
                  @click="selectRoom(room.id)"
                >
                  <div class="text-body font-medium text-[#2B2825] truncate">{{ room.name }}</div>
                  <div class="text-micro text-[#6E685F] mt-0.5 tabular-nums-strict">
                    {{ formatM(room.size.w) }} × {{ formatM(room.size.d) }} m · {{ room.areaSqm }} m² ·
                    {{ room.furnitures.length }} 件家具
                  </div>
                </button>
                <div class="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    :data-testid="`room-up-${room.id}`"
                    :disabled="idx === 0 || writesBlocked"
                    :aria-disabled="idx === 0 || writesBlocked ? 'true' : undefined"
                    class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                    title="上移房间"
                    @click="store.moveRoom(room.id, -1)"
                  >
                    <ArrowUp class="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    :data-testid="`room-down-${room.id}`"
                    :disabled="idx === store.sortedRooms.length - 1 || writesBlocked"
                    :aria-disabled="idx === store.sortedRooms.length - 1 || writesBlocked ? 'true' : undefined"
                    class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                    title="下移房间"
                    @click="store.moveRoom(room.id, 1)"
                  >
                    <ArrowDown class="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    :data-testid="`room-edit-${room.id}`"
                    :disabled="writesBlocked"
                    :aria-disabled="writesBlocked ? 'true' : undefined"
                    class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                    title="编辑房间名称与尺寸"
                    @click="startEditRoom(room.id)"
                  >
                    <Pencil class="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    :data-testid="`room-delete-${room.id}`"
                    class="h-11 px-2 rounded-lg border flex items-center justify-center text-micro font-medium disabled:opacity-35"
                    :class="
                      pendingDelete === `room:${room.id}`
                        ? 'bg-[#B03720] border-[#B03720] text-white'
                        : 'bg-white border-[#E6E1D8] text-[#8A3A22]'
                    "
                    :disabled="store.sortedRooms.length <= 1 || writesBlocked"
                    :aria-disabled="store.sortedRooms.length <= 1 || writesBlocked ? 'true' : undefined"
                    :title="store.sortedRooms.length <= 1 ? '至少保留一个房间' : '删除房间（级联家具与物品）'"
                    @click="confirmDelete(`room:${room.id}`, () => store.deleteRoom(room.id))"
                  >
                    {{ pendingDelete === `room:${room.id}` ? '确认删除' : '删除' }}
                  </button>
                </div>
              </div>

              <div
                v-if="editingRoomId === room.id"
                class="mt-2.5 pt-2.5 border-t border-[#EAE5DC] grid grid-cols-2 gap-2"
              >
                <label class="col-span-2 text-micro text-[#6E685F]">
                  房间名称
                  <input
                    v-model="roomEditForm.name"
                    data-testid="room-edit-name"
                    type="text"
                    maxlength="64"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="text-micro text-[#6E685F]">
                  宽 (m)
                  <input
                    v-model.number="roomEditForm.widthM"
                    data-testid="room-edit-width"
                    type="number"
                    min="0.5"
                    max="50"
                    step="0.05"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="text-micro text-[#6E685F]">
                  深 (m)
                  <input
                    v-model.number="roomEditForm.depthM"
                    data-testid="room-edit-depth"
                    type="number"
                    min="0.5"
                    max="50"
                    step="0.05"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <div class="col-span-2 flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="room-edit-save"
                    :disabled="writesBlocked"
                    :aria-disabled="writesBlocked ? 'true' : undefined"
                    class="flex-1 min-h-[44px] rounded-xl bg-[#D46B43] text-white text-caption font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    @click="saveRoomEdit"
                  >
                    <Check class="w-3.5 h-3.5" />保存
                  </button>
                  <button
                    type="button"
                    class="min-h-[44px] px-3 rounded-xl bg-[#F3F1EC] text-[#5E5850] text-caption font-medium"
                    @click="editingRoomId = null"
                  >取消</button>
                </div>
              </div>
            </div>
          </div>

          <div class="mt-4 rounded-2xl border border-dashed border-[#DCD6CB] p-3">
            <div class="text-caption font-semibold text-[#2B2825] mb-2 flex items-center gap-1.5">
              <Plus class="w-3.5 h-3.5 text-[#AE4722]" />新建房间
            </div>
            <div class="grid grid-cols-2 gap-2">
              <label class="col-span-2 text-micro text-[#6E685F]">
                房间名称
                <input
                  v-model="roomForm.name"
                  data-testid="room-create-name"
                  type="text"
                  maxlength="64"
                  placeholder="例如：书房"
                  class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                />
              </label>
              <label class="text-micro text-[#6E685F]">
                宽 (m)
                <input
                  v-model.number="roomForm.widthM"
                  data-testid="room-create-width"
                  type="number"
                  min="0.5"
                  max="50"
                  step="0.05"
                  class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                />
              </label>
              <label class="text-micro text-[#6E685F]">
                深 (m)
                <input
                  v-model.number="roomForm.depthM"
                  data-testid="room-create-depth"
                  type="number"
                  min="0.5"
                  max="50"
                  step="0.05"
                  class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                />
              </label>
            </div>
            <button
              type="button"
              data-testid="room-create-submit"
              class="mt-2 w-full min-h-[44px] rounded-xl bg-[#2B2825] text-white text-caption font-semibold disabled:opacity-50"
              :disabled="!roomForm.name.trim() || writesBlocked"
              :aria-disabled="!roomForm.name.trim() || writesBlocked ? 'true' : undefined"
              @click="submitNewRoom"
            >
              新建房间
            </button>
          </div>
        </template>

        <!-- 家具 CRUD + 90° 旋转 + 拖拽入口 -->
        <template v-else-if="store.spaceEditTab === 'furniture'">
          <div class="flex items-center gap-1.5 overflow-x-auto custom-scroll pb-1">
            <button
              v-for="room in store.sortedRooms"
              :key="room.id"
              type="button"
              class="shrink-0 px-3 py-1.5 rounded-xl text-caption font-medium border transition"
              :class="
                room.id === store.activeRoomId
                  ? 'bg-[#FBF0EB] border-[#D46B43]/50 text-[#AE4722]'
                  : 'bg-white border-[#E6E1D8] text-[#756F67]'
              "
              @click="selectRoom(room.id)"
            >
              {{ room.name }}
            </button>
          </div>

          <div class="mt-2 flex flex-col gap-2">
            <button
              v-for="fur in store.activeRoom.furnitures"
              :key="fur.id"
              type="button"
              :data-testid="`furniture-row-${fur.id}`"
              class="w-full p-3 rounded-2xl border text-left transition"
              :class="
                fur.id === activeFurniture?.id
                  ? 'border-[#D46B43]/60 bg-[#FBF0EB]/45'
                  : 'border-[#EAE5DC] bg-[#FCFBF8]'
              "
              @click="selectFurniture(fur)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-body font-medium text-[#2B2825] truncate">{{ fur.name }}</div>
                  <div class="text-micro text-[#6E685F] mt-0.5 tabular-nums-strict">
                    {{ fur.shortName }} · {{ formatM(fur.size[0]) }}×{{ formatM(fur.size[1]) }}×{{ formatM(fur.size[2]) }} m ·
                    {{ fur.rotationY }}° · {{ fur.compartments.length }} 格
                  </div>
                </div>
                <span class="text-micro text-[#AE4722] shrink-0">拖动 →</span>
              </div>
            </button>
            <div v-if="store.activeRoom.furnitures.length === 0" class="py-6 text-center text-caption text-[#756F67]">
              本房间还没有家具，先在下方添加一件。
            </div>
          </div>

          <div v-if="activeFurniture" class="mt-3 rounded-2xl border border-[#EAE5DC] bg-white p-3">
            <div class="flex items-center justify-between gap-2">
              <div class="text-caption font-semibold text-[#2B2825] truncate">{{ activeFurniture.name }}</div>
              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  :data-testid="`furniture-rotate-left-${activeFurniture.id}`"
                  :disabled="writesBlocked"
                  :aria-disabled="writesBlocked ? 'true' : undefined"
                  class="w-11 h-11 rounded-lg bg-[#F3F1EC] text-[#5E5850] disabled:opacity-35 flex items-center justify-center"
                  title="逆时针旋转 90°"
                  @click="store.rotateFurniture(activeFurniture.id, -90)"
                >
                  <RotateCcw class="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  :data-testid="`furniture-rotate-${activeFurniture.id}`"
                  :disabled="writesBlocked"
                  :aria-disabled="writesBlocked ? 'true' : undefined"
                  class="h-11 px-2.5 rounded-lg bg-[#FBF0EB] border border-[#D46B43]/40 text-[#AE4722] text-micro font-medium disabled:opacity-35 flex items-center gap-1"
                  title="顺时针旋转 90°"
                  @click="store.rotateFurniture(activeFurniture.id, 90)"
                >
                  <RotateCw class="w-3.5 h-3.5" />90°
                </button>
                <button
                  type="button"
                  :data-testid="`furniture-edit-${activeFurniture.id}`"
                  :disabled="writesBlocked"
                  :aria-disabled="writesBlocked ? 'true' : undefined"
                  class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                  title="编辑家具名称与尺寸"
                  @click="startEditFurniture(activeFurniture)"
                >
                  <Pencil class="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  :data-testid="`furniture-delete-${activeFurniture.id}`"
                  :disabled="writesBlocked"
                  :aria-disabled="writesBlocked ? 'true' : undefined"
                  class="h-11 px-2 rounded-lg border text-micro font-medium disabled:opacity-35"
                  :class="
                    pendingDelete === `fur:${activeFurniture.id}`
                      ? 'bg-[#B03720] border-[#B03720] text-white'
                      : 'bg-white border-[#E6E1D8] text-[#8A3A22]'
                  "
                  @click="confirmDelete(`fur:${activeFurniture.id}`, () => store.deleteFurniture(activeFurniture!.id))"
                >
                  {{ pendingDelete === `fur:${activeFurniture.id}` ? '确认删除' : '删除' }}
                </button>
              </div>
            </div>
            <div class="text-micro text-[#6E685F] mt-1 tabular-nums-strict">
              当前朝向 {{ activeFurniture.rotationY }}° · 位置
              ({{ formatM(activeFurniture.pos[0]) }}, {{ formatM(activeFurniture.pos[2]) }})
            </div>

            <div v-if="editingFurnitureId === activeFurniture.id" class="mt-2.5 pt-2.5 border-t border-[#EAE5DC]">
              <div class="grid grid-cols-2 gap-2">
                <label class="col-span-2 text-micro text-[#6E685F]">
                  家具名称
                  <input
                    v-model="furnitureEditForm.name"
                    data-testid="furniture-edit-name"
                    type="text"
                    maxlength="96"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="col-span-2 text-micro text-[#6E685F]">
                  简称
                  <input
                    v-model="furnitureEditForm.shortName"
                    data-testid="furniture-edit-short-name"
                    type="text"
                    maxlength="32"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="text-micro text-[#6E685F]">
                  宽 (m)
                  <input
                    v-model.number="furnitureEditForm.w"
                    data-testid="furniture-edit-size-w"
                    type="number"
                    min="0.1"
                    max="12"
                    step="0.05"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="text-micro text-[#6E685F]">
                  高 (m)
                  <input
                    v-model.number="furnitureEditForm.h"
                    data-testid="furniture-edit-size-h"
                    type="number"
                    min="0.1"
                    max="12"
                    step="0.05"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <label class="text-micro text-[#6E685F]">
                  深 (m)
                  <input
                    v-model.number="furnitureEditForm.d"
                    data-testid="furniture-edit-size-d"
                    type="number"
                    min="0.1"
                    max="12"
                    step="0.05"
                    class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                  />
                </label>
                <div class="col-span-2 flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="furniture-edit-save"
                    :disabled="writesBlocked"
                    :aria-disabled="writesBlocked ? 'true' : undefined"
                    class="flex-1 min-h-[44px] rounded-xl bg-[#D46B43] text-white text-caption font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    @click="saveFurnitureEdit"
                  >
                    <Check class="w-3.5 h-3.5" />保存尺寸
                  </button>
                  <button
                    type="button"
                    class="min-h-[44px] px-3 rounded-xl bg-[#F3F1EC] text-[#5E5850] text-caption font-medium"
                    @click="editingFurnitureId = null"
                  >取消</button>
                </div>
              </div>
            </div>
          </div>

          <div class="mt-3 rounded-2xl border border-dashed border-[#DCD6CB] p-3">
            <div class="text-caption font-semibold text-[#2B2825] mb-2 flex items-center gap-1.5">
              <Plus class="w-3.5 h-3.5 text-[#AE4722]" />添加家具到「{{ store.activeRoom.name }}」
            </div>
            <select
              v-model="furnitureTemplate"
              data-testid="furniture-create-template"
              class="w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
            >
              <option v-for="tpl in FURNITURE_TEMPLATE_OPTIONS" :key="tpl.type" :value="tpl.type">
                {{ tpl.label }} · {{ formatM(tpl.size[0]) }}×{{ formatM(tpl.size[1]) }}×{{ formatM(tpl.size[2]) }} m
              </option>
            </select>
            <button
              type="button"
              data-testid="furniture-create-submit"
              class="mt-2 w-full min-h-[44px] rounded-xl bg-[#2B2825] text-white text-caption font-semibold disabled:opacity-50"
              :disabled="writesBlocked"
              :aria-disabled="writesBlocked ? 'true' : undefined"
              @click="submitNewFurniture"
            >
              放置家具
            </button>
          </div>
        </template>

        <!-- 抽屉 / 隔层 CRUD + 重排 -->
        <template v-else>
          <div class="flex items-center gap-1.5 overflow-x-auto custom-scroll pb-1">
            <button
              v-for="fur in store.activeRoom.furnitures"
              :key="fur.id"
              type="button"
              class="shrink-0 px-3 py-1.5 rounded-xl text-caption font-medium border transition"
              :class="
                fur.id === activeFurniture?.id
                  ? 'bg-[#FBF0EB] border-[#D46B43]/50 text-[#AE4722]'
                  : 'bg-white border-[#E6E1D8] text-[#756F67]'
              "
              @click="selectFurniture(fur)"
            >
              {{ fur.shortName }}
            </button>
          </div>

          <div v-if="!activeFurniture" class="py-8 text-center text-caption text-[#756F67]">
            请先添加一件家具，再为它新建抽屉。
          </div>

          <template v-else>
            <div class="mt-2 flex flex-col gap-2">
              <div
                v-for="(comp, idx) in orderedCompartments"
                :key="comp.id"
                :data-testid="`compartment-row-${comp.id}`"
                class="rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] px-3 py-2.5"
              >
                <div class="flex items-center gap-2">
                  <span class="text-micro font-semibold text-[#A49E95] w-5 tabular-nums-strict">{{ idx + 1 }}</span>
                  <div class="flex-1 min-w-0">
                    <div class="text-body font-medium text-[#2B2825] truncate">{{ comp.name }}</div>
                    <div class="text-micro text-[#6E685F] mt-0.5 tabular-nums-strict">
                      {{ comp.kind }} · {{ formatM(comp.size[0]) }}×{{ formatM(comp.size[1]) }}×{{ formatM(comp.size[2]) }} m
                    </div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      :data-testid="`compartment-up-${comp.id}`"
                      :disabled="idx === 0 || writesBlocked"
                      :aria-disabled="idx === 0 || writesBlocked ? 'true' : undefined"
                      class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                      title="上移抽屉"
                      @click="store.moveCompartment(comp.id, -1)"
                    >
                      <ArrowUp class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      :data-testid="`compartment-down-${comp.id}`"
                      :disabled="idx === orderedCompartments.length - 1 || writesBlocked"
                      :aria-disabled="idx === orderedCompartments.length - 1 || writesBlocked ? 'true' : undefined"
                      class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                      title="下移抽屉"
                      @click="store.moveCompartment(comp.id, 1)"
                    >
                      <ArrowDown class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      :data-testid="`compartment-edit-${comp.id}`"
                      :disabled="writesBlocked"
                      :aria-disabled="writesBlocked ? 'true' : undefined"
                      class="w-11 h-11 rounded-lg bg-white border border-[#E6E1D8] text-[#756F67] disabled:opacity-35 flex items-center justify-center"
                      title="编辑抽屉名称与尺寸"
                      @click="startEditCompartment(comp.id)"
                    >
                      <Pencil class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      :data-testid="`compartment-delete-${comp.id}`"
                      :disabled="writesBlocked"
                      :aria-disabled="writesBlocked ? 'true' : undefined"
                      class="h-11 px-2 rounded-lg border text-micro font-medium disabled:opacity-35"
                      :class="
                        pendingDelete === `comp:${comp.id}`
                          ? 'bg-[#B03720] border-[#B03720] text-white'
                          : 'bg-white border-[#E6E1D8] text-[#8A3A22]'
                      "
                      @click="confirmDelete(`comp:${comp.id}`, () => store.deleteCompartment(comp.id))"
                    >
                      {{ pendingDelete === `comp:${comp.id}` ? '确认删除' : '删除' }}
                    </button>
                  </div>
                </div>

                <div
                  v-if="editingCompartmentId === comp.id"
                  class="mt-2.5 pt-2.5 border-t border-[#EAE5DC] grid grid-cols-3 gap-2"
                >
                  <label class="col-span-3 text-micro text-[#6E685F]">
                    抽屉名称
                    <input
                      v-model="compartmentEditForm.name"
                      data-testid="compartment-edit-name"
                      type="text"
                      maxlength="64"
                      class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                    />
                  </label>
                  <label class="text-micro text-[#6E685F]">
                    宽
                    <input
                      v-model.number="compartmentEditForm.w"
                      data-testid="compartment-edit-size-w"
                      type="number"
                      min="0.1"
                      max="12"
                      step="0.05"
                      class="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                    />
                  </label>
                  <label class="text-micro text-[#6E685F]">
                    高
                    <input
                      v-model.number="compartmentEditForm.h"
                      data-testid="compartment-edit-size-h"
                      type="number"
                      min="0.1"
                      max="12"
                      step="0.05"
                      class="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                    />
                  </label>
                  <label class="text-micro text-[#6E685F]">
                    深
                    <input
                      v-model.number="compartmentEditForm.d"
                      data-testid="compartment-edit-size-d"
                      type="number"
                      min="0.1"
                      max="12"
                      step="0.05"
                      class="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
                    />
                  </label>
                  <div class="col-span-3 flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="compartment-edit-save"
                      :disabled="writesBlocked"
                      :aria-disabled="writesBlocked ? 'true' : undefined"
                      class="flex-1 min-h-[44px] rounded-xl bg-[#D46B43] text-white text-caption font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      @click="saveCompartmentEdit"
                    >
                      <Check class="w-3.5 h-3.5" />保存
                    </button>
                    <button
                      type="button"
                      class="min-h-[44px] px-3 rounded-xl bg-[#F3F1EC] text-[#5E5850] text-caption font-medium"
                      @click="editingCompartmentId = null"
                    >取消</button>
                  </div>
                </div>
              </div>
              <div v-if="orderedCompartments.length === 0" class="py-5 text-center text-caption text-[#756F67]">
                这件家具还没有抽屉，在下方新建一格。
              </div>
            </div>

            <div class="mt-3 rounded-2xl border border-dashed border-[#DCD6CB] p-3">
              <div class="text-caption font-semibold text-[#2B2825] mb-2 flex items-center gap-1.5">
                <Plus class="w-3.5 h-3.5 text-[#AE4722]" />为「{{ activeFurniture.shortName }}」新建抽屉
              </div>
              <input
                v-model="compartmentName"
                data-testid="compartment-create-name"
                type="text"
                maxlength="64"
                placeholder="例如：常用工具抽"
                class="w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
              />
              <button
                type="button"
                data-testid="compartment-create-submit"
                class="mt-2 w-full min-h-[44px] rounded-xl bg-[#2B2825] text-white text-caption font-semibold disabled:opacity-50"
                :disabled="!compartmentName.trim() || writesBlocked"
                :aria-disabled="!compartmentName.trim() || writesBlocked ? 'true' : undefined"
                @click="submitNewCompartment"
              >
                新建抽屉
              </button>
            </div>
          </template>
        </template>
      </div>
    </section>
  </div>

  <!-- 收起态：保留 editMode，把 3D 视口让出来做拖拽；只留一条轻量悬浮条。 -->
  <div
    v-if="!props.embedded && store.spaceEditOpen && store.spaceEditMinimized"
    data-testid="space-edit-minimized-bar"
    class="fixed inset-x-3 bottom-3 z-[var(--z-task)] flex items-center gap-2 rounded-2xl bg-[#2B2825]/95 text-white px-3 py-2.5 shadow-2xl"
  >
    <Move3d class="w-4 h-4 text-[#E9A17F] shrink-0" />
    <div class="min-w-0 flex-1">
      <div class="text-caption font-medium truncate">
        {{ activeFurniture ? `拖动「${activeFurniture.shortName}」` : '拖动家具' }} · 松手自动吸附 0.05m
      </div>
      <div v-if="activeFurniture" class="text-micro text-white/65 tabular-nums-strict">
        {{ activeFurniture.rotationY }}° · ({{ formatM(activeFurniture.pos[0]) }}, {{ formatM(activeFurniture.pos[2]) }})
      </div>
    </div>
    <button
      v-if="activeFurniture"
      type="button"
      data-testid="space-edit-min-rotate"
      :disabled="writesBlocked"
      :aria-disabled="writesBlocked ? 'true' : undefined"
      class="h-11 px-2 rounded-lg bg-white/10 text-white text-micro font-medium flex items-center gap-1 shrink-0 disabled:opacity-40"
      @click="store.rotateFurniture(activeFurniture.id, 90)"
    >
      <RotateCw class="w-3.5 h-3.5" />90°
    </button>
    <button
      type="button"
      data-testid="space-edit-expand"
      class="h-11 px-2.5 rounded-lg bg-[#D46B43] text-white text-micro font-semibold shrink-0"
      @click="store.setSpaceEditorMinimized(false)"
    >展开</button>
    <button
      type="button"
      data-testid="space-edit-done"
      class="h-11 px-2.5 rounded-lg bg-white/10 text-white text-micro font-medium shrink-0"
      @click="store.closeSpaceEditor()"
    >完成</button>
  </div>
</template>
