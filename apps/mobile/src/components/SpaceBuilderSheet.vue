<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Layers,
  Minus,
  Move3d,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  X
} from 'lucide-vue-next';
import SpaceEditSheet from '@/components/SpaceEditSheet.vue';
import KeyboardBar from '@/components/KeyboardBar.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';
import {
  clearBuilderExitHandler,
  registerBuilderExitHandler,
  type BuilderExitHandler
} from '@/services/builderSession';
import { clearEditSession, registerEditSession } from '@/services/editSession';
import {
  COMPARTMENT_NAME_MAX_LENGTH,
  COMPARTMENT_NAME_PILLS,
  ROOM_PRESETS,
  builderReadOnlyHint,
  builderTemplateOptions,
  formatRoomRuler,
  isRoomDimensionMultiple,
  layoutSourceLabel,
  maxCompartmentCount,
  parseRoomDimensionInput,
  round2,
  validateRoomName,
  type RoomPreset
} from '@/engine/spaceBuilder';
import type { Compartment, Furniture, FurnitureTemplateType, Vec3 } from '@/types/spatial';

/**
 * 「搭空间」（SpaceBuilder）向导：Step 0/1/2/3 + 完成引导 + 高级编辑二级页。
 *
 * 硬约束（项目负责人终审口径 / PRD §2~§6）：
 * - 复用 `overlayTask === 'spaceEdit'` 单例，根节点保留 data-overlay-task 标识
 *   与 `data-builder-step`；**不新增第 7 个任务层或散装布尔状态**；
 * - 原 `SpaceEditSheet` 的高级表单能力降级为同一面板内二级页（`embedded` + 返回箭头）；
 * - 所有可交互控件命中盒 ≥44dp；字号只用 7 个 `--fs-*` token；z 只用既有 `--z-*`。
 */
const store = useSpaceStore();

const templates = builderTemplateOptions();
const step = computed(() => store.spaceBuilderStep);
const advanced = computed(() => store.spaceBuilderAdvanced);

/** 任何写控件统一禁用条件（离线/重连/403/非可编辑/busy） */
const writesBlocked = computed(
  () => store.spaceBuilderWritesBlocked || store.spaceEditBusy
);
/** Step 0（建屋企）在无屋企时 canEditSpace=false，单独口径：只受网络/busy 限制 */
const step0Blocked = computed(() => store.isNetworkReadOnly || store.spaceEditBusy);

const activeRoom = computed(() => store.activeRoom);
const activeFurniture = computed<Furniture | null>(() => {
  const selected = store.selectedFurniture;
  if (selected && selected.roomId === activeRoom.value.id) return selected;
  const inRoom = activeRoom.value.furnitures.find((f) => f.id === store.selectedFurnitureId);
  return inRoom ?? null;
});

const orderedCompartments = computed<Compartment[]>(() => {
  const fur = activeFurniture.value;
  if (!fur) return [];
  return [...fur.compartments].sort((a, b) => b.localOffset[1] - a.localOffset[1]);
});

const selectedCompartment = computed<Compartment | null>(() => {
  const fur = activeFurniture.value;
  if (!fur) return null;
  return (
    fur.compartments.find((c) => c.id === store.selectedCompartmentId) ??
    orderedCompartments.value[0] ??
    null
  );
});

const maxSlots = computed(() =>
  activeFurniture.value ? maxCompartmentCount(activeFurniture.value.size[1]) : 1
);
const atSlotLimit = computed(
  () => (activeFurniture.value?.compartments.length ?? 0) >= maxSlots.value
);

const roomHasLayoutSource = computed(() => {
  const base = store.spaceBuilderRoomDraft.roomId
    ? activeRoom.value
    : null;
  return layoutSourceLabel(base?.layoutSource);
});

// ---------------------------------------------------------------------------
// 退出拦截登记（Escape / Android 返回键 → 未保存确认 / 步骤回退）
// ---------------------------------------------------------------------------
const exitHandler: BuilderExitHandler = {
  requestExit: () => {
    if (store.spaceBuilderConfirmOpen || store.spaceBuilderDirty) {
      return store.requestBuilderExit();
    }
    if (store.spaceBuilderAdvanced) {
      store.closeBuilderAdvanced();
      return true;
    }
    if (store.spaceBuilderComplete) {
      store.requestBuilderExit();
      return true;
    }
    if (store.spaceBuilderStep > 1) {
      store.requestBuilderExit();
      return true;
    }
    if (store.spaceBuilderStep === 1 && store.spaceBuilderRoomDraft.roomId) {
      // 从已有房间进入的 Step 1：Escape 关闭整层
      store.closeSpaceEditor();
      return true;
    }
    store.closeSpaceEditor();
    return true;
  }
};

function onHeaderBack(): void {
  if (advanced.value) {
    store.closeBuilderAdvanced();
    return;
  }
  exitHandler.requestExit();
}

function onCloseClick(): void {
  if (store.spaceBuilderConfirmOpen || store.spaceBuilderDirty) {
    // 收起态下也要先展开面板，确保 [data-unsaved-confirm] 可见可点
    store.setSpaceEditorMinimized(false);
    store.requestBuilderExit();
    return;
  }
  store.closeSpaceEditor();
}

function onBackdrop(): void {
  if (store.spaceBuilderConfirmOpen) return;
  onCloseClick();
}

// ---------------------------------------------------------------------------
// Step 0 · 内联新建屋企（E0-A）
// ---------------------------------------------------------------------------
const householdName = ref('');
const householdTouched = ref(false);
const householdError = computed(() => {
  if (!householdTouched.value && !householdName.value) return '';
  const name = householdName.value.trim();
  if (!name) return '请输入屋企名称';
  if (Array.from(name).length > 32) return '屋企名称最多 32 个字';
  return '';
});
const canCreateHousehold = computed(
  () => !householdError.value && householdName.value.trim().length > 0 && !step0Blocked.value
);

async function submitCreateHousehold(): Promise<void> {
  householdTouched.value = true;
  if (!canCreateHousehold.value) return;
  const ok = await store.createHousehold(householdName.value);
  if (ok) {
    householdName.value = '';
    householdTouched.value = false;
  }
}

function joinViaInvite(): void {
  store.showToast('请使用主理人分享的邀请码，在登录页的「加入屋企」入口完成加入');
}

// ---------------------------------------------------------------------------
// Step 1 · 房间草稿（尺寸输入/步进/预设/命名）
// ---------------------------------------------------------------------------
const roomInputW = ref('');
const roomInputD = ref('');
const roomInputError = ref('');
const roomNameError = ref('');
const roomNameInput = ref<HTMLInputElement | null>(null);
const roomWInput = ref<HTMLInputElement | null>(null);
const roomDInput = ref<HTMLInputElement | null>(null);

const roomErrorText = computed(() => roomInputError.value || store.spaceBuilderRoomError);
const step1SubmitDisabled = computed(
  () =>
    writesBlocked.value ||
    Boolean(roomErrorText.value) ||
    Boolean(roomNameError.value) ||
    !store.spaceBuilderRoomDraft.name.trim()
);

function syncRoomInputs(): void {
  const draft = store.spaceBuilderRoomDraft;
  if (typeof document === 'undefined' || document.activeElement !== roomWInput.value) {
    roomInputW.value = draft.w.toFixed(2);
  }
  if (typeof document === 'undefined' || document.activeElement !== roomDInput.value) {
    roomInputD.value = draft.d.toFixed(2);
  }
}

watch(
  () => [store.spaceBuilderRoomDraft.w, store.spaceBuilderRoomDraft.d, store.spaceBuilderRoomDraft.roomId],
  () => syncRoomInputs(),
  { immediate: true }
);

watch(
  () => store.spaceBuilderRoomDraft.name,
  () => {
    if (typeof document === 'undefined' || document.activeElement !== roomNameInput.value) {
      roomNameError.value = '';
    }
  }
);

function onRoomNameInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  store.updateRoomDraft({ name: value }, { source: 'input' });
  const check = validateRoomName(value);
  roomNameError.value = check.ok ? '' : check.error;
}

function commitRoomName(): void {
  const check = validateRoomName(store.spaceBuilderRoomDraft.name);
  if (!check.ok) {
    roomNameError.value = check.error;
    return;
  }
  roomNameError.value = '';
  if (store.spaceBuilderRoomDraft.roomId) void store.commitRoomDraft();
}

