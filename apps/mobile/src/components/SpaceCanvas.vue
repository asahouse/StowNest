<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { RotateCcw, ScanEye } from 'lucide-vue-next';
import { SpaceViewportEngine } from '@/engine/SpaceViewportEngine';
import { reportFrontendError, reportRenderMetrics } from '@/services/telemetry';
import { useSpaceStore } from '@/stores/useSpaceStore';
import type { ProjectedPin } from '@/types/spatial';

const store = useSpaceStore();
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const pins = ref<ProjectedPin[]>([]);

let engine: SpaceViewportEngine | null = null;
let resizeObserver: ResizeObserver | null = null;

function syncEngine(): void {
  if (!engine) return;
  engine.syncState({
    room: store.activeRoom,
    items: store.activeItems,
    focusedMode: store.focusedMode,
    selectedFurnitureId: store.selectedFurnitureId,
    selectedCompartmentId: store.selectedCompartmentId,
    lens: store.lens,
    xray: store.xray
  });
}

onMounted(() => {
  if (!canvasRef.value || !stageRef.value) return;
  engine = new SpaceViewportEngine(canvasRef.value, stageRef.value, {
    onSelectFurniture: (furnitureId, compartmentId) => {
      store.focusFurniture(furnitureId, compartmentId);
    },
    onPinsUpdated: (nextPins) => {
      pins.value = nextPins;
    },
    onRenderMetrics: (sample) => {
      reportRenderMetrics(sample);
    },
    onWebGlError: (reason) => {
      reportFrontendError('webgl', reason);
    }
  });
  syncEngine();

  resizeObserver = new ResizeObserver(() => {
    engine?.handleResize();
  });
  resizeObserver.observe(stageRef.value);
});

watch(
  () => [
    store.activeHouseholdId,
    store.activeRoomId,
    store.focusedMode,
    store.selectedFurnitureId,
    store.selectedCompartmentId,
    store.lens,
    store.xray,
    store.activeItems.length
  ],
  () => {
    syncEngine();
  }
);

onUnmounted(() => {
  resizeObserver?.disconnect();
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
  <div ref="stageRef" class="absolute inset-0 z-10">
    <canvas
      ref="canvasRef"
      class="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
    />

    <!-- 复用 Pin 节点，通过 transform 定位避免每帧 innerHTML 重建 -->
    <div class="absolute inset-0 pointer-events-none overflow-hidden">
      <div
        v-for="pin in pins"
        :key="pin.furnitureId"
        class="absolute top-0 left-0 pointer-events-auto cursor-pointer z-15 transition-opacity duration-200"
        :style="{
          transform: `translate3d(${pin.x}px, ${pin.y}px, 0) translate(-50%, -100%)`
        }"
        @click.stop="store.focusFurniture(pin.furnitureId)"
      >
        <div
          class="px-2.5 py-1 rounded-xl bg-white/95 backdrop-blur border flex items-center gap-1.5 whitespace-nowrap"
          :class="pin.isSelected ? 'border-[#D46B43]/60 shadow-lg' : 'border-[#E6E1D8] shadow-sm'"
        >
          <span
            class="w-1.5 h-1.5 rounded-full shrink-0"
            :class="{ 'amber-pulse': store.lens === 'expiry' && pin.expiringCount > 0 }"
            :style="{ background: pin.dotColor }"
          />
          <div class="leading-tight">
            <div class="text-[11px] font-semibold text-[#2B2825]">{{ pin.shortName }}</div>
            <div class="text-[9.5px] text-[#756F67]">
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
    <div class="absolute right-4 bottom-4 md:right-6 md:bottom-5 z-20 flex items-center gap-2 pointer-events-auto">
      <button
        type="button"
        class="glass-pill hover:bg-white px-3 py-2 rounded-xl text-xs font-medium text-[#2B2825] flex items-center gap-1.5 transition"
        :class="{ 'ring-2 ring-[#D46B43] text-[#D46B43]': store.xray }"
        title="切换轻透视模式"
        @click="toggleXray"
      >
        <ScanEye class="w-3.5 h-3.5" :class="store.xray ? 'text-[#D46B43]' : 'text-[#756F67]'" />
        <span class="hidden sm:inline">轻透视</span>
      </button>
      <button
        type="button"
        class="glass-pill hover:bg-white p-2 rounded-xl text-[#756F67] hover:text-[#2B2825] transition"
        title="重置建筑视角"
        @click="resetCamera"
      >
        <RotateCcw class="w-3.5 h-3.5" />
      </button>
    </div>
  </div>
</template>
