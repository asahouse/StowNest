<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RotateCcw, ScanEye } from 'lucide-vue-next';
import illuWebglFallback from '@/assets/illustrations/illu-webgl-fallback.svg';
import { SpaceViewportEngine } from '@/engine/SpaceViewportEngine';
import {
  clampAnchor,
  overflowAnchor,
  pinLimitForViewport,
  pinMaxWidthForViewport,
  selectVisiblePins,
  sortPinsByPriority,
  type PinRectLike
} from '@/engine/pinLayout';
import { reportFrontendError, reportRenderMetrics } from '@/services/telemetry';
import { useSpaceStore } from '@/stores/useSpaceStore';
import {
  builderReadOnlyHint,
  checkFurniturePlacement,
  placementViolationMessage,
  snapRoomDimension
} from '@/engine/spaceBuilder';
import { dismissBuilderCoach, isBuilderCoachDismissed } from '@/services/builderCoach';
import type { ProjectedPin } from '@/types/spatial';

const store = useSpaceStore();
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const pins = ref<ProjectedPin[]>([]);
const webglDegraded = ref(false);

// ---------------------------------------------------------------------------
// 「搭空间」3D 交互叠加层：Step 1 房间手柄 / 实时标尺 / Step 2 拖拽 ghost / Step 3 高亮
// ---------------------------------------------------------------------------
const handlePoints = ref<
  Array<{
    id: string;
    kind: 'corner' | 'edge';
    x: number;
    y: number;
    sx: number;
    sz: number;
    label: string;
  }>
>([]);
const draggingHandleId = ref<string | null>(null);
let handleDrag: {
  id: string;
  kind: 'corner' | 'edge';
  sx: number;
  sz: number;
  pointerId: number;
  startW: number;
  startD: number;
  startFloor: { x: number; z: number } | null;
} | null = null;
const dragGhost = ref<{ legal: boolean; text: string } | null>(null);

const HANDLE_DEFS = [
  { id: 'corner-nw', kind: 'corner' as const, sx: -1, sz: -1, label: '左上角手柄' },
  { id: 'corner-ne', kind: 'corner' as const, sx: 1, sz: -1, label: '右上角手柄' },
  { id: 'corner-sw', kind: 'corner' as const, sx: -1, sz: 1, label: '左下角手柄' },
  { id: 'corner-se', kind: 'corner' as const, sx: 1, sz: 1, label: '右下角手柄' },
  { id: 'edge-n', kind: 'edge' as const, sx: 0, sz: -1, label: '北墙边手柄' },
  { id: 'edge-s', kind: 'edge' as const, sx: 0, sz: 1, label: '南墙边手柄' },
  { id: 'edge-w', kind: 'edge' as const, sx: -1, sz: 0, label: '西墙边手柄' },
  { id: 'edge-e', kind: 'edge' as const, sx: 1, sz: 0, label: '东墙边手柄' }
];

const builderStep1Active = computed(
  () =>
    store.overlayTask === 'spaceEdit' &&
    store.spaceBuilderStep === 1 &&
    !store.spaceBuilderAdvanced &&
    store.hasActiveHousehold &&
    !webglDegraded.value &&
    !keyboardOpen.value
);

function updateHandlePoints(): void {
  if (!engine || !builderStep1Active.value) {
    if (handlePoints.value.length) handlePoints.value = [];
    return;
  }
  const draft = store.spaceBuilderRoomDraft;
  const pts: typeof handlePoints.value = [];
  for (const def of HANDLE_DEFS) {
    const wx = (def.sx * draft.w) / 2;
    const wz = (def.sz * draft.d) / 2;
    const projected = engine.projectWorldPoint(wx, 0.02, wz);
    if (!projected) continue;
    pts.push({
      id: def.id,
      kind: def.kind,
      x: projected.x,
      y: projected.y,
      sx: def.sx,
      sz: def.sz,
      label: def.label
    });
  }
  handlePoints.value = pts;
}

function detachRoomHandleListeners(): void {
  window.removeEventListener('pointermove', onRoomHandlePointerMove);
  window.removeEventListener('pointerup', onRoomHandlePointerUp);
  window.removeEventListener('pointercancel', onRoomHandlePointerUp);
}

function onRoomHandlePointerDown(
  event: PointerEvent,
  handle: { id: string; kind: 'corner' | 'edge'; sx: number; sz: number }
): void {
  if (store.spaceEditBusy || store.spaceBuilderWritesBlocked) return;
  // 已有手柄在拖拽（第二指）：忽略新指针，保持原手势
  if (handleDrag) return;
  event.preventDefault();
  event.stopPropagation();
  const floor = engine?.clientToFloor(event.clientX, event.clientY) ?? null;
  engine?.setCameraLocked(true);
  const draft = store.spaceBuilderRoomDraft;
  handleDrag = {
    id: handle.id,
    kind: handle.kind,
    sx: handle.sx,
    sz: handle.sz,
    pointerId: event.pointerId,
    startW: draft.w,
    startD: draft.d,
    startFloor: floor
  };
  draggingHandleId.value = handle.id;
  window.addEventListener('pointermove', onRoomHandlePointerMove);
  window.addEventListener('pointerup', onRoomHandlePointerUp);
  window.addEventListener('pointercancel', onRoomHandlePointerUp);
}

function onRoomHandlePointerMove(event: PointerEvent): void {
  const drag = handleDrag;
  if (!drag || !engine || !drag.startFloor) return;
  if (event.pointerId !== drag.pointerId) return;
  const now = engine.clientToFloor(event.clientX, event.clientY);
  if (!now) return;
  const dxWorld = now.x - drag.startFloor.x;
  const dzWorld = now.z - drag.startFloor.z;
  const fine = store.spaceBuilderFine;
  let w = drag.startW;
  let d = drag.startD;
  if (drag.sx !== 0) w = snapRoomDimension(drag.startW + dxWorld * drag.sx * 2, fine);
  if (drag.sz !== 0) d = snapRoomDimension(drag.startD + dzWorld * drag.sz * 2, fine);
  const current = store.spaceBuilderRoomDraft;
  if (w === current.w && d === current.d) return;
  // 阻断非法缩小（家具出界）时保持上一合法草稿；实时标尺同帧派生自草稿
  store.updateRoomDraft({ w, d }, { source: 'drag' });
  updateHandlePoints();
}

