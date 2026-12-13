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
import type { ProjectedPin } from '@/types/spatial';

const store = useSpaceStore();
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const pins = ref<ProjectedPin[]>([]);
const webglDegraded = ref(false);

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
  engine.syncState({
    room: store.activeRoom,
    items: store.activeItems,
    focusedMode: store.focusedMode,
    selectedFurnitureId: store.selectedFurnitureId,
    selectedCompartmentId: store.selectedCompartmentId,
    lens: store.lens,
    xray: store.xray,
    editMode: store.spaceEditOpen,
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
      onFurnitureDragEnd: (furnitureId, pos) => {
        void store.commitFurnitureDrag(furnitureId, pos);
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
      v-if="webglDegraded"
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
