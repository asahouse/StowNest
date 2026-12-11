<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { ArrowRight } from 'lucide-vue-next';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();
let timer: number | null = null;

function dismiss(): void {
  if (timer) {
    window.clearTimeout(timer);
    timer = null;
  }
  store.splashVisible = false;
}

function scheduleAutoDismiss(): void {
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    store.splashVisible = false;
  }, 2300);
}

watch(
  () => store.splashVisible,
  (visible) => {
    if (visible) {
      scheduleAutoDismiss();
    }
  }
);

onMounted(() => {
  if (store.splashVisible) {
    scheduleAutoDismiss();
  }
});

onUnmounted(() => {
  if (timer) window.clearTimeout(timer);
});
</script>

<template>
  <div
    data-testid="splash-overlay"
    data-splash
    class="fixed inset-0 z-[var(--z-blocker)] studio-grid flex flex-col items-center justify-center px-6 transition-all duration-500"
    :class="
      store.splashVisible
        ? 'opacity-100 scale-100'
        : 'opacity-0 scale-[1.03] pointer-events-none'
    "
  >
    <div class="flex flex-col items-center text-center max-w-xs">
      <div class="cube-float mb-6 relative">
        <svg width="92" height="92" viewBox="0 0 92 92" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M46 10L78 28.5V65.5L46 84L14 65.5V28.5L46 10Z" fill="#FAF7F2" stroke="#D1C9BC" stroke-width="1.5"/>
          <path d="M46 10L78 28.5L46 47L14 28.5L46 10Z" fill="#EFEAE0"/>
          <path d="M46 47L78 28.5V65.5L46 84V47Z" fill="#DFC49D"/>
          <path d="M14 28.5L46 47V84L14 65.5V28.5Z" fill="#EFE8DC"/>
          <path d="M46 54L68 41.5V53.5L46 66V54Z" fill="#D46B43"/>
          <path d="M35 47.5L46 54V66L35 59.5V47.5Z" fill="#B95631"/>
          <path d="M46 41L68 41.5L46 54L35 47.5L46 41Z" fill="#E68A66"/>
          <line x1="54" y1="53" x2="60" y2="49.5" stroke="#FFF7F2" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </div>

      <h1 class="text-display font-semibold tracking-wider text-[#2B2825]">屋企 3D</h1>
      <p class="text-caption text-[#756F67] mt-2 tracking-wide">
        日式暖木空间收纳 · 把家的每一格装进掌心
      </p>

      <div
        data-testid="splash-progress"
        class="w-40 h-1 bg-[#E5DFD5] rounded-full overflow-hidden mt-7"
      >
        <div
          v-if="store.splashVisible"
          class="h-full bg-[#D46B43] rounded-full splash-progress-fill"
        />
      </div>

      <button
        type="button"
        data-testid="splash-enter-btn"
        class="mt-6 px-6 py-2.5 rounded-full bg-[#2B2825] hover:bg-[#D46B43] text-white text-caption font-medium tracking-wide shadow-md transition flex items-center gap-2"
        @click="dismiss"
      >
        <span>进入我的屋企</span>
        <ArrowRight class="w-3.5 h-3.5" />
      </button>
      <span
        data-testid="splash-caption"
        class="text-micro text-[#A49E95] mt-3"
      >
        {{ store.households.length > 0
          ? `${store.sortedRooms.map((r) => r.name).join(' · ')} · 已同步 ${store.activeHousehold.members.length} 位家庭成员`
          : '登录后同步家人的每一格收纳' }}
      </span>
    </div>
  </div>
</template>