function onRoomHandlePointerUp(event?: PointerEvent): void {
  const activeDrag = handleDrag;
  if (activeDrag && event && event.pointerId !== activeDrag.pointerId) return;
  detachRoomHandleListeners();
  const drag = handleDrag;
  handleDrag = null;
  draggingHandleId.value = null;
  engine?.setCameraLocked(false);
  updateHandlePoints();
  if (!drag) return;
  const draft = store.spaceBuilderRoomDraft;
  const changed = draft.w !== drag.startW || draft.d !== drag.startD;
  if (changed && draft.roomId) {
    // 一次拖拽手势最多 1 次 PATCH（松手提交，AC-RM-08）
    void store.commitRoomDraft();
  }
}

// 一次性 coach（不自动弹任务层）
const coachTick = ref(0);
const coachVisible = computed(() => {
  void coachTick.value;
  if (store.overlayTask !== 'none') return false;
  if (!store.canEditSpace) return false;
  const household = store.activeHousehold;
  if (!household.householdId) return false;
  const hasGap =
    household.rooms.length === 0 || (store.activeRoom?.furnitures.length ?? 0) === 0;
  if (!hasGap) return false;
  return !isBuilderCoachDismissed(household.householdId, store.currentUser.userId);
});

function dismissCoach(): void {
  dismissBuilderCoach(store.activeHousehold.householdId, store.currentUser.userId);
  coachTick.value += 1;
}

const showNoHouseholdCard = computed(
  () => store.authState !== 'unauthenticated' && store.households.length === 0
);
const showNoRoomCard = computed(
  () =>
    !showNoHouseholdCard.value &&
    store.households.length > 0 &&
    store.activeHousehold.rooms.length === 0
);
/** E0-A / E0-B 空态引导卡是否显示（任务层关闭时） */
const showEmptyStateCard = computed(
  () => store.overlayTask === 'none' && (showNoHouseholdCard.value || showNoRoomCard.value)
);
/**
 * 360dp 短屏避让（AC-ENT-04 / AC-UX-08）：coach 与 E0-A/E0-B 空态卡同时出现时走同列堆叠
 * （coach 在上、卡片在下，文档流排布 + 紧凑内距），关闭按钮与空态卡矩形恒不相交；
 * 空态卡单独出现时保持原居中位置，E0-C（仅 coach）位置/尺寸完全不变（不影响 golden 06）。
 */
const stackCoachWithCard = computed(() => coachVisible.value && showEmptyStateCard.value);

// ---------------------------------------------------------------------------
// 3D 标签与任务层的互斥（issue #41 §4.4 / A4 / A8 / A9 / D4）
// ---------------------------------------------------------------------------

/** 正在编辑的那件家具（由编辑目标的 compartmentId 反查），用于「编辑态 Pin 单例」 */
const editingFurnitureId = computed<string | null>(() => {
  if (store.overlayTask !== 'itemEdit' || !store.itemLifecycleTargetId) return null;
  const item = store.activeItems.find((it) => it.id === store.itemLifecycleTargetId);
  if (!item) return null;
  return store.locatePathForCompartment(item.compartmentId)?.furniture.id ?? null;
});

/**
 * expanded 时必须保留的「上下文目标」（issue #41 C4 / R2）：
 * S0 expanded 后 canvas 只剩 96px，必须仍能看到被选中/正在编辑的那一件（高亮），
 * 否则用户会失去「我看的是哪个柜子」的锚点。
 */
const expandedTargetFurnitureId = computed<string | null>(
  () => editingFurnitureId.value ?? store.selectedFurnitureId ?? null
);

/**
 * 键盘态（issue #41 §1.6 / B 组 `html[data-kb="open"]`，D4）：
 * 用 DOM 属性观察而不是 import B 组的 `keyboardInset`——
 *  - 这条依赖是**单向**的：`data-kb` 是 B 组写进 `<html>` 的公开契约，D 组只读；
 *  - 不会把「键盘服务」打进主 chunk，也不会在 #49 尚未合入的基线上 import 失败；
 *  - 键盘收起时属性整个摘掉（B 组口径），这里也就自然回到 `false`。
 */
const keyboardOpen = ref(false);
let keyboardObserver: MutationObserver | null = null;

/**
 * Pin 层的四种形态（§4.4 + C4/R2 + D4）：
 * - `hidden`：搜索/扫描/批量入库/家庭管理/键盘态 → Pin 全隐（不是 opacity:0）
 * - `editingOnly`：物品编辑卡片 → 只留被编辑那一件（D4 的「唯一例外」）
 * - `selectedOnly`：面板 expanded 且存在选中/编辑目标 → 只留目标并高亮（R2 例外）
 * - `all`：常规 / 空间编辑（空间编辑是 .25 低亮不可点，由 pinsDimmed 控制，A9）
 */
const pinMode = computed<'all' | 'editingOnly' | 'selectedOnly' | 'hidden'>(() => {
  const task = store.overlayTask;
  if (task === 'itemEdit') return 'editingOnly';
  if (task !== 'none' && task !== 'spaceEdit') return 'hidden';
  if (keyboardOpen.value) return 'hidden';
  if (store.sheetSnap === 'expanded') return expandedTargetFurnitureId.value ? 'selectedOnly' : 'hidden';
  return 'all';
});

/** 常规态可点；任务层打开（含空间编辑）一律不可点，防误触 */
const pinsInteractive = computed(() => store.overlayTask === 'none' && !keyboardOpen.value);
/** 空间编辑例外：保留 Pin 但 .25 低亮（需看到家具名做定位） */
const pinsDimmed = computed(() => store.overlayTask === 'spaceEdit');

/** 编辑态 Pin：2px 赤陶外描边 + 阴影（§4.4.1，验收看 outline-width ≥ 2） */
const editingPinStyle = {
  outline: '2px solid var(--terracotta)',
  outlineOffset: '1px',
  boxShadow: '0 4px 12px rgba(43,40,37,.18)'
} as const;