function onRoomDimensionInput(axis: 'w' | 'd', event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  if (axis === 'w') roomInputW.value = raw;
  else roomInputD.value = raw;
  const parsed = parseRoomDimensionInput(raw);
  if (!parsed.ok || parsed.value === null) {
    roomInputError.value = parsed.error;
    return;
  }
  const ok = store.updateRoomDraft({ [axis]: parsed.value }, { source: 'input' });
  if (!ok) {
    roomInputError.value = store.spaceBuilderRoomError || '房间尺寸不合法';
    return;
  }
  roomInputError.value = '';
}

function stepRoomDimension(axis: 'w' | 'd', delta: number): void {
  if (writesBlocked.value) return;
  const draft = store.spaceBuilderRoomDraft;
  const current = axis === 'w' ? draft.w : draft.d;
  const next = round2(Math.max(1.5, Math.min(12, current + delta)));
  if (next === current) return;
  const ok = store.updateRoomDraft({ [axis]: next }, { source: 'stepper', commit: true });
  if (!ok) roomInputError.value = store.spaceBuilderRoomError;
  else roomInputError.value = '';
  syncRoomInputs();
}

function applyPreset(preset: RoomPreset): void {
  const draft = store.spaceBuilderRoomDraft;
  const presetNames = ROOM_PRESETS.map((p) => p.name);
  const autoName =
    !draft.name.trim() ||
    /^房间\s*\d+$/.test(draft.name.trim()) ||
    presetNames.includes(draft.name.trim());
  const patch: { w: number; d: number; name?: string } = { w: preset.w, d: preset.d };
  if (autoName) patch.name = preset.name;
  // 预设只改草稿，点「下一步」前不写库（AC-RM-07）
  const ok = store.updateRoomDraft(patch, { source: 'preset' });
  if (!ok) roomInputError.value = store.spaceBuilderRoomError;
  else roomInputError.value = '';
  syncRoomInputs();
}

function toggleFine(): void {
  store.setBuilderFine(!store.spaceBuilderFine);
}

async function submitStep1Next(): Promise<void> {
  if (step1SubmitDisabled.value) return;
  const ok = await store.builderGoNext();
  if (!ok && store.spaceBuilderRoomError) roomInputError.value = store.spaceBuilderRoomError;
}

// ---------------------------------------------------------------------------
// Step 2 · 家具托盤 + 选中操作条
// ---------------------------------------------------------------------------
const sizeWInput = ref('');
const sizeHInput = ref('');
const sizeDInput = ref('');
const activeSizeAxis = ref<'w' | 'h' | 'd' | null>(null);
const furnitureError = ref('');
const furnitureInputInvalid = ref(false);
const deleteFurnitureArmed = ref(false);
let deleteFurnitureTimer: number | null = null;
const lastSyncedFurnitureId = ref<string | null>(null);
const lastCommittedFurnitureSize = ref<[number, number, number] | null>(null);

function hasUncommittedFurnitureSizeDraft(): boolean {
  const prev = lastCommittedFurnitureSize.value;
  if (!prev || !activeFurniture.value || activeFurniture.value.id !== lastSyncedFurnitureId.value) {
    return false;
  }
  const inputs = [sizeWInput.value, sizeHInput.value, sizeDInput.value];
  return inputs.some((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return true;
    return Math.abs(round2(parsed) - round2(prev[idx])) > 1e-9;
  });
}

function syncFurnitureSizeInputs(force = false): void {
  const fur = activeFurniture.value;
  if (!fur) {
    lastSyncedFurnitureId.value = null;
    lastCommittedFurnitureSize.value = null;
    return;
  }
  const sameFur = fur.id === lastSyncedFurnitureId.value;
  if (!force && sameFur && hasUncommittedFurnitureSizeDraft()) {
    return;
  }
  if (activeSizeAxis.value !== 'w') sizeWInput.value = fur.size[0].toFixed(2);
  if (activeSizeAxis.value !== 'h') sizeHInput.value = fur.size[1].toFixed(2);
  if (activeSizeAxis.value !== 'd') sizeDInput.value = fur.size[2].toFixed(2);
  lastSyncedFurnitureId.value = fur.id;
  lastCommittedFurnitureSize.value = [fur.size[0], fur.size[1], fur.size[2]];
}

watch(
  () => [
    activeFurniture.value?.id,
    activeFurniture.value?.size[0],
    activeFurniture.value?.size[1],
    activeFurniture.value?.size[2]
  ],
  () => {
    furnitureError.value = '';
    furnitureInputInvalid.value = false;
    syncFurnitureSizeInputs();
  },
  { immediate: true, deep: true }
);

watch(
  () => activeFurniture.value?.id,
  () => {
    deleteFurnitureArmed.value = false;
    if (deleteFurnitureTimer !== null) {
      window.clearTimeout(deleteFurnitureTimer);
      deleteFurnitureTimer = null;
    }
  }
);

const furnitureItemCount = computed(() =>
  activeFurniture.value ? store.getItemsInFurniture(activeFurniture.value.id).length : 0
);

async function addFromTray(type: FurnitureTemplateType): Promise<void> {
  if (writesBlocked.value) return;
  await store.builderAddFurniture(type);
}

async function rotateSelected(delta: 90 | -90): Promise<void> {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  const ok = await store.builderRotateFurniture(fur.id, delta);
  if (!ok) furnitureError.value = store.toastMessage || '旋转后位置不合法，已保持原角度';
  else furnitureError.value = '';
}

const FURNITURE_SIZE_ERROR = '尺寸需在 0.10 m ~ 12.00 m 之间，且为 0.05 m 的整数倍';

function snapFurnitureSizeToGrid(value: number): number {
  return round2(Math.round(value / 0.05) * 0.05);
}

function stepFurnitureSize(axis: 'w' | 'h' | 'd', delta: number): void {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  const index = axis === 'w' ? 0 : axis === 'h' ? 1 : 2;
  // 从最近 0.05 m 网格点起跳，保证落库值为 0.05 的整数倍（AC-FR-06）
  const base = snapFurnitureSizeToGrid(fur.size[index]);
  const next = round2(Math.max(0.1, Math.min(12, base + delta)));
  if (next === round2(fur.size[index])) return;
  const size = [...fur.size] as Vec3;
  size[index] = next;
  void applyFurnitureSize(size);
}

async function applyFurnitureSize(size: Vec3): Promise<void> {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  if (size.some((v) => !Number.isFinite(v) || v < 0.1 || v > 12)) {
    furnitureError.value = FURNITURE_SIZE_ERROR;
    furnitureInputInvalid.value = true;
    return;
  }
  const ok = await store.builderResizeFurniture(fur.id, size);
  if (!ok) {
    furnitureError.value = store.toastMessage || '尺寸调整后位置不合法';
  } else {
    furnitureError.value = '';
    furnitureInputInvalid.value = false;
  }
  syncFurnitureSizeInputs(true);
}

/** 输入时只做本地校验（不写库）；提交发生在 change/blur/Enter/步进器（P1-5 节流） */
function validateFurnitureSizeRaw(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const parsed = Number(text);
  if (
    !Number.isFinite(parsed) ||
    parsed < 0.1 ||
    parsed > 12 ||
    !isRoomDimensionMultiple(parsed)
  ) {
    return null;
  }
  return round2(parsed);
}

function onFurnitureSizeInput(axis: 'w' | 'h' | 'd', event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  if (axis === 'w') sizeWInput.value = raw;
  else if (axis === 'h') sizeHInput.value = raw;
  else sizeDInput.value = raw;
  const parsed = validateFurnitureSizeRaw(raw);
  if (parsed === null) {
    furnitureError.value = FURNITURE_SIZE_ERROR;
    furnitureInputInvalid.value = true;
    return;
  }
  furnitureInputInvalid.value = false;
  furnitureError.value = '';
}

async function commitFurnitureSizeInput(axis: 'w' | 'h' | 'd'): Promise<void> {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  const raw = axis === 'w' ? sizeWInput.value : axis === 'h' ? sizeHInput.value : sizeDInput.value;
  const parsed = validateFurnitureSizeRaw(raw);
  if (parsed === null) {
    furnitureError.value = FURNITURE_SIZE_ERROR;
    furnitureInputInvalid.value = true;
    return;
  }
  const index = axis === 'w' ? 0 : axis === 'h' ? 1 : 2;
  if (Math.abs(parsed - fur.size[index]) < 1e-9) {
    furnitureInputInvalid.value = false;
    syncFurnitureSizeInputs();
    return;
  }
  const size = [...fur.size] as Vec3;
  size[index] = parsed;
  await applyFurnitureSize(size);
}

