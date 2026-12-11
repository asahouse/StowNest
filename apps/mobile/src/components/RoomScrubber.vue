<script setup lang="ts">
import { computed, ref } from 'vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();
const trackRef = ref<HTMLElement | null>(null);
const dragging = ref(false);
const dragTop = ref<number | null>(null);

const TRACK_MIN_TOP = 6;

const trackHeight = computed<number>(() => {
  const n = store.sortedRooms.length;
  if (n <= 2) return 168;
  if (n === 3) return 236;
  return Math.min(300, 60 + 58 * n);
});

const trackMaxTop = computed<number>(() => Math.max(TRACK_MIN_TOP, trackHeight.value - 60));

const stopPositions = computed<number[]>(() => {
  const count = store.sortedRooms.length;
  if (count <= 1) return [TRACK_MIN_TOP];
  return store.sortedRooms.map((_, idx) =>
    Math.round(TRACK_MIN_TOP + ((trackMaxTop.value - TRACK_MIN_TOP) * idx) / (count - 1))
  );
});

const dynamicTicks = computed<Array<{ id: string; major: boolean }>>(() => {
  const n = Math.max(1, store.sortedRooms.length);
  const list: Array<{ id: string; major: boolean }> = [];
  for (let i = 0; i < n; i++) {
    list.push({ id: `major-${i}`, major: true });
    if (i < n - 1) {
      list.push({ id: `minor-${i}-a`, major: false });
      list.push({ id: `minor-${i}-b`, major: false });
    }
  }
  return list;
});

const activeRoomIdx = computed<number>(() => {
  const idx = store.sortedRooms.findIndex((r) => r.id === store.activeRoomId);
  return idx >= 0 ? idx : 0;
});

const thumbTop = computed<number>(() => {
  if (dragTop.value !== null) return dragTop.value;
  return stopPositions.value[activeRoomIdx.value] ?? TRACK_MIN_TOP;
});

function applyResistanceCurve(rawY: number): number {
  const clamped = Math.max(TRACK_MIN_TOP, Math.min(trackMaxTop.value, rawY));
  let nearest = stopPositions.value[0] ?? TRACK_MIN_TOP;
  let minDist = Infinity;
  for (const sp of stopPositions.value) {
    const d = Math.abs(clamped - sp);
    if (d < minDist) {
      minDist = d;
      nearest = sp;
    }
  }
  const resisted = nearest + (clamped - nearest) * 0.58;
  return Math.max(TRACK_MIN_TOP, Math.min(trackMaxTop.value, resisted));
}

function handleMove(clientY: number): void {
  const track = trackRef.value;
  if (!track) return;
  const rect = track.getBoundingClientRect();
  const rawTop = clientY - rect.top - 26;
  dragTop.value = applyResistanceCurve(rawTop);

  let bestIdx = 0;
  let minDist = Infinity;
  stopPositions.value.forEach((sp, idx) => {
    const d = Math.abs(rawTop - sp);
    if (d < minDist) {
      minDist = d;
      bestIdx = idx;
    }
  });
  const targetRoom = store.sortedRooms[bestIdx];
  if (targetRoom && targetRoom.id !== store.activeRoomId) {
    store.switchRoom(targetRoom.id, true);
  }
}

function onPointerDown(e: PointerEvent): void {
  e.stopPropagation();
  dragging.value = true;
  trackRef.value?.setPointerCapture(e.pointerId);
  handleMove(e.clientY);
}

function onPointerMove(e: PointerEvent): void {
  if (!dragging.value) return;
  e.stopPropagation();
  handleMove(e.clientY);
}

function onPointerUp(e: PointerEvent): void {
  if (!dragging.value) return;
  e.stopPropagation();
  dragging.value = false;
  dragTop.value = null;
}

function onLabelClick(roomId: string): void {
  if (store.focusedMode && roomId === store.activeRoomId) {
    store.returnToRoomOverview();
  } else {
    store.switchRoom(roomId);
  }
}
</script>

<template>
  <div
    data-testid="floor-nav"
    data-floor-nav
    class="absolute left-3 md:left-4 top-1/2 -translate-y-1/2 z-[var(--z-chrome)] flex items-center gap-1 transition-all duration-200"
    :class="
      store.overlayTask !== 'none'
        ? 'invisible opacity-0 -translate-x-3 pointer-events-none'
        : store.sheetSnap === 'expanded'
          ? 'opacity-0 -translate-x-3 pointer-events-none md:opacity-100 md:translate-x-0 md:pointer-events-auto'
          : 'opacity-100 translate-x-0 pointer-events-auto'
    "
    :aria-hidden="store.overlayTask !== 'none' ? 'true' : undefined"
  >
    <div
      ref="trackRef"
      data-testid="room-scrubber-track"
      class="relative w-10 rounded-full bg-white/85 backdrop-blur-md border border-[#E6E1D8] shadow-[0_10px_28px_rgba(43,40,37,0.08)] touch-none select-none cursor-ns-resize flex flex-col items-center justify-between py-4"
      :style="{ height: `${trackHeight}px` }"
      title="上下拖动或点击切换房间区间"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div class="absolute inset-x-0 top-5 bottom-5 flex flex-col justify-between items-center pointer-events-none opacity-45">
        <span
          v-for="tick in dynamicTicks"
          :key="tick.id"
          :class="tick.major ? 'w-2.5 h-[1px] bg-[#8E877D]' : 'w-1.5 h-[1px] bg-[#B7B0A4]'"
        />
      </div>

      <div
        data-testid="room-scrubber-thumb"
        class="absolute left-1 w-[30px] h-[52px] rounded-full flex flex-col items-center justify-center gap-[3px] pointer-events-none"
        :class="
          dragging
            ? 'bg-[#D46B43] shadow-[0_6px_18px_rgba(212,107,67,0.38)]'
            : 'bg-[#2B2825] shadow-[0_4px_12px_rgba(43,40,37,0.25)] transition-[top,background-color] duration-300'
        "
        :style="{ top: `${thumbTop}px` }"
      >
        <span class="w-3 h-[1.5px] rounded-full bg-white/70" />
        <span class="w-3 h-[1.5px] rounded-full bg-white/70" />
        <span class="w-3 h-[1.5px] rounded-full bg-white/70" />
      </div>
    </div>

    <!-- 无箭头直排竖写标签，聚焦时当前房间反色黑底「返回XX」 -->
    <div
      class="flex flex-col justify-between items-center py-1 select-none"
      :style="{ height: `${Math.max(160, trackHeight - 4)}px` }"
    >
      <button
        v-for="room in store.sortedRooms"
        :key="room.id"
        :data-testid="`room-label-${room.id}`"
        type="button"
        class="vertical-text px-1.5 py-2 rounded-xl text-caption transition flex items-center justify-center"
        :class="
          room.id === store.activeRoomId && store.focusedMode
            ? 'bg-[#1C1B19] text-white font-semibold shadow-md py-2.5'
            : room.id === store.activeRoomId
              ? 'glass-pill text-[#2B2825] font-semibold'
              : 'text-[#8C857B] hover:text-[#2B2825] font-medium'
        "
        @click.stop="onLabelClick(room.id)"
      >
        <span>{{
          room.id === store.activeRoomId && store.focusedMode
            ? `返回${room.name}`
            : room.name
        }}</span>
      </button>
    </div>
  </div>
</template>