function pinState(pin: ProjectedPin): 'editing' | 'selected' | 'idle' {
  if (pin.furnitureId === editingFurnitureId.value) return 'editing';
  return pin.isSelected ? 'selected' : 'idle';
}

/** 编辑态或 expanded 上下文目标：2px 赤陶描边（R2 的「高亮」，验收看 outline-width ≥ 2） */
function isPinHighlighted(pin: ProjectedPin): boolean {
  if (pin.furnitureId === editingFurnitureId.value) return true;
  return pinMode.value === 'selectedOnly' && pin.furnitureId === expandedTargetFurnitureId.value;
}

function shortPinName(name: string): string {
  return name.length > 6 ? `${name.slice(0, 6)}…` : name;
}

function pinAriaLabel(pin: ProjectedPin): string {
  const parts = [`${pin.shortName}`, `${pin.itemCount} 件`];
  if (pin.expiringCount > 0) parts.push(`${pin.expiringCount} 件临期`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// D1 / D2 / D3 / D8：Pin 抽稀、稳定排序、+N 聚合、宽度上限
// ---------------------------------------------------------------------------

const pinLayerRef = ref<HTMLElement | null>(null);
/** 舞台尺寸（`ResizeObserver` 更新）：`+N` 芯片锚点的夹取范围 */
const stageSize = ref<{ width: number; height: number }>({ width: 0, height: 0 });
/**
 * **视口**宽度（D1 的「S0 视口 <390」与 D8 的「按视口档」都以它为准）：
 * 舞台在桌面分栏里只有一半宽，用舞台宽会把 1440 桌面机误判成 S1。初值取 `innerWidth`，
 * 之后只由 window resize 更新（`ResizeObserver` 只负责 stageSize）。
 */
const viewportWidth = ref<number>(typeof window === 'undefined' ? 360 : window.innerWidth);

const pinLimit = computed(() => pinLimitForViewport(viewportWidth.value || 360));
const pinMaxWidth = computed(() => pinMaxWidthForViewport(viewportWidth.value || 360));

/** 全量 Pin 按优先级**稳定排序**（D2）；`all` 模式下才是候选，其余模式只看单个目标 */
const orderedPins = computed<ProjectedPin[]>(() => sortPinsByPriority(pins.value));

/** DOM 实测后才知道的「上限 / 间距被挤掉」的 Pin id（每帧重算，顺序确定） */
const hiddenPinIds = ref<string[]>([]);
const hiddenPinSet = computed(() => new Set(hiddenPinIds.value));
/** 其中「因实测间距 <8px 被挤掉」的个数（D1 的证据面：可见数少于上限时必须能由它解释） */
const gapDropCount = ref(0);
/** 文本被省略的 Pin id（D6：给了 title / aria-label 与点击展开入口） */
const truncatedPinIds = ref<string[]>([]);
const truncatedPinSet = computed(() => new Set(truncatedPinIds.value));

const singleTargetPin = computed<ProjectedPin | null>(() => {
  if (pinMode.value === 'editingOnly') {
    return pins.value.find((pin) => pin.furnitureId === editingFurnitureId.value) ?? null;
  }
  if (pinMode.value === 'selectedOnly') {
    return pins.value.find((pin) => pin.furnitureId === expandedTargetFurnitureId.value) ?? null;
  }
  return null;
});

/**
 * 进入渲染的候选（包含被隐藏的：它们以 `visibility:hidden` 留在 DOM 里，
 * 因为**只有量过真实矩形**才能保证 Pin 两两 ≥8px；从 DOM 移除就再也量不到了）。
 */
const candidatePins = computed<ProjectedPin[]>(() => {
  if (pinMode.value === 'hidden') return [];
  if (pinMode.value === 'all') return orderedPins.value;
  return singleTargetPin.value ? [singleTargetPin.value] : [];
});

const renderedPins = computed<ProjectedPin[]>(() =>
  candidatePins.value.filter((pin) => !hiddenPinSet.value.has(pin.furnitureId))
);

/** 被聚合的 Pin（D3）：上限溢出的 + 间距挤掉的，统一按优先级排序（面板列举顺序稳定） */
const aggregatedPins = computed<ProjectedPin[]>(() => {
  if (pinMode.value !== 'all') return [];
  return orderedPins.value.filter((pin) => hiddenPinSet.value.has(pin.furnitureId));
});

const overflowChip = computed(() => {
  if (pinMode.value !== 'all' || aggregatedPins.value.length === 0) return null;
  const anchor = overflowAnchor(aggregatedPins.value);
  if (!anchor) return null;
  return clampAnchor(anchor, {
    width: stageSize.value.width || 360,
    height: stageSize.value.height || 640
  });
});

const overflowOpen = ref(false);

function openOverflow(): void {
  if (aggregatedPins.value.length === 0) return;
  overflowOpen.value = true;
}

function closeOverflow(): void {
  overflowOpen.value = false;
}

function focusAggregatedPin(pin: ProjectedPin): void {
  overflowOpen.value = false;
  if (!pinsInteractive.value) return;
  store.focusFurniture(pin.furnitureId);
}

function onPinClick(pin: ProjectedPin): void {
  if (!pinsInteractive.value) return;
  store.focusFurniture(pin.furnitureId);
}

/**
 * 一次「量 + 定」：量所有候选 Pin 的真实矩形 → 按优先级贪心保留间距 ≥8px 的那些 →
 * 把被上限 / 间距挤掉的写进 `hiddenPinIds`（渲染时隐藏，计入 `+N`）。同时量文本省略态。
 *
 * 用 rAF 而不是 `nextTick`：pins 每帧都在变，合并到下一帧只量一次；`watch(flush:'post')`
 * 保证量的时候 DOM 已经是这一帧候选的形态。
 */
let measureFrame = 0;

function measurePins(): void {
  const layer = pinLayerRef.value;
  if (!layer) return;
  const nodes = Array.from(layer.querySelectorAll<HTMLElement>('[data-pin]'));
  const rects = new Map<string, PinRectLike>();
  for (const node of nodes) {
    const id = node.dataset.pin;
    if (!id) continue;
    rects.set(id, node.getBoundingClientRect());
  }

  if (pinMode.value === 'all') {
    const { hidden, reasons } = selectVisiblePins(orderedPins.value, pinLimit.value, (pin) =>
      rects.get(pin.furnitureId) ?? null
    );
    const next = hidden.map((pin) => pin.furnitureId);
    if (next.join('|') !== hiddenPinIds.value.join('|')) hiddenPinIds.value = next;
    const nextGapDrops = reasons.filter((reason) => reason === 'gap').length;
    if (nextGapDrops !== gapDropCount.value) gapDropCount.value = nextGapDrops;
  } else if (hiddenPinIds.value.length > 0) {
    hiddenPinIds.value = [];
    gapDropCount.value = 0;
  }

  const truncated: string[] = [];
  for (const node of nodes) {
    const label = node.querySelector<HTMLElement>('[data-pin-label]');
    const id = node.dataset.pin;
    if (!label || !id) continue;
    if (label.scrollWidth - label.clientWidth > 1) truncated.push(id);
  }
  if (truncated.join('|') !== truncatedPinIds.value.join('|')) truncatedPinIds.value = truncated;
}

function scheduleMeasure(): void {
  if (typeof requestAnimationFrame !== 'function') {
    measurePins();
    return;
  }
  if (measureFrame) cancelAnimationFrame(measureFrame);
  measureFrame = requestAnimationFrame(() => {
    measureFrame = 0;
    measurePins();
  });
}

watch([candidatePins, pinMode], scheduleMeasure, { flush: 'post' });

// Pin 形态一旦离开 `all`（面板/任务/键盘/编辑），`+N` 面板必须同帧收起（D4）
watch(pinMode, (mode) => {
  if (mode !== 'all') overflowOpen.value = false;
});
watch(keyboardOpen, (open) => {
  if (open) overflowOpen.value = false;
});

function onWindowResize(): void {
  viewportWidth.value = window.innerWidth;
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (!overflowOpen.value) return;
  overflowOpen.value = false;
}
function onDocumentPointerDown(event: PointerEvent): void {
  if (!overflowOpen.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (pinLayerRef.value?.contains(target)) return;
  overflowOpen.value = false;
}

let engine: SpaceViewportEngine | null = null;
let resizeObserver: ResizeObserver | null = null;

/**
 * E2E 只读探针开关：`vite dev`（含 CI 的 golden job）或显式 VITE_E2E_HOOKS=true 时启用，
 * 生产构建默认关闭（import.meta.env.DEV 为 false 且未设 VITE_E2E_HOOKS）。
 */
const E2E_VIEWPORT_PROBE_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === 'true';

function exposeViewportProbe(target: SpaceViewportEngine | null): void {
  if (!E2E_VIEWPORT_PROBE_ENABLED) return;
  const host = window as unknown as { __STOWNEST_VIEWPORT__?: SpaceViewportEngine | null };
  if (target) {
    // 只读探针：给 tests/e2e 的 SpaceShellPage.waitForViewportIdle 读取 isIdle()/getMotionSnapshot()，
    // 用于替代定长等待。**禁止**在产品代码里读取它来驱动任何行为（它只是 Debug 观察面）。
    host.__STOWNEST_VIEWPORT__ = target;
  } else {
    delete host.__STOWNEST_VIEWPORT__;
  }
}

function syncEngine(): void {
  if (!engine) return;
  // E0-A/E0-B（无屋企/无房间）且不在 Step 1 新房间草稿预览时：不渲染任何假房间，只留点阵背景（P1-2）
  const roomForEngine =
    store.spaceBuilderPreviewRoom ??
    (store.hasActiveHousehold && store.activeHousehold.rooms.length > 0 ? store.activeRoom : null);
  if (!roomForEngine || !roomForEngine.id) {
    engine.clearRoom();
    handlePoints.value = [];
    dragGhost.value = null;
    return;
  }
  engine.syncState({
    room: roomForEngine,
    items: store.activeItems,
    focusedMode: store.focusedMode,
    selectedFurnitureId: store.selectedFurnitureId,
    selectedCompartmentId: store.selectedCompartmentId,
    lens: store.lens,
    xray: store.xray,
    // Step 1 只允许房间手柄拖拽（手柄是 DOM 叠加层），不允许误拖家具；
    // 高级编辑二级页保持既有可拖拽行为。
    editMode:
      store.spaceEditOpen &&
      !store.spaceBuilderWritesBlocked &&
      (store.spaceBuilderAdvanced || store.spaceBuilderStep !== 1),
    emphasisFurnitureId: editingFurnitureId.value ?? expandedTargetFurnitureId.value
  });
}

onMounted(() => {
  if (!canvasRef.value || !stageRef.value) return;
  try {
    engine = new SpaceViewportEngine(canvasRef.value, stageRef.value, {
      onSelectFurniture: (furnitureId, compartmentId) => {
        if (store.spaceEditOpen) {
          store.selectFurnitureForEdit(furnitureId);
          return;
        }
        store.focusFurniture(furnitureId, compartmentId);
      },
      onFurnitureDragStart: (furnitureId) => {
        store.selectFurnitureForEdit(furnitureId);
      },
      onFurnitureDragMove: (furnitureId, pos) => {
        if (store.overlayTask !== 'spaceEdit' || store.spaceBuilderStep !== 2) return;
        const room = store.activeRoom;
        const fur = room.furnitures.find((f) => f.id === furnitureId);
        if (!fur) return;
        const check = checkFurniturePlacement(
          { pos, size: fur.size, rotationY: fur.rotationY },
          { roomSize: room.size, furnitures: room.furnitures, ignoreId: furnitureId }
        );
        dragGhost.value = {
          legal: check.legal,
          text: check.legal ? '可放置' : placementViolationMessage(check)
        };
      },
      onFurnitureDragEnd: (furnitureId, pos) => {
        if (store.overlayTask === 'spaceEdit' && store.spaceBuilderStep === 2) {
          void store.builderCommitFurnitureDrag(furnitureId, pos).then((ok) => {
            dragGhost.value = null;
            // 非法落点：回弹到上一合法值（重建几何，无幽灵位置）
            if (!ok) engine?.forceRebuild();
          });
          return;
        }
        dragGhost.value = null;
        void store.commitFurnitureDrag(furnitureId, pos).then((ok) => {
          if (!ok) engine?.forceRebuild();
        });
      },
      onFurnitureDragCancel: () => {
        // 第二指 / pointercancel 中断：清掉 ghost 提示条（不留残影）
        dragGhost.value = null;
      },
      onProjectionFrame: () => {
        updateHandlePoints();
      },
      onPinsUpdated: (nextPins) => {
        pins.value = nextPins;
      },
      onRenderMetrics: (sample) => {
        reportRenderMetrics(sample);
      },
      onWebGlError: (errorKind, reason) => {
        webglDegraded.value = true;
        reportFrontendError(errorKind || 'WEBGL_CONTEXT_LOST', reason);
      },
      onWebGlRestored: () => {
        webglDegraded.value = false;
      }
    });
    syncEngine();
    exposeViewportProbe(engine);
  } catch (err) {
    webglDegraded.value = true;
    reportFrontendError('WEBGL_CONTEXT_LOST', err instanceof Error ? err.message : 'WebGL init failed');
  }

  stageSize.value = {
    width: stageRef.value.clientWidth,
    height: stageRef.value.clientHeight
  };
  viewportWidth.value = window.innerWidth;

  resizeObserver = new ResizeObserver(() => {
    if (stageRef.value) {
      stageSize.value = {
        width: stageRef.value.clientWidth,
        height: stageRef.value.clientHeight
      };
    }
    engine?.handleResize();
  });
  resizeObserver.observe(stageRef.value);

  // 键盘态（B 组把 `html[data-kb="open"]` 当公开契约，见本文件顶部注释）
  keyboardOpen.value = document.documentElement.dataset.kb === 'open';
  if (typeof MutationObserver !== 'undefined') {
    keyboardObserver = new MutationObserver(() => {
      keyboardOpen.value = document.documentElement.dataset.kb === 'open';
    });
    keyboardObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-kb']
    });
  }

  window.addEventListener('keydown', onWindowKeydown);
  window.addEventListener('resize', onWindowResize);
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
});

watch(
  () => [
    store.activeHouseholdId,
    store.activeHousehold.snapshotVersion,
    store.activeRoomId,
    store.activeRoom.furnitures.map((f) => `${f.id}:${f.pos.join(',')}:${f.rotationY}:${f.compartments.length}`).join('|'),
    store.focusedMode,
    store.selectedFurnitureId,
    store.selectedCompartmentId,
    store.lens,
    store.xray,
    store.spaceEditOpen,
    store.spaceBuilderWritesBlocked,
    store.spaceBuilderStep,
    store.spaceBuilderAdvanced,
    store.spaceBuilderRoomDraft.w,
    store.spaceBuilderRoomDraft.d,
    store.spaceBuilderRoomDraft.roomId,
    store.selectedCompartmentId,
    // A8/D4：编辑卡片开合会改变「必须有标签」的那一件（emphasisFurnitureId），
    // 不在这张依赖表里就不会触发 syncEngine，编辑态 Pin 会晚一帧甚至一直不出现。
    store.overlayTask,
    store.itemLifecycleTargetId,
    store.activeItems.length,
    store.activeItems.map((i) => `${i.id}:${i.version}:${i.expireAt ?? ''}:${i.seasonal}`).join('|')
  ],
  () => {
    syncEngine();
  }
);

onUnmounted(() => {
  detachRoomHandleListeners();
  if (handleDrag) {
    handleDrag = null;
    draggingHandleId.value = null;
    engine?.setCameraLocked(false);
  }
  resizeObserver?.disconnect();
  keyboardObserver?.disconnect();
  keyboardObserver = null;
  window.removeEventListener('keydown', onWindowKeydown);
  window.removeEventListener('resize', onWindowResize);
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  if (measureFrame) cancelAnimationFrame(measureFrame);
  exposeViewportProbe(null);
  engine?.dispose();
  engine = null;
});

function toggleXray(): void {
  store.xray = !store.xray;
  store.showToast(store.xray ? '已开启轻透视模式，可查看柜内轮廓' : '已切换回暖木实体质感');
}

function resetCamera(): void {
  if (store.focusedMode) {
    engine?.resetCamera(true);
  } else {
    store.returnToRoomOverview();
    engine?.resetCamera(false);
  }
}
</script>

<template>
  <div
    ref="stageRef"
    data-scene-viewport
    class="z-[var(--z-scene)]"
    :class="store.statusRows.length > 0 ? 'relative flex-1 min-h-0 w-full' : 'absolute inset-0'"
  >
    <canvas
      ref="canvasRef"
      data-testid="space-canvas"
      class="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
    />

    <!-- WebGL 上下文异常或恢复期间的温和降级提示 -->
    <div
      v-if="webglDegraded && store.overlayTask !== 'spaceEdit'"
      class="absolute inset-x-4 top-20 md:top-24 mx-auto max-w-sm z-[var(--z-hint)] pointer-events-auto rounded-2xl bg-white/95 border border-[#E6E1D8] shadow-lg p-3.5 flex items-center gap-3"
    >
      <img
        :src="illuWebglFallback"
        alt="3D 视图恢复中"
        class="w-16 h-12 object-contain rounded-lg shrink-0"
      />
      <div class="min-w-0">
        <div class="text-caption font-semibold text-[#2B2825]">3D 视图正在恢复，可在下方清单继续操作</div>
        <div class="text-caption text-[#756F67] mt-0.5">查找、拿走与放回功能依然完整可用</div>
      </div>
    </div>


    <!-- 「搭空间」WebGL 降级：2D 表单单据（Step 1/2/3 仍可在面板里完成并落库） -->
    <div
      v-if="webglDegraded && store.overlayTask === 'spaceEdit'"
      data-testid="space-builder-2d-fallback"
      role="status"
      class="absolute inset-x-4 top-20 md:top-24 mx-auto max-w-sm z-[var(--z-hint)] pointer-events-auto rounded-2xl bg-white/95 border border-[#E6E1D8] shadow-lg p-3"
    >
      <div class="text-caption font-semibold text-[#2B2825]">3D 视图恢复中，已切换为 2D 表单</div>
      <div class="text-caption text-[#756F67] mt-0.5 leading-relaxed">
        仍可在下方面板完成房间尺寸、摆家具与收纳格设置；3D 拖拽与房间手柄暂不可用
      </div>
    </div>

    <!-- 一次性 coach（不自动弹任务层；关闭写本地标记）+ E0-A/E0-B 空态引导卡（同列堆叠避让） -->
    <div
      v-if="coachVisible || showEmptyStateCard"
      data-testid="builder-top-stack"
      class="absolute inset-0 z-[var(--z-hint)] px-4 flex flex-col items-center pointer-events-none"
      :class="stackCoachWithCard && store.statusRows.length === 0 ? 'pt-[70px]' : ''"
    >
      <!-- 一次性 coach：单独出现时保持原位置（top-20/md:top-24）；与空态卡同时出现时上移并紧凑化 -->
      <div
        v-if="coachVisible"
        data-testid="space-builder-coach"
        class="relative w-full max-w-sm rounded-2xl bg-white/95 border border-[#E6E1D8] shadow-lg flex items-start gap-2 pointer-events-auto"
        :class="
          stackCoachWithCard
            ? 'p-2 gap-1.5'
            : 'mt-20 md:mt-24 mx-auto p-3'
        "
      >
        <div class="min-w-0 flex-1">
          <div class="text-caption font-semibold text-[#2B2825]">用「搭空间」三步搭出你的家</div>
          <div class="text-micro text-[#756F67] mt-0.5 leading-relaxed">拉房间 → 摆家具 → 增加收纳格</div>
          <button
            type="button"
            data-testid="space-builder-coach-start"
            class="px-4 rounded-full bg-[#D46B43] text-white text-caption font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
            :class="stackCoachWithCard ? 'mt-1.5 min-h-[44px]' : 'mt-2 min-h-[44px]'"
            :disabled="store.isNetworkReadOnly"
            :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
            @click="store.openSpaceEditor()"
          >
            开始搭空间
          </button>
        </div>
        <button
          type="button"
          data-testid="space-builder-coach-dismiss"
          class="min-w-[44px] min-h-[44px] rounded-xl bg-[#F3F1EC] text-[#5E5850] text-caption flex items-center justify-center shrink-0"
          aria-label="关闭搭空间引导"
          @click="dismissCoach"
        >
          ×
        </button>
      </div>

      <!-- E0-A 无屋企 / E0-B 有屋企无房间：空态引导卡（不新增 z 层；单独出现时垂直居中，与 coach 同现时卡片紧随其下） -->
      <div
        v-if="showEmptyStateCard"
        class="w-full max-w-xs pointer-events-auto"
        :class="stackCoachWithCard ? 'mt-2' : 'my-auto'"
      >
        <div
          v-if="showNoHouseholdCard"
          data-testid="empty-household-card"
          class="w-full rounded-2xl bg-white/95 border border-[#E6E1D8] shadow-lg flex flex-col items-center pointer-events-auto text-center"
          :class="stackCoachWithCard ? 'p-2.5 gap-1' : 'p-4 gap-2'"
        >
          <h2 class="text-h2 font-semibold text-[#2B2825]">还没有你的屋企</h2>
          <p class="text-caption text-[#756F67]">先建一个家，再搭出房间与柜子</p>
          <div
            class="w-full"
            :class="stackCoachWithCard ? 'flex items-stretch gap-1.5' : 'flex flex-col gap-2'"
          >
            <button
              type="button"
              data-testid="space-builder-start"
              class="rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
              :class="stackCoachWithCard ? 'flex-1 min-h-[48px] px-1.5' : 'mt-1 w-full min-h-[48px]'"
              :disabled="store.isNetworkReadOnly"
              :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
              @click="store.openSpaceEditor(0)"
            >
              新建屋企并开始搭空间
            </button>
            <button
              type="button"
              data-testid="builder-join-household"
              class="min-h-[44px] rounded-full bg-white border border-[#E6E1D8] text-caption font-medium text-[#5E5850] disabled:opacity-50"
              :class="stackCoachWithCard ? 'flex-1 px-1.5' : 'w-full'"
              :disabled="store.isNetworkReadOnly"
              @click="store.showToast('请使用主理人分享的邀请码，在登录页的「加入屋企」入口完成加入')"
            >
              输入邀请码加入屋企
            </button>
          </div>
        </div>
        <div
          v-else-if="showNoRoomCard"
          data-testid="empty-household-no-room"
          class="w-full rounded-2xl bg-white/95 border border-[#E6E1D8] shadow-lg flex flex-col items-center pointer-events-auto text-center"
          :class="stackCoachWithCard ? 'p-2.5 gap-1' : 'p-4 gap-2'"
        >
          <h2 class="text-h2 font-semibold text-[#2B2825]">这个家还是空的</h2>
          <p class="text-caption text-[#756F67]">拉出第一个房间大小，放进柜子就能开始收纳</p>
          <div
            class="w-full"
            :class="stackCoachWithCard ? 'flex items-stretch gap-1.5' : 'flex flex-col gap-2'"
          >
            <button
              type="button"
              data-testid="space-builder-start"
              class="rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
              :class="stackCoachWithCard ? 'flex-1 min-h-[48px] px-1.5' : 'mt-1 w-full min-h-[48px]'"
              :disabled="!store.canEditSpace || store.isNetworkReadOnly"
              :aria-disabled="!store.canEditSpace || store.isNetworkReadOnly ? 'true' : undefined"
              @click="store.openSpaceEditor(1)"
            >
              开始搭空间
            </button>
            <button
              v-if="store.canEditSpace"
              type="button"
              data-testid="builder-load-demo"
              class="min-h-[44px] rounded-full bg-white border border-[#E6E1D8] text-caption font-medium text-[#5E5850] disabled:opacity-50"
              :class="stackCoachWithCard ? 'flex-1 px-1.5' : 'w-full'"
              :disabled="store.spaceEditBusy || store.isNetworkReadOnly || store.spaceBuilderDemoBusy"
              @click="store.loadDemoHousehold()"
            >
              一键加载示例家
            </button>
          </div>
          <p v-if="!store.canEditSpace" class="text-caption text-[#827B72]">
            {{ builderReadOnlyHint(store.activeHousehold.myRole) }}
          </p>
        </div>
      </div>
    </div>

    <!-- Step 1：4 角点 + 4 墙边手柄（命中盒 44×44dp，视觉小），拖拽锁相机 -->
    <div
      v-if="builderStep1Active"
      data-testid="builder-room-handles"
      class="absolute inset-0 pointer-events-none"
    >
      <button
        v-for="h in handlePoints"
        :key="h.id"
        type="button"
        :data-room-handle="h.kind"
        :data-room-handle-id="h.id"
        class="absolute w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center pointer-events-auto touch-none disabled:opacity-40"
        :style="{ left: `${h.x}px`, top: `${h.y}px`, transform: 'translate(-50%, -50%)' }"
        :disabled="store.spaceEditBusy || store.spaceBuilderWritesBlocked"
        :aria-label="h.label"
        @pointerdown="onRoomHandlePointerDown($event, h)"
      >
        <span
          v-if="h.kind === 'corner'"
          class="rounded-full border-2 border-white transition-all"
          :class="draggingHandleId === h.id ? 'w-[22px] h-[22px] bg-[#D46B43]' : 'w-[18px] h-[18px] bg-[#2B2825]'"
        />
        <span
          v-else
          class="w-[28px] h-[10px] rounded-full transition-colors"
          :class="draggingHandleId === h.id ? 'bg-[#D46B43]' : 'bg-[#2B2825]'"
        />
      </button>
    </div>

    <!-- Step 1 实时标尺（3D 视口内；与面板标尺同帧派生自草稿） -->
    <div
      v-if="store.overlayTask === 'spaceEdit' && store.spaceBuilderStep === 1 && !webglDegraded"
      data-testid="room-ruler-3d"
      class="absolute left-1/2 -translate-x-1/2 top-20 md:top-24 z-[var(--z-hint)] rounded-full bg-white/95 border border-[#E6E1D8] px-3 py-1 text-label font-semibold text-[#2B2825] tabular-nums-strict pointer-events-none"
    >
      {{ store.spaceBuilderRuler }}
    </div>

    <!-- Step 2 拖拽 ghost 合法性反馈（合法绿 / 非法红 #C84B31） -->
    <div
      v-if="dragGhost"
      data-testid="builder-ghost-preview"
      :data-ghost-legal="dragGhost.legal ? 'true' : 'false'"
      role="status"
      class="absolute left-1/2 -translate-x-1/2 bottom-20 z-[var(--z-hint)] rounded-full px-3 py-1.5 text-caption font-medium pointer-events-none border"
      :class="
        dragGhost.legal
          ? 'bg-[#EEF5EE] text-[#3F6B42] border-[#3F6B42]/40'
          : 'bg-[#FDECE8] text-[#C84B31] border-[#C84B31]/50'
      "
    >
      {{ dragGhost.legal ? '可放置' : dragGhost.text }}
    </div>

    <!-- Step 3 3D 高亮当前收纳格（同一时刻仅 1 个 data-highlighted-compartment） -->
    <div
      v-if="store.overlayTask === 'spaceEdit' && store.spaceBuilderStep === 3 && store.selectedCompartmentId && !webglDegraded"
      :data-highlighted-compartment="store.selectedCompartmentId"
      data-testid="builder-highlighted-compartment"
      class="absolute left-1/2 -translate-x-1/2 top-20 md:top-24 z-[var(--z-hint)] rounded-full bg-[#D46B43] text-white px-3 py-1 text-caption font-medium pointer-events-none"
    >
      当前收纳格高亮
    </div>

    <!-- 复用 Pin 节点，通过 transform 定位避免每帧 innerHTML 重建。
         D1：候选 ≤ 3（S0 <390 为 ≤2）；因间距不足被挤掉的以 visibility:hidden 留在 DOM 里，
         只用来量矩形（`[data-pin]:visible` 不会把它们算进去）。 -->
    <div
      ref="pinLayerRef"
      data-pin-layer
      :data-pin-mode="pinMode"
      :data-pin-limit="pinLimit"
      :data-pin-count="renderedPins.length"
      :data-pin-overflow-count="aggregatedPins.length"
      :data-pin-gap-drops="gapDropCount"
      :data-pin-hidden-ids="hiddenPinIds.join(',')"
      :data-pin-max-w="pinMaxWidth"
      class="absolute inset-0 pointer-events-none overflow-hidden"
    >
      <div
        v-for="pin in candidatePins"
        :key="pin.furnitureId"
        :data-testid="`pin-${pin.furnitureId}`"
        :data-pin="pin.furnitureId"
        :data-state="pinState(pin)"
        :data-pin-truncated="truncatedPinSet.has(pin.furnitureId) ? 'true' : undefined"
        :data-pin-hidden="hiddenPinSet.has(pin.furnitureId) ? 'true' : undefined"
        :aria-hidden="hiddenPinSet.has(pin.furnitureId) ? 'true' : undefined"
        :title="pinAriaLabel(pin)"
        :aria-label="pinAriaLabel(pin)"
        class="absolute top-0 left-0 cursor-pointer z-[var(--z-pin)] transition-opacity duration-200"
        :class="pinsInteractive ? 'pointer-events-auto' : 'pointer-events-none'"
        :style="{
          transform: `translate3d(${pin.x}px, ${pin.y}px, 0) translate(-50%, -100%)`,
          maxWidth: 'var(--pin-max-w)',
          opacity: pinsDimmed ? 0.25 : 1,
          visibility: hiddenPinSet.has(pin.furnitureId) ? 'hidden' : 'visible',
          ...(isPinHighlighted(pin) ? editingPinStyle : {})
        }"
        @click.stop="onPinClick(pin)"
      >
        <!-- 编辑态 Pin（§4.4.1）：只显示短名 ≤ 6 字，不显示件数/临期，避免与卡片文字重影 -->
        <div
          v-if="pin.furnitureId === editingFurnitureId"
          class="px-2.5 py-1 rounded-xl bg-white/95 backdrop-blur border border-[#D46B43]/60 shadow-lg flex items-center gap-1.5"
        >
          <span class="w-1.5 h-1.5 rounded-full shrink-0 bg-[#D46B43]" />
          <div
            data-pin-label
            class="leading-tight text-caption font-semibold text-[#2B2825] min-w-0 truncate"
          >
            {{ shortPinName(pin.shortName) }}
          </div>
        </div>
        <div
          v-else
          class="px-2.5 py-1 rounded-xl bg-white/95 backdrop-blur border flex items-center gap-1.5"
          :class="pin.isSelected ? 'border-[#D46B43]/60 shadow-lg' : 'border-[#E6E1D8] shadow-sm'"
        >
          <span
            class="w-1.5 h-1.5 rounded-full shrink-0"
            :class="{ 'amber-pulse': store.lens === 'expiry' && pin.expiringCount > 0 }"
            :style="{ background: pin.dotColor }"
          />
          <div class="leading-tight min-w-0">
            <div data-pin-label class="text-caption font-semibold text-[#2B2825] truncate">{{ pin.shortName }}</div>
            <div class="text-micro text-[#756F67] truncate">
              {{ pin.itemCount }} 件{{ pin.expiringCount > 0 ? ` · ${pin.expiringCount} 临期` : '' }}
            </div>
          </div>
        </div>
        <div
          class="w-[1.5px] h-4 mx-auto"
          :style="{ background: `linear-gradient(to bottom, ${pin.dotColor}, transparent)` }"
        />
        <div
          class="w-[7px] h-[7px] rounded-full border-2 border-white -mt-[3px] mx-auto"
          :style="{ background: pin.dotColor, boxShadow: '0 0 0 3px rgba(212,107,67,0.22)' }"
        />
      </div>

      <!-- D3：溢出聚合芯片（44×44 热区，视觉是 32×24 胶囊），点开列出被聚合的家具 -->
      <button
        v-if="overflowChip"
        type="button"
        data-testid="pin-overflow-chip"
        :data-overflow-count="aggregatedPins.length"
        :aria-label="`还有 ${aggregatedPins.length} 个家具标签，点开查看`"
        :aria-expanded="overflowOpen ? 'true' : 'false'"
        class="absolute top-0 left-0 w-11 h-11 flex items-center justify-center pointer-events-auto z-[var(--z-pin)]"
        :style="{
          transform: `translate3d(${overflowChip.x}px, ${overflowChip.y}px, 0) translate(-50%, -50%)`
        }"
        @click.stop="openOverflow"
      >
        <span
          class="min-w-7 h-6 px-1.5 rounded-full bg-white/95 backdrop-blur border border-[#D46B43]/50 shadow-sm text-micro font-semibold text-[#AE4722] flex items-center justify-center tabular-nums-strict"
        >
          +{{ aggregatedPins.length }}
        </span>
      </button>

      <!-- 被聚合项的展开面板（D3）：每行 ≥44dp，长名字 truncate 但整行仍可点（D6） -->
      <div
        v-if="overflowOpen && aggregatedPins.length > 0"
        data-testid="pin-overflow-panel"
        role="dialog"
        aria-label="被聚合的家具标签"
        class="absolute left-1/2 -translate-x-1/2 top-14 z-[var(--z-popover)] w-[min(18rem,calc(100%-2rem))] max-h-[60%] overflow-y-auto custom-scroll sheet-card rounded-2xl p-1.5 pointer-events-auto shadow-xl"
        @click.stop
      >
        <p class="px-2.5 pt-1.5 pb-1 text-micro text-[#756F67]">
          还有 {{ aggregatedPins.length }} 个家具标签被收在这里
        </p>
        <button
          v-for="item in aggregatedPins"
          :key="item.furnitureId"
          type="button"
          :data-testid="`pin-overflow-item-${item.furnitureId}`"
          class="w-full min-h-[44px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 hover:bg-[#FAF8F4] transition"
          @click.stop="focusAggregatedPin(item)"
        >
          <span class="text-caption font-medium text-[#2B2825] truncate">{{ item.shortName }}</span>
          <span class="text-micro text-[#756F67] shrink-0 tabular-nums-strict">
            {{ item.itemCount }} 件{{ item.expiringCount > 0 ? ` · ${item.expiringCount} 临期` : '' }}
          </span>
        </button>
      </div>
    </div>

    <!-- 右下角轻透视 / 重置视角按钮 -->
    <div class="absolute right-4 bottom-4 md:right-6 md:bottom-5 z-[var(--z-chrome)] flex items-center gap-2 pointer-events-auto">
      <button
        type="button"
        data-testid="xray-toggle-btn"
        class="glass-pill hover:bg-white px-3 py-2 rounded-xl text-caption font-medium text-[#2B2825] flex items-center gap-1.5 transition"
        :class="{ 'ring-2 ring-[#D46B43] text-[#AE4722]': store.xray }"
        title="切换轻透视模式"
        @click="toggleXray"
      >
        <ScanEye class="w-3.5 h-3.5" :class="store.xray ? 'text-[#AE4722]' : 'text-[#756F67]'" />
        <span class="hidden sm:inline">轻透视</span>
      </button>
      <button
        type="button"
        data-testid="camera-reset-btn"
        class="glass-pill hover:bg-white p-2 rounded-xl text-[#756F67] hover:text-[#2B2825] transition"
        title="重置建筑视角"
        @click="resetCamera"
      >
        <RotateCcw class="w-3.5 h-3.5" />
      </button>
    </div>
  </div>
</template>