function armDeleteFurniture(): void {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  if (!deleteFurnitureArmed.value) {
    deleteFurnitureArmed.value = true;
    if (deleteFurnitureTimer !== null) window.clearTimeout(deleteFurnitureTimer);
    deleteFurnitureTimer = window.setTimeout(() => {
      deleteFurnitureArmed.value = false;
      deleteFurnitureTimer = null;
    }, 3000);
    return;
  }
  deleteFurnitureArmed.value = false;
  if (deleteFurnitureTimer !== null) {
    window.clearTimeout(deleteFurnitureTimer);
    deleteFurnitureTimer = null;
  }
  void store.deleteFurniture(fur.id);
}

function goManageCompartments(): void {
  const fur = activeFurniture.value;
  if (fur) store.selectBuilderFurniture(fur.id);
  store.setBuilderStep(3);
}

async function submitStep2Next(): Promise<void> {
  if (writesBlocked.value) return;
  if (activeRoom.value.furnitures.length === 0) {
    furnitureError.value = '先放一件家具，再去管理收纳格';
    return;
  }
  await store.builderGoNext();
}

// ---------------------------------------------------------------------------
// Step 3 · 收纳格
// ---------------------------------------------------------------------------
const compNameDrafts = reactive<Record<string, string>>({});
const compNameErrors = reactive<Record<string, string>>({});
const compDeleteTargetId = ref<string | null>(null);

watch(
  orderedCompartments,
  (list) => {
    for (const comp of list) {
      if (!(comp.id in compNameDrafts)) compNameDrafts[comp.id] = comp.name;
    }
  },
  { immediate: true, deep: true }
);

const compDeleteTarget = computed<Compartment | null>(() => {
  if (!compDeleteTargetId.value) return null;
  return activeFurniture.value?.compartments.find((c) => c.id === compDeleteTargetId.value) ?? null;
});
const compDeleteItemCount = computed(() => {
  const target = compDeleteTarget.value;
  if (!target) return 0;
  return store.getItemsInCompartment(target.id).length;
});

function selectCompartmentRow(comp: Compartment): void {
  store.selectBuilderCompartment(comp.id);
}

function onCompNameInput(comp: Compartment, event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  compNameDrafts[comp.id] = value;
  const trimmed = value.trim();
  if (!trimmed) compNameErrors[comp.id] = '请输入收纳格名称';
  else if (Array.from(trimmed).length > COMPARTMENT_NAME_MAX_LENGTH) {
    compNameErrors[comp.id] = `收纳格名称最多 ${COMPARTMENT_NAME_MAX_LENGTH} 个字`;
  } else compNameErrors[comp.id] = '';
}

async function commitCompName(comp: Compartment): Promise<void> {
  const draft = compNameDrafts[comp.id] ?? comp.name;
  const result = await store.builderRenameCompartment(comp.id, draft);
  if (!result.ok) {
    compNameErrors[comp.id] = result.error;
    return;
  }
  compNameErrors[comp.id] = '';
  compNameDrafts[comp.id] = draft.trim();
}

async function applyNamePill(comp: Compartment, pill: string): Promise<void> {
  if (writesBlocked.value) return;
  compNameDrafts[comp.id] = pill;
  compNameErrors[comp.id] = '';
  await commitCompName(comp);
}

async function addCompartmentSlot(): Promise<void> {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  await store.builderAddCompartmentSlot(fur.id);
}

async function equalizeCompartments(): Promise<void> {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  await store.builderEqualizeCompartments(fur.id);
}

async function moveCompartmentRow(comp: Compartment, direction: -1 | 1): Promise<void> {
  if (writesBlocked.value) return;
  const fur = activeFurniture.value;
  if (!fur) return;
  await store.builderMoveCompartment(comp.id, direction);
}

function requestDeleteCompartment(comp: Compartment): void {
  const fur = activeFurniture.value;
  if (!fur || writesBlocked.value) return;
  if (fur.compartments.length <= 1) {
    store.showToast('至少保留一格收纳空间');
    return;
  }
  compDeleteTargetId.value = comp.id;
  store.selectBuilderCompartment(comp.id);
}

function cancelDeleteCompartment(): void {
  compDeleteTargetId.value = null;
}

async function confirmDeleteCompartment(): Promise<void> {
  const target = compDeleteTarget.value;
  if (!target) return;
  if (writesBlocked.value) return;
  const ok = await store.deleteCompartment(target.id);
  if (ok) compDeleteTargetId.value = null;
}

function finishBuilder(): void {
  if (writesBlocked.value) return;
  store.completeSpaceBuilder();
}

function goPutFirstItem(): void {
  store.builderGoPutItem('manual');
}

function goPhotoIngest(): void {
  store.builderGoPutItem('scan');
}

function lookAround(): void {
  store.closeSpaceEditor();
}

// ---------------------------------------------------------------------------
// 键盘态（KeyboardBar / --kb-h 契约）：聚焦输入时登记编辑会话
// ---------------------------------------------------------------------------
type FieldKind =
  | 'roomName'
  | 'roomSize'
  | 'compartmentName'
  | 'furnitureSize'
  | 'householdName';

function builderFieldLabel(kind: FieldKind): string {
  switch (kind) {
    case 'roomName':
      return '保存房间名';
    case 'roomSize':
      return '保存房间尺寸';
    case 'compartmentName':
      return '保存收纳格名称';
    case 'furnitureSize':
      return '保存家具名称与尺寸';
    case 'householdName':
      return '保存屋企名称';
  }
}

function beginFieldSession(kind: FieldKind, compId?: string): void {
  fieldCompId.value = compId ?? null;
  registerEditSession({
    id: 'space-builder',
    label: () => builderFieldLabel(kind),
    mode: () => '搭空间编辑',
    dirty: () => store.spaceBuilderDirty,
    busy: () => store.spaceEditBusy,
    disabled: () => (kind === 'householdName' ? step0Blocked.value : writesBlocked.value),
    save: async () => {
      await commitFocusedField(kind, compId);
      endFieldSession();
      blurActive();
    },
    requestClose: () => {
      cancelFocusedField(kind, compId);
      endFieldSession();
      blurActive();
    }
  });
}
const fieldCompId = ref<string | null>(null);

function blurActive(): void {
  if (typeof document === 'undefined') return;
  const el = document.activeElement as HTMLElement | null;
  if (el && typeof el.blur === 'function') el.blur();
}

async function commitFocusedField(kind: FieldKind, compId?: string): Promise<void> {
  if (kind === 'roomName') commitRoomName();
  else if (kind === 'roomSize') {
    const w = parseRoomDimensionInput(roomInputW.value);
    const d = parseRoomDimensionInput(roomInputD.value);
    if (!w.ok || !d.ok || w.value === null || d.value === null) {
      roomInputError.value = w.error || d.error;
      return;
    }
    const ok = store.updateRoomDraft({ w: w.value, d: d.value }, { source: 'input' });
    if (!ok) {
      roomInputError.value = store.spaceBuilderRoomError;
      return;
    }
    roomInputError.value = '';
    if (store.spaceBuilderRoomDraft.roomId) await store.commitRoomDraft();
  } else if (kind === 'compartmentName' && compId) {
    const comp = activeFurniture.value?.compartments.find((c) => c.id === compId);
    if (comp) await commitCompName(comp);
  } else if (kind === 'furnitureSize') {
    const fur = activeFurniture.value;
    if (!fur) return;
    const axes: Array<'w' | 'h' | 'd'> = ['w', 'h', 'd'];
    for (const axis of axes) {
      const raw = axis === 'w' ? sizeWInput.value : axis === 'h' ? sizeHInput.value : sizeDInput.value;
      const parsed = validateFurnitureSizeRaw(raw);
      if (parsed === null) {
        furnitureError.value = FURNITURE_SIZE_ERROR;
        furnitureInputInvalid.value = true;
        return;
      }
    }
    for (const axis of axes) {
      await commitFurnitureSizeInput(axis);
    }
  } else if (kind === 'householdName') {
    await submitCreateHousehold();
  }
}

