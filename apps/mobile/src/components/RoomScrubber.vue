<script setup lang="ts">
import { computed, ref } from 'vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();
const trackRef = ref<HTMLElement | null>(null);
const dragging = ref(false);
const dragTop = ref<number | null>(null);

const TRACK_MIN_TOP = 6;
const TRACK_MAX_TOP = 176;

const stopPositions = computed<number[]>(() => {
  const count = store.sortedRooms.length;
  if (count <= 1) return [TRACK_MIN_TOP];
  return store.sortedRooms.map((_, idx) =>
    Math.round(TRACK_MIN_TOP + ((TRACK_MAX_TOP - TRACK_MIN_TOP) * idx) / (count - 1))
  );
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
  const clamped = Math.max(TRACK_MIN_TOP, Math.min(TRACK_MAX_TOP, rawY));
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
  return Math.max(TRACK_MIN_TOP, Math.min(TRACK_MAX_TOP, resisted));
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
  <div class="absolute left-3 md:left-4 top-1/2 -translate-y-1/2 z-20 flex items-center gap-1 pointer-events-auto">
    <div
      ref="trackRef"
      class="relative w-10 h-[236px] rounded-full bg-white/85 backdrop-blur-md border border-[#E6E1D8] shadow-[0_10px_28px_rgba(43,40,37,0.08)] touch-none select-none cursor-ns-resize flex flex-col items-center justify-between py-4"
      title="上下拖动或点击切换房间区间"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div class="absolute inset-x-0 top-5 bottom-5 flex flex-col justify-between items-center pointer-events-none opacity-45">
        <span class="w-2.5 h-[1px] bg-[#8E877D]" />
        <span class="w-1.5 h-[1px] bg-[#B7B0A4]" />
        <span class="w-1.5 h-[1px] bg-[#B7B0A4]" />
        <span class="w-2.5 h-[1px] bg-[#8E877D]" />
        <span class="w-1.5 h-[1px] bg-[#B7B0A4]" />
        <span class="w-1.5 h-[1px] bg-[#B7B0A4]" />
        <span class="w-2.5 h-[1px] bg-[#8E877D]" />
      </div>

      <div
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
    <div class="flex flex-col justify-between items-center h-[232px] py-1 select-none">
      <button
        v-for="room in store.sortedRooms"
        :key="room.id"
        type="button"
        class="vertical-text px-1.5 py-2 rounded-xl text-[11px] transition flex items-center justify-center"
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
