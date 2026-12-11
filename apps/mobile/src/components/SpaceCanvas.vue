<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RotateCcw, ScanEye } from 'lucide-vue-next';
import illuWebglFallback from '@/assets/illustrations/illu-webgl-fallback.svg';
import { SpaceViewportEngine } from '@/engine/SpaceViewportEngine';
import { reportFrontendError, reportRenderMetrics } from '@/services/telemetry';
import { useSpaceStore } from '@/stores/useSpaceStore';
import type { ProjectedPin } from '@/types/spatial';

const store = useSpaceStore();
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const pins = ref<ProjectedPin[]>([]);
const webglDegraded = ref(false);

// ---------------------------------------------------------------------------
// 3D 标签与任务层的互斥（issue #41 §4.4 / A4 / A8 / A9）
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
 * Pin 层的四种形态（§4.4 + C4/R2）：
 * - `hidden`：搜索/扫描/批量入库/家庭管理 → Pin 全隐（opacity:0 不行，要 display:none）
 * - `editingOnly`：物品编辑卡片 → 只留被编辑那一件
 * - `selectedOnly`：面板 expanded 且存在选中/编辑目标 → 只留目标并高亮（R2 例外）
 * - `all`：常规 / 空间编辑（空间编辑是 .25 低亮不可点，由 pinsDimmed 控制）
 */
const pinMode = computed<'all' | 'editingOnly' | 'selectedOnly' | 'hidden'>(() => {
  const task = store.overlayTask;
  if (task === 'itemEdit') return 'editingOnly';
  if (task !== 'none' && task !== 'spaceEdit') return 'hidden';
  if (store.sheetSnap === 'expanded') return expandedTargetFurnitureId.value ? 'selectedOnly' : 'hidden';
  return 'all';
});

const renderedPins = computed<ProjectedPin[]>(() => {
  if (pinMode.value === 'all') return pins.value;
  if (pinMode.value === 'hidden') return [];
  const targetId =
    pinMode.value === 'editingOnly' ? editingFurnitureId.value : expandedTargetFurnitureId.value;
  const target = pins.value.find((pin) => pin.furnitureId === targetId);
  return target ? [target] : [];
});

/** 编辑态或 expanded 上下文目标：2px 赤陶描边（R2 的「高亮」） */
function isPinHighlighted(pin: ProjectedPin): boolean {
  if (pin.furnitureId === editingFurnitureId.value) return true;
  return pinMode.value === 'selectedOnly' && pin.furnitureId === expandedTargetFurnitureId.value;
}

/** 常规态可点；任务层打开（含空间编辑）一律不可点，防误触 */
const pinsInteractive = computed(() => store.overlayTask === 'none');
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

function shortPinName(name: string): string {
  return name.length > 6 ? `${name.slice(0, 6)}…` : name;
}

function onPinClick(pin: ProjectedPin): void {
  if (!pinsInteractive.value) return;
  store.focusFurniture(pin.furnitureId);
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
    editMode: store.spaceEditOpen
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

  resizeObserver = new ResizeObserver(() => {
    engine?.handleResize();
  });
  resizeObserver.observe(stageRef.value);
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
    store.activeItems.length,
    store.activeItems.map((i) => `${i.id}:${i.version}:${i.expireAt ?? ''}:${i.seasonal}`).join('|')
  ],
  () => {
    syncEngine();
  }
);

onUnmounted(() => {
  resizeObserver?.disconnect();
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
    :class="store.connectionBanner ? 'relative flex-1 min-h-0 w-full' : 'absolute inset-0'"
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

    <!-- 复用 Pin 节点，通过 transform 定位避免每帧 innerHTML 重建 -->
    <div class="absolute inset-0 pointer-events-none overflow-hidden">
      <div
        v-for="pin in renderedPins"
        :key="pin.furnitureId"
        :data-testid="`pin-${pin.furnitureId}`"
        :data-pin="pin.furnitureId"
        :data-state="pinState(pin)"
        class="absolute top-0 left-0 cursor-pointer z-[var(--z-pin)] transition-opacity duration-200"
        :class="pinsInteractive ? 'pointer-events-auto' : 'pointer-events-none'"
        :style="{
          transform: `translate3d(${pin.x}px, ${pin.y}px, 0) translate(-50%, -100%)`,
          opacity: pinsDimmed ? 0.25 : 1,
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
          <div class="leading-tight text-caption font-semibold text-[#2B2825] max-w-[120px] truncate">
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
          <div class="leading-tight max-w-[120px]">
            <div class="text-caption font-semibold text-[#2B2825] truncate">{{ pin.shortName }}</div>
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