function cancelFocusedField(kind: FieldKind, compId?: string): void {
  if (kind === 'roomName') {
    store.updateRoomDraft({ name: activeRoomRoomNameForRevert() }, { source: 'input' });
    roomNameError.value = '';
  } else if (kind === 'roomSize') {
    syncRoomInputs();
    roomInputError.value = '';
  } else if (kind === 'compartmentName' && compId) {
    const comp = activeFurniture.value?.compartments.find((c) => c.id === compId);
    if (comp) compNameDrafts[comp.id] = comp.name;
    compNameErrors[compId] = '';
  } else if (kind === 'furnitureSize') {
    syncFurnitureSizeInputs(true);
    furnitureError.value = '';
    furnitureInputInvalid.value = false;
  } else if (kind === 'householdName') {
    householdName.value = '';
    householdTouched.value = false;
  }
}

function activeRoomRoomNameForRevert(): string {
  const draft = store.spaceBuilderRoomDraft;
  const base = draft.roomId ? store.activeHousehold.rooms.find((r) => r.id === draft.roomId) : null;
  return base?.name ?? '房间 1';
}

function endFieldSession(): void {
  clearEditSession('space-builder');
  fieldCompId.value = null;
}

onMounted(() => {
  registerBuilderExitHandler(exitHandler);
  syncRoomInputs();
  syncFurnitureSizeInputs();
  window.addEventListener('pointerdown', onPointerDownOutsideInput, true);
});

onUnmounted(() => {
  clearBuilderExitHandler(exitHandler);
  endFieldSession();
  store.setBuilderFieldDirty(false);
  window.removeEventListener('pointerdown', onPointerDownOutsideInput, true);
  if (deleteFurnitureTimer !== null) window.clearTimeout(deleteFurnitureTimer);
});

function onPointerDownOutsideInput(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  // 键盘保存条按钮在 pointerdown 阶段会先触发 blur/捕获监听：必须先放行，否则 click 前会话被清掉、按钮消失
  if (target.closest('[data-kb-bar]')) return;
  const isField = target.closest('input, textarea, select');
  if (!isField) endFieldSession();
}

watch(
  () => store.spaceBuilderAdvanced,
  () => {
    endFieldSession();
  }
);

watch(
  () => store.spaceBuilderDiscardSeq,
  () => {
    compDeleteTargetId.value = null;
    roomInputError.value = '';
    roomNameError.value = '';
    furnitureError.value = '';
    for (const key of Object.keys(compNameDrafts)) delete compNameDrafts[key];
    for (const key of Object.keys(compNameErrors)) delete compNameErrors[key];
    syncRoomInputs();
    syncFurnitureSizeInputs(true);
  }
);

/**
 * 字段级未提交草稿（收纳格改名 / 家具尺寸输入）→ 计入 store.spaceBuilderDirty（AC-ST-05）：
 * 返回键 / Escape / 关闭在字段尚未 change 提交时也先弹 [data-unsaved-confirm]，不静默丢输入。
 */
const builderFieldDraftDirty = computed<boolean>(() => {
  for (const comp of orderedCompartments.value) {
    const draft = compNameDrafts[comp.id];
    if (draft !== undefined && draft.trim() !== comp.name) return true;
  }
  const fur = activeFurniture.value;
  if (fur) {
    const pairs: Array<[string, number]> = [
      [sizeWInput.value, fur.size[0]],
      [sizeHInput.value, fur.size[1]],
      [sizeDInput.value, fur.size[2]]
    ];
    for (const [raw, committed] of pairs) {
      if (!raw.trim()) continue;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && Math.abs(round2(parsed) - round2(committed)) > 1e-9) return true;
    }
  }
  return false;
});

watch(
  builderFieldDraftDirty,
  (dirty) => {
    store.setBuilderFieldDirty(dirty);
  },
  { immediate: true }
);

const formatM = (value: number): string => value.toFixed(2);
function setStepFromBar(target: number): void {
  if (target !== 1 && target !== 2 && target !== 3) return;
  store.setBuilderStep(target);
}
</script>

<template>
  <div
    v-if="store.spaceEditOpen && !store.spaceEditMinimized"
    data-testid="space-edit-overlay"
    data-overlay-task="spaceEdit"
    :data-builder-step="String(store.spaceBuilderStep)"
    :data-builder-mode="store.spaceBuilderAdvanced ? 'advanced' : 'wizard'"
    class="fixed inset-0 z-[var(--z-task)] flex items-end md:items-center justify-center bg-[#2B2825]/30 backdrop-blur-[2px] px-0 md:px-6 text-body"
    :style="{ paddingBottom: 'var(--kb-h)' }"
    @click.self="onBackdrop"
  >
    <section
      data-testid="space-edit-sheet"
      class="relative w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-3xl border border-[#EAE5DC] shadow-2xl flex flex-col overflow-hidden text-body"
      :style="{ maxHeight: 'calc(86vh - var(--kb-h))' }"
    >
      <!-- 头部：返回 / 标题 / 忙碌徽标 / 最小化 / 关闭 -->
      <header class="shrink-0 px-4 pt-3.5 pb-3 border-b border-[#EAE5DC] flex items-start justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="space-builder-back"
            class="min-w-[44px] min-h-[44px] rounded-xl bg-[#F3F1EC] text-[#5E5850] flex items-center justify-center shrink-0"
            :aria-label="advanced ? '返回搭空间' : '返回上一步'"
            @click="onHeaderBack"
          >
            <ArrowLeft class="w-4 h-4" />
          </button>
          <div class="min-w-0">
            <div class="flex items-center gap-2 min-w-0">
              <h2 class="text-h2 font-semibold text-[#2B2825] truncate">搭空间</h2>
              <span
                v-if="store.spaceEditBusy"
                data-testid="space-edit-busy"
                class="text-micro px-2 py-0.5 rounded-full bg-[#FDF5E6] text-[#8E5D09] shrink-0"
              >保存中…</span>
            </div>
            <p class="text-caption text-[#756F67] truncate">
              {{ advanced ? '更多编辑 · 房间排序 / 精确尺寸 / 收纳格重排' : '房间 · 家具 · 收纳格' }}
            </p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="space-edit-minimize"
            class="min-w-[44px] min-h-[44px] px-2.5 rounded-xl bg-[#FBF0EB] border border-[#D46B43]/40 text-[#AE4722] text-micro font-medium flex items-center justify-center gap-1"
            title="收起面板，在 3D 视口继续操作"
            @click="store.setSpaceEditorMinimized(true)"
          >
            <Move3d class="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="space-edit-close"
            data-close-task="spaceEdit"
            class="min-w-[44px] min-h-[44px] rounded-xl bg-[#F3F1EC] hover:bg-[#EAE5DC] text-[#5E5850] flex items-center justify-center transition shrink-0"
            title="关闭搭空间"
            @click="onCloseClick"
          >
            <X class="w-4 h-4" />
          </button>
        </div>
      </header>

      <!-- 高级编辑二级页（原 SpaceEditSheet，同面板内 push，不新增 z 层/任务层） -->
      <div
        v-if="advanced"
        data-testid="space-builder-advanced"
        class="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        <SpaceEditSheet embedded @back="store.closeBuilderAdvanced()" />
      </div>

      <template v-else>
        <!-- 步骤条 1/2/3 + 更多编辑入口 -->
        <div
          v-if="step >= 1"
          class="shrink-0 px-4 pt-3 flex items-center gap-1.5 overflow-x-auto custom-scroll"
        >
          <button
            v-for="s in [1, 2, 3]"
            :key="s"
            type="button"
            :data-testid="`builder-step-${s}`"
            :aria-current="step === s ? 'step' : undefined"
            class="flex-1 min-w-[44px] min-h-[44px] rounded-xl text-caption font-medium transition flex items-center justify-center whitespace-nowrap px-2"
            :class="step === s ? 'bg-[#2B2825] text-white' : 'bg-[#F3F1EC] text-[#756F67]'"
            @click="setStepFromBar(s)"
          >
            {{ s === 1 ? '拉房间' : s === 2 ? '摆家具' : '收纳格' }}
          </button>
          <button
            type="button"
            data-testid="builder-advanced-entry"
            class="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-white border border-[#E6E1D8] text-caption font-medium text-[#5E5850] shrink-0"
            @click="store.openBuilderAdvanced()"
          >
            更多编辑
          </button>
        </div>

        <!-- 冲突 / 只读 / 离线提示 -->
        <div
          v-if="store.spaceBuilderConflict"
          data-testid="space-builder-conflict"
          role="alert"
          class="mx-4 mt-2 rounded-xl bg-[#FDECE8] border border-[#C84B31]/40 px-3 py-2 flex items-start gap-2"
        >
          <span class="text-caption text-[#8A3A22] flex-1 min-w-0">{{ store.spaceBuilderConflict }}</span>
          <button
            type="button"
            data-testid="space-builder-conflict-retry"
            class="min-w-[44px] min-h-[44px] px-2 rounded-lg bg-white border border-[#E6E1D8] text-caption text-[#8A3A22] shrink-0"
            @click="store.clearBuilderConflict()"
          >
            知道了
          </button>
        </div>
        <div
          v-if="step >= 1 && !store.canEditSpace"
          role="status"
          data-testid="space-builder-readonly-hint"
          class="mx-4 mt-2 rounded-xl bg-[#F3F1EC] border border-[#E6E1D8] px-3 py-2 text-caption text-[#827B72]"
        >
          {{ builderReadOnlyHint(store.activeHousehold.myRole) }}
        </div>
        <div
          v-if="store.isNetworkReadOnly"
          role="status"
          data-testid="space-builder-offline-hint"
          class="mx-4 mt-2 rounded-xl bg-[#EFECE6] border border-[#E6E1D8] px-3 py-2 text-caption text-[#5E5850]"
        >
          {{ store.backendMode === 'reconnecting' ? '重连中，暂时不能修改空间；已填写的草稿会保留' : '当前离线，暂时不能修改空间；已填写的草稿会保留' }}
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto custom-scroll px-4 pt-3 pb-6">
          <!-- ============ Step 0 · 建屋企（E0-A） ============ -->
          <template v-if="step === 0">
            <div class="flex flex-col items-center text-center gap-2 py-3">
              <div class="text-h2 font-semibold text-[#2B2825]">还没有你的屋企</div>
              <p class="text-caption text-[#756F67]">先建一个家，再搭出房间与柜子</p>
            </div>
            <div class="mt-2 rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] p-3 flex flex-col gap-2">
              <label class="text-caption text-[#6E685F]">
                屋企名称
                <input
                  v-model="householdName"
                  data-testid="builder-household-name"
                  type="text"
                  maxlength="32"
                  placeholder="例如：我的屋企"
                  class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825]"
                  @focus="beginFieldSession('householdName')"
                  @blur="householdTouched = true"
                  @keyup.enter="submitCreateHousehold"
                />
              </label>
              <p
                v-if="householdError"
                data-testid="builder-household-error"
                role="alert"
                class="text-caption text-[#C84B31]"
              >{{ householdError }}</p>
              <p class="text-caption text-[#756F67]">创建后你是主理人，可以邀请家人加入</p>
              <button
                type="button"
                data-testid="builder-create-household"
                class="w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
                :disabled="!canCreateHousehold"
                :aria-disabled="!canCreateHousehold ? 'true' : undefined"
                @click="submitCreateHousehold"
              >
                创建并开始搭空间
              </button>
              <button
                type="button"
                data-testid="builder-join-household"
                class="w-full min-h-[44px] rounded-full bg-white border border-[#E6E1D8] text-caption font-medium text-[#5E5850] disabled:opacity-50"
                :disabled="step0Blocked"
                :aria-disabled="step0Blocked ? 'true' : undefined"
                @click="joinViaInvite"
              >
                输入邀请码加入屋企
              </button>
            </div>
          </template>

          <!-- ============ Step 1 · 拉出房间大小 ============ -->
          <template v-else-if="step === 1">
            <div class="flex items-center justify-between gap-2">
              <div class="text-caption font-semibold text-[#2B2825]">第 1 步 · 拉出房间大小</div>
              <span
                data-testid="builder-room-layout-source"
                class="text-micro px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#5E5850] border border-[#E6E1D8]"
              >{{ roomHasLayoutSource }}</span>
            </div>

            <!-- 实时标尺 -->
            <div
              data-testid="room-ruler"
              class="mt-2 rounded-xl bg-white border border-[#E6E1D8] px-3 py-2 text-label font-semibold text-[#2B2825] tabular-nums-strict text-center"
            >{{ store.spaceBuilderRuler }}</div>

            <!-- 5 张房型预设（点击只改草稿，不写库） -->
            <div class="mt-2 flex flex-nowrap gap-2 overflow-x-auto custom-scroll pb-1">
              <button
                v-for="preset in ROOM_PRESETS"
                :key="preset.key"
                type="button"
                :data-testid="`builder-preset-${preset.key}`"
                class="shrink-0 min-h-[48px] min-w-[44px] px-3 rounded-2xl border border-[#E6E1D8] bg-white text-left flex flex-col justify-center disabled:opacity-40"
                :class="
                  store.spaceBuilderRoomDraft.w === preset.w && store.spaceBuilderRoomDraft.d === preset.d
                    ? 'border-[#D46B43] bg-[#FBF0EB]'
                    : ''
                "
                :disabled="writesBlocked"
                :aria-disabled="writesBlocked ? 'true' : undefined"
                @click="applyPreset(preset)"
              >
                <span class="text-caption font-medium text-[#2B2825]">{{ preset.name }}</span>
                <span class="text-micro text-[#756F67] tabular-nums-strict">{{ preset.w }}×{{ preset.d }} m</span>
              </button>
            </div>

            <!-- 宽/深 步进 -/+ 与精确输入 -->
            <div class="mt-2 grid grid-cols-1 gap-2">
              <div class="rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] p-2.5 flex items-center gap-2">
                <span class="text-caption text-[#6E685F] w-8 shrink-0">宽</span>
                <button
                  type="button"
                  data-testid="builder-room-w-minus"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="减小房间宽度 0.05 米"
                  @click="stepRoomDimension('w', -0.05)"
                >
                  <Minus class="w-4 h-4" />
                </button>
                <input
                  ref="roomWInput"
                  :value="roomInputW"
                  data-testid="builder-room-w-input"
                  type="number"
                  inputmode="decimal"
                  min="1.5"
                  max="12"
                  step="0.05"
                  class="flex-1 min-w-0 min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825] text-center tabular-nums-strict"
                  aria-label="房间宽度（米）"
                  :disabled="writesBlocked"
                  @focus="beginFieldSession('roomSize')"
                  @input="onRoomDimensionInput('w', $event)"
                  @change="commitFocusedField('roomSize')"
                />
                <button
                  type="button"
                  data-testid="builder-room-w-plus"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="增大房间宽度 0.05 米"
                  @click="stepRoomDimension('w', 0.05)"
                >
                  <Plus class="w-4 h-4" />
                </button>
              </div>
              <div class="rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] p-2.5 flex items-center gap-2">
                <span class="text-caption text-[#6E685F] w-8 shrink-0">深</span>
                <button
                  type="button"
                  data-testid="builder-room-d-minus"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="减小房间深度 0.05 米"
                  @click="stepRoomDimension('d', -0.05)"
                >
                  <Minus class="w-4 h-4" />
                </button>
                <input
                  ref="roomDInput"
                  :value="roomInputD"
                  data-testid="builder-room-d-input"
                  type="number"
                  inputmode="decimal"
                  min="1.5"
                  max="12"
                  step="0.05"
                  class="flex-1 min-w-0 min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825] text-center tabular-nums-strict"
                  aria-label="房间深度（米）"
                  :disabled="writesBlocked"
                  @focus="beginFieldSession('roomSize')"
                  @input="onRoomDimensionInput('d', $event)"
                  @change="commitFocusedField('roomSize')"
                />
                <button
                  type="button"
                  data-testid="builder-room-d-plus"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="增大房间深度 0.05 米"
                  @click="stepRoomDimension('d', 0.05)"
                >
                  <Plus class="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                data-testid="builder-fine-toggle"
                :aria-pressed="store.spaceBuilderFine ? 'true' : 'false'"
                class="min-h-[44px] min-w-[44px] rounded-xl border border-[#E6E1D8] bg-white text-caption font-medium text-[#5E5850] px-3"
                @click="toggleFine"
              >
                {{ store.spaceBuilderFine ? '精调吸附 0.05 m' : '默认吸附 0.10 m' }}
              </button>
            </div>

            <!-- 房间命名 -->
            <label class="mt-2 block text-caption text-[#6E685F]">
              房间名称
              <input
                ref="roomNameInput"
                :value="store.spaceBuilderRoomDraft.name"
                data-testid="builder-room-name"
                type="text"
                maxlength="32"
                placeholder="例如：主卧、客厅"
                class="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825]"
                :disabled="writesBlocked"
                @focus="beginFieldSession('roomName')"
                @input="onRoomNameInput"
                @change="commitRoomName"
              />
            </label>
            <p
              v-if="roomNameError"
              data-testid="builder-room-name-error"
              role="alert"
              class="mt-1 text-caption text-[#C84B31]"
            >{{ roomNameError }}</p>

            <p
              v-if="roomErrorText"
              data-testid="builder-room-error"
              role="alert"
              class="mt-2 rounded-xl bg-[#FDECE8] border border-[#C84B31]/40 px-3 py-2 text-caption text-[#8A3A22]"
            >{{ roomErrorText }}</p>

            <p class="mt-2 text-micro text-[#756F67] leading-relaxed">
              在 3D 视口里拖动四角与墙边手柄调整房间大小；单边 1.50 m ~ 12.00 m，松手自动保存。
            </p>

            <button
              type="button"
              data-testid="builder-step1-next"
              class="mt-3 w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
              :disabled="step1SubmitDisabled"
              :aria-disabled="step1SubmitDisabled ? 'true' : undefined"
              @click="submitStep1Next"
            >
              下一步：摆家具
            </button>
          </template>

          <!-- ============ Step 2 · 摆好家具 ============ -->
          <template v-else-if="step === 2">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-caption font-semibold text-[#2B2825] truncate">
                  {{ activeRoom.name || '新房间' }} · {{ formatM(activeRoom.size.w) }} m ×
                  {{ formatM(activeRoom.size.d) }} m
                </div>
                <div data-testid="builder-step2-size-summary" class="text-micro text-[#756F67] tabular-nums-strict">
                  {{ formatRoomRuler(activeRoom.size.w, activeRoom.size.d) }}
                </div>
              </div>
              <span
                data-testid="builder-furniture-layout-source"
                class="text-micro px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#5E5850] border border-[#E6E1D8] shrink-0"
              >{{ layoutSourceLabel(activeRoom.layoutSource) }}</span>
            </div>

            <!-- 底部横向家具托盤（单行不换行、横向滚动可感知、每卡 ≥44dp） -->
            <div class="relative mt-2">
              <div
                data-testid="builder-furniture-tray"
                class="flex flex-nowrap gap-2 overflow-x-auto custom-scroll pb-1"
              >
                <button
                  v-for="tpl in templates"
                  :key="tpl.type"
                  type="button"
                  :data-testid="`builder-template-${tpl.type}`"
                  class="shrink-0 w-[88px] min-h-[88px] rounded-2xl border border-[#E6E1D8] bg-white p-2 flex flex-col items-center justify-center gap-1 disabled:opacity-40"
                  :disabled="writesBlocked"
                  @click="addFromTray(tpl.type)"
                >
                  <span class="text-caption font-medium text-[#2B2825] text-center leading-tight">{{ tpl.label }}</span>
                  <span class="text-micro text-[#756F67] tabular-nums-strict">
                    {{ formatM(tpl.size[0]) }}×{{ formatM(tpl.size[2]) }} m
                  </span>
                </button>
              </div>
              <div
                aria-hidden="true"
                class="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-white to-transparent"
              />
            </div>

            <!-- 当前房间家具列表（单选） -->
            <div class="mt-2 flex flex-col gap-2">
              <button
                v-for="fur in activeRoom.furnitures"
                :key="fur.id"
                type="button"
                :data-testid="`builder-furniture-row-${fur.id}`"
                :data-selected="activeFurniture?.id === fur.id ? 'true' : 'false'"
                class="w-full min-h-[44px] px-3 py-2.5 rounded-2xl border text-left flex items-center justify-between gap-2"
                :class="
                  activeFurniture?.id === fur.id
                    ? 'border-[#D46B43] bg-[#FBF0EB]'
                    : 'border-[#EAE5DC] bg-[#FCFBF8]'
                "
                @click="store.selectBuilderFurniture(fur.id)"
              >
                <span class="min-w-0 flex-1">
                  <span class="block text-body font-medium text-[#2B2825] truncate">{{ fur.name }}</span>
                  <span class="block text-micro text-[#756F67] tabular-nums-strict">
                    {{ formatM(fur.size[0]) }}×{{ formatM(fur.size[1]) }}×{{ formatM(fur.size[2]) }} m ·
                    {{ fur.rotationY }}° · {{ fur.compartments.length }} 格
                  </span>
                </span>
                <span
                  data-testid="builder-furniture-row-source"
                  class="text-micro px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#5E5850] border border-[#E6E1D8] shrink-0"
                >{{ layoutSourceLabel(fur.layoutSource) }}</span>
              </button>
              <p
                v-if="activeRoom.furnitures.length === 0"
                class="text-caption text-[#756F67] text-center py-2"
              >点上方模板放入第一件家具</p>
            </div>

            <!-- 选中家具操作条 -->
            <div
              v-if="activeFurniture"
              data-testid="builder-furniture-actions"
              class="mt-3 rounded-2xl border border-[#EAE5DC] bg-white p-3 flex flex-col gap-2"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-caption font-semibold text-[#2B2825] truncate">{{ activeFurniture.name }}</div>
                  <div class="text-micro text-[#756F67] tabular-nums-strict">
                    朝向 {{ activeFurniture.rotationY }}° · 位置 ({{ formatM(activeFurniture.pos[0]) }},
                    {{ formatM(activeFurniture.pos[2]) }})
                  </div>
                </div>
                <span
                  class="text-micro px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#5E5850] border border-[#E6E1D8] shrink-0"
                >{{ layoutSourceLabel(activeFurniture.layoutSource) }}</span>
              </div>

              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  data-testid="builder-rotate-left"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-[#F3F1EC] text-[#5E5850] flex items-center justify-center disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="逆时针旋转 90 度"
                  @click="rotateSelected(-90)"
                >
                  <RotateCcw class="w-4 h-4" />
                </button>
                <button
                  type="button"
                  data-testid="builder-rotate-right"
                  class="min-w-[44px] min-h-[44px] rounded-xl bg-[#F3F1EC] text-[#5E5850] flex items-center justify-center disabled:opacity-40"
                  :disabled="writesBlocked"
                  aria-label="顺时针旋转 90 度"
                  @click="rotateSelected(90)"
                >
                  <RotateCw class="w-4 h-4" />
                </button>
                <button
                  type="button"
                  data-testid="builder-manage-compartments"
                  class="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#FBF0EB] border border-[#D46B43]/40 text-caption font-medium text-[#AE4722] flex items-center gap-1 disabled:opacity-40"
                  :disabled="writesBlocked"
                  @click="goManageCompartments"
                >
                  <Layers class="w-3.5 h-3.5" />
                  管理收纳格
                </button>
                <button
                  type="button"
                  data-testid="builder-delete-furniture"
                  class="min-h-[44px] min-w-[44px] px-3 rounded-xl border text-caption font-medium disabled:opacity-40"
                  :class="
                    deleteFurnitureArmed
                      ? 'bg-[#B03720] border-[#B03720] text-white'
                      : 'bg-white border-[#E6E1D8] text-[#8A3A22]'
                  "
                  :disabled="writesBlocked"
                  @click="armDeleteFurniture"
                >
                  {{ deleteFurnitureArmed ? '确认删除' : '删除' }}
                </button>
              </div>
              <p
                v-if="deleteFurnitureArmed"
                data-testid="builder-delete-furniture-confirm-hint"
                role="note"
                class="text-caption text-[#8A3A22]"
              >
                {{
                  furnitureItemCount > 0
                    ? `将一并移除 ${furnitureItemCount} 件物品且无法恢复，请在 3 秒内再次点击确认`
                    : '请在 3 秒内再次点击确认删除这件家具'
                }}
              </p>

              <!-- 宽 / 深 / 高 微调 -->
              <div class="grid grid-cols-1 gap-1.5">
                <div
                  v-for="axis in (['w', 'h', 'd'] as const)"
                  :key="axis"
                  class="flex items-center gap-1.5"
                >
                  <span class="text-caption text-[#6E685F] w-8 shrink-0">
                    {{ axis === 'w' ? '宽' : axis === 'h' ? '高' : '深' }}
                  </span>
                  <button
                    type="button"
                    :data-testid="`builder-size-${axis}-minus`"
                    class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                    :disabled="writesBlocked"
                    :aria-label="`减小家具${axis} 0.05 米`"
                    @click="stepFurnitureSize(axis, -0.05)"
                  >
                    <Minus class="w-4 h-4" />
                  </button>
                  <input
                    :value="axis === 'w' ? sizeWInput : axis === 'h' ? sizeHInput : sizeDInput"
                    :data-testid="`builder-size-${axis}-input`"
                    type="number"
                    inputmode="decimal"
                    min="0.1"
                    max="12"
                    step="0.05"
                    class="flex-1 min-w-0 min-h-[44px] px-2 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825] text-center tabular-nums-strict"
                    :aria-label="`家具${axis === 'w' ? '宽' : axis === 'h' ? '高' : '深'}（米）`"
                    :disabled="writesBlocked"
                    @focus="beginFieldSession('furnitureSize'); activeSizeAxis = axis"
                    @blur="activeSizeAxis = null; syncFurnitureSizeInputs()"
                    @input="onFurnitureSizeInput(axis, $event)"
                    @change="commitFurnitureSizeInput(axis)"
                    @keyup.enter="commitFurnitureSizeInput(axis)"
                  />
                  <button
                    type="button"
                    :data-testid="`builder-size-${axis}-plus`"
                    class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center shrink-0 disabled:opacity-40"
                    :disabled="writesBlocked"
                    :aria-label="`增大${axis} 0.05 米`"
                    @click="stepFurnitureSize(axis, 0.05)"
                  >
                    <Plus class="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            <p
              v-if="furnitureError"
              data-testid="builder-furniture-error"
              role="alert"
              class="mt-2 rounded-xl bg-[#FDECE8] border border-[#C84B31]/40 px-3 py-2 text-caption text-[#8A3A22]"
            >{{ furnitureError }}</p>

            <button
              type="button"
              data-testid="builder-step2-next"
              class="mt-3 w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
              :disabled="writesBlocked || furnitureInputInvalid"
              :aria-disabled="writesBlocked || furnitureInputInvalid ? 'true' : undefined"
              @click="submitStep2Next"
            >
              下一步：收纳格
            </button>
          </template>

          <!-- ============ Step 3 · 增加收纳空间 ============ -->
          <template v-else>
            <!-- 完成引导卡 -->
            <div
              v-if="store.spaceBuilderComplete"
              data-testid="builder-complete-card"
              class="rounded-2xl border border-[#EAE5DC] bg-[#FCFBF8] p-4 flex flex-col gap-2"
            >
              <div class="flex items-center gap-2">
                <span class="w-8 h-8 rounded-xl bg-[#EEF5EE] text-[#3F6B42] flex items-center justify-center shrink-0">
                  <CheckCircle2 class="w-4 h-4" />
                </span>
                <h3 class="text-h2 font-semibold text-[#2B2825]">空间已搭好</h3>
              </div>
              <div class="text-caption text-[#5E5850] leading-relaxed">
                {{ activeRoom.name || '房间' }} ·
                {{ formatRoomRuler(activeRoom.size.w, activeRoom.size.d) }} ·
                {{ activeRoom.furnitures.length }} 件家具 ·
                {{ activeRoom.furnitures.reduce((sum, f) => sum + f.compartments.length, 0) }} 个收纳格
              </div>
              <button
                type="button"
                data-testid="builder-put-first-item"
                class="w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
                :disabled="store.isNetworkReadOnly"
                :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
                @click="goPutFirstItem"
              >
                去放入第一件物品
              </button>
              <button
                type="button"
                data-testid="builder-photo-ingest"
                class="w-full min-h-[48px] rounded-full bg-white border border-[#E6E1D8] text-body font-medium text-[#2B2825] disabled:opacity-50"
                :disabled="store.isNetworkReadOnly"
                :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
                @click="goPhotoIngest"
              >
                拍照入库
              </button>
              <button
                type="button"
                data-testid="builder-look-around"
                class="w-full min-h-[44px] rounded-full text-caption font-medium text-[#756F67]"
                @click="lookAround"
              >
                先看看我的空间
              </button>
            </div>

            <template v-else>
              <div class="flex flex-col gap-2">
                <p
                  v-if="activeRoom.furnitures.length === 0"
                  class="text-caption text-[#756F67] text-center py-3"
                >当前房间还没有家具，先回第 2 步放一件家具。</p>
                <div v-else class="flex flex-nowrap gap-1.5 overflow-x-auto custom-scroll pb-1">
                  <button
                    v-for="fur in activeRoom.furnitures"
                    :key="fur.id"
                    type="button"
                    :data-testid="`builder-comp-furniture-${fur.id}`"
                    class="shrink-0 min-h-[44px] min-w-[44px] px-3 rounded-xl border text-caption font-medium"
                    :class="
                      activeFurniture?.id === fur.id
                        ? 'bg-[#FBF0EB] border-[#D46B43] text-[#AE4722]'
                        : 'bg-white border-[#E6E1D8] text-[#756F67]'
                    "
                    @click="store.selectBuilderFurniture(fur.id)"
                  >
                    {{ fur.shortName }}
                  </button>
                </div>
              </div>

              <template v-if="activeFurniture">
                <div class="mt-2 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-caption font-semibold text-[#2B2825] truncate">
                      {{ activeFurniture.name }} · {{ activeFurniture.compartments.length }} 格
                    </div>
                    <div class="text-micro text-[#756F67] tabular-nums-strict">
                      {{ formatM(activeFurniture.size[0]) }}×{{ formatM(activeFurniture.size[1]) }}×{{ formatM(activeFurniture.size[2]) }} m ·
                      最多 {{ maxSlots }} 格
                    </div>
                  </div>
                  <span
                    class="text-micro px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#5E5850] border border-[#E6E1D8] shrink-0"
                  >{{ layoutSourceLabel(activeFurniture.layoutSource) }}</span>
                </div>

                <!-- 收纳格列表 -->
                <div class="mt-2 flex flex-col gap-2">
                  <div
                    v-for="(comp, idx) in orderedCompartments"
                    :key="comp.id"
                    :data-testid="`builder-compartment-row-${comp.id}`"
                    :data-selected="comp.id === selectedCompartment?.id ? 'true' : 'false'"
                    class="rounded-2xl border px-3 py-2.5 flex flex-col gap-2"
                    :class="
                      comp.id === selectedCompartment?.id
                        ? 'border-[#D46B43] bg-[#FBF0EB]/50'
                        : 'border-[#EAE5DC] bg-[#FCFBF8]'
                    "
                  >
                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        :data-testid="`builder-compartment-select-${comp.id}`"
                        class="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] text-caption font-semibold text-[#5E5850] flex items-center justify-center shrink-0"
                        :aria-label="`选中第 ${idx + 1} 格`"
                        @click="selectCompartmentRow(comp)"
                      >
                        {{ idx + 1 }}
                      </button>
                      <input
                        :value="compNameDrafts[comp.id] ?? comp.name"
                        :data-testid="`builder-compartment-name-${comp.id}`"
                        type="text"
                        :maxlength="COMPARTMENT_NAME_MAX_LENGTH"
                        class="flex-1 min-w-0 min-h-[44px] px-2.5 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825]"
                        :aria-label="`第 ${idx + 1} 格名称`"
                        :disabled="writesBlocked"
                        @focus="beginFieldSession('compartmentName', comp.id); selectCompartmentRow(comp)"
                        @input="onCompNameInput(comp, $event)"
                        @change="commitCompName(comp)"
                      />
                    </div>
                    <div class="flex items-center justify-between gap-1.5 flex-wrap">
                      <span class="text-micro text-[#756F67] tabular-nums-strict">
                        {{ formatM(comp.size[0]) }}×{{ formatM(comp.size[1]) }}×{{ formatM(comp.size[2]) }} m ·
                        {{ store.getItemsInCompartment(comp.id).length }} 件物品
                      </span>
                      <div class="flex items-center gap-1">
                        <button
                          type="button"
                          :data-testid="`builder-compartment-up-${comp.id}`"
                          class="min-w-[44px] min-h-[44px] rounded-lg bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center disabled:opacity-35"
                          :disabled="idx === 0 || writesBlocked"
                          aria-label="上移收纳格"
                          @click="moveCompartmentRow(comp, -1)"
                        >
                          <ArrowUp class="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          :data-testid="`builder-compartment-down-${comp.id}`"
                          class="min-w-[44px] min-h-[44px] rounded-lg bg-white border border-[#E6E1D8] text-[#5E5850] flex items-center justify-center disabled:opacity-35"
                          :disabled="idx === orderedCompartments.length - 1 || writesBlocked"
                          aria-label="下移收纳格"
                          @click="moveCompartmentRow(comp, 1)"
                        >
                          <ArrowDown class="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          :data-testid="`builder-compartment-delete-${comp.id}`"
                          class="min-w-[44px] min-h-[44px] px-2 rounded-lg bg-white border border-[#E6E1D8] text-[#8A3A22] flex items-center justify-center disabled:opacity-35"
                          :disabled="writesBlocked"
                          aria-label="删除收纳格"
                          @click="requestDeleteCompartment(comp)"
                        >
                          <Trash2 class="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p
                      v-if="compNameErrors[comp.id]"
                      :data-testid="`builder-compartment-name-error-${comp.id}`"
                      role="alert"
                      class="text-caption text-[#C84B31]"
                    >{{ compNameErrors[comp.id] }}</p>

                    <!-- 快捷命名胶囊（当前选中格） -->
                    <div
                      v-if="comp.id === selectedCompartment?.id"
                      class="flex flex-nowrap gap-1.5 overflow-x-auto custom-scroll pb-0.5"
                    >
                      <button
                        v-for="pill in COMPARTMENT_NAME_PILLS"
                        :key="pill"
                        type="button"
                        :data-testid="`builder-name-pill-${pill}`"
                        class="shrink-0 min-h-[44px] min-w-[44px] px-3 rounded-full border border-[#E6E1D8] bg-white text-caption font-medium text-[#5E5850] disabled:opacity-40"
                        :disabled="writesBlocked"
                        @click="applyNamePill(comp, pill)"
                      >
                        {{ pill }}
                      </button>
                    </div>
                  </div>
                </div>

                <!-- 增加 / 均分 -->
                <div class="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    data-testid="builder-add-compartment"
                    class="w-full min-h-[44px] rounded-full bg-[#2B2825] text-white text-caption font-semibold disabled:opacity-40"
                    :disabled="atSlotLimit || writesBlocked"
                    :aria-disabled="atSlotLimit || writesBlocked ? 'true' : undefined"
                    @click="addCompartmentSlot"
                  >
                    + 增加抽屉/隔层
                  </button>
                  <p
                    v-if="atSlotLimit"
                    data-testid="builder-compartment-limit"
                    class="text-micro text-[#756F67] text-center"
                  >这件家具最多放 {{ maxSlots }} 格</p>
                  <button
                    type="button"
                    data-testid="builder-equalize-compartments"
                    class="w-full min-h-[44px] rounded-full bg-white border border-[#E6E1D8] text-caption font-medium text-[#5E5850] disabled:opacity-40"
                    :disabled="writesBlocked || orderedCompartments.length === 0"
                    @click="equalizeCompartments"
                  >
                    一键均分
                  </button>
                </div>
              </template>

              <button
                type="button"
                data-testid="builder-complete"
                class="mt-3 w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
                :disabled="writesBlocked || activeRoom.furnitures.length === 0"
                :aria-disabled="writesBlocked || activeRoom.furnitures.length === 0 ? 'true' : undefined"
                @click="finishBuilder"
              >
                完成搭建
              </button>
            </template>
          </template>
        </div>
      </template>

      <!-- 删除含物品收纳格的确认层（同面板内，不新增 z 档） -->
      <div
        v-if="compDeleteTarget"
        data-testid="compartment-delete-confirm"
        role="alertdialog"
        aria-modal="true"
        class="absolute inset-0 z-[var(--z-popover)] bg-[#2B2825]/35 flex items-end md:items-center justify-center p-4"
      >
        <div class="w-full max-w-sm rounded-2xl bg-white border border-[#EAE5DC] shadow-2xl p-4 flex flex-col gap-3">
          <h3 class="text-h2 font-semibold text-[#2B2825]">删除「{{ compDeleteTarget.name }}」？</h3>
          <p class="text-caption text-[#5E5850] leading-relaxed">
            {{
              compDeleteItemCount > 0
                ? `删除后，格内 ${compDeleteItemCount} 件物品也会一并移除且无法恢复`
                : '删除后无法恢复，这一格收纳空间会被移除'
            }}
          </p>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="compartment-delete-cancel-btn"
              class="flex-1 min-h-[44px] rounded-full bg-[#F3F1EC] text-caption font-medium text-[#5E5850]"
              @click="cancelDeleteCompartment"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="compartment-delete-confirm-btn"
              class="flex-1 min-h-[44px] rounded-full bg-[#B03720] text-white text-caption font-semibold disabled:opacity-50"
              :disabled="writesBlocked"
              @click="confirmDeleteCompartment"
            >
              确认删除
            </button>
          </div>
        </div>
      </div>

      <!-- 未保存草稿确认（[data-unsaved-confirm]） -->
      <div
        v-if="store.spaceBuilderConfirmOpen"
        data-unsaved-confirm
        role="alertdialog"
        aria-modal="true"
        class="absolute inset-0 z-[var(--z-popover)] bg-[#2B2825]/35 flex items-end md:items-center justify-center p-4"
      >
        <div class="w-full max-w-sm rounded-2xl bg-white border border-[#EAE5DC] shadow-2xl p-4 flex flex-col gap-3">
          <h3 class="text-h2 font-semibold text-[#2B2825]">放弃未保存的搭建进度？</h3>
          <p class="text-caption text-[#5E5850] leading-relaxed">
            当前步骤有尚未提交的草稿，放弃后不会保存到空间里。
          </p>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-unsaved-cancel
              data-testid="builder-unsaved-cancel"
              class="flex-1 min-h-[44px] rounded-full bg-[#F3F1EC] text-caption font-medium text-[#5E5850]"
              @click="store.cancelBuilderDiscard()"
            >
              取消
            </button>
            <button
              type="button"
              data-unsaved-discard
              data-testid="builder-unsaved-discard"
              class="flex-1 min-h-[44px] rounded-full bg-[#B03720] text-white text-caption font-semibold"
              @click="store.discardBuilderDraft()"
            >
              放弃
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>

  <!-- 收起态悬浮条（保留既有 data-testid 契约） -->
  <div
    v-if="store.spaceEditOpen && store.spaceEditMinimized"
    data-testid="space-edit-minimized-bar"
    class="fixed inset-x-3 bottom-3 z-[var(--z-task)] flex items-center gap-2 rounded-2xl bg-[#2B2825]/95 text-white px-3 py-2.5 shadow-2xl"
  >
    <Move3d class="w-4 h-4 text-[#E9A17F] shrink-0" />
    <div class="min-w-0 flex-1">
      <div class="text-caption font-medium truncate">搭空间 · 在 3D 视口继续操作</div>
      <div v-if="activeFurniture" class="text-micro text-white/65 tabular-nums-strict">
        {{ activeFurniture.rotationY }}° · ({{ formatM(activeFurniture.pos[0]) }},
        {{ formatM(activeFurniture.pos[2]) }})
      </div>
    </div>
    <button
      v-if="activeFurniture"
      type="button"
      data-testid="space-edit-min-rotate"
      class="min-w-[44px] min-h-[44px] px-2 rounded-lg bg-white/10 text-white text-micro font-medium flex items-center gap-1 shrink-0 disabled:opacity-40"
      :disabled="writesBlocked"
      :aria-disabled="writesBlocked ? 'true' : undefined"
      @click="store.builderRotateFurniture(activeFurniture.id, 90)"
    >
      <RotateCw class="w-3.5 h-3.5" />90°
    </button>
    <button
      type="button"
      data-testid="space-edit-expand"
      class="min-w-[44px] min-h-[44px] px-2.5 rounded-lg bg-[#D46B43] text-white text-micro font-semibold shrink-0"
      :disabled="writesBlocked"
      :aria-disabled="writesBlocked ? 'true' : undefined"
      @click="store.setSpaceEditorMinimized(false)"
    >展开</button>
    <button
      type="button"
      data-testid="space-edit-done"
      class="min-w-[44px] min-h-[44px] px-2.5 rounded-lg bg-white/10 text-white text-micro font-medium shrink-0"
      @click="onCloseClick"
    >完成</button>
  </div>

  <!-- 键盘上方 48dp sticky 保存条（AC-ST-06 / issue #41 R4）：会话由聚焦输入登记（beginFieldSession） -->
  <KeyboardBar v-if="store.overlayTask === 'spaceEdit'" />
</template>
