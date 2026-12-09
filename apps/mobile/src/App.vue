<script setup lang="ts">
import { onMounted } from 'vue';
import SplashScreen from '@/components/SplashScreen.vue';
import TopOverlayBar from '@/components/TopOverlayBar.vue';
import RoomScrubber from '@/components/RoomScrubber.vue';
import SpaceCanvas from '@/components/SpaceCanvas.vue';
import BottomSheetPanel from '@/components/BottomSheetPanel.vue';
import PhotoScanModal from '@/components/PhotoScanModal.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();

onMounted(() => {
  void store.bootstrap();
});

function handleViewportBackgroundClick(): void {
  store.alertPopoverOpen = false;
}
</script>

<template>
  <div
    class="flex flex-col md:flex-row h-full w-full overflow-hidden bg-[#F3F1EC]"
    @click="handleViewportBackgroundClick"
  >
    <SplashScreen />

    <!-- 主 3D 建筑视口（随移动端底部 Sheet 高度动态伸缩） -->
    <div class="relative flex-1 min-h-[18vh] md:h-full studio-grid overflow-hidden flex flex-col">
      <TopOverlayBar />
      <RoomScrubber />
      <SpaceCanvas />
    </div>

    <BottomSheetPanel />
    <PhotoScanModal />

    <!-- Toast 轻提示 -->
    <div
      class="fixed top-5 left-1/2 -translate-x-1/2 z-[70] bg-[#2B2825] text-white text-xs font-medium px-4 py-2.5 rounded-full shadow-xl pointer-events-none transition-all duration-300"
      :class="
        store.toastMessage
          ? 'opacity-100 translate-y-0'
          : 'opacity-0 -translate-y-2'
      "
    >
      {{ store.toastMessage }}
    </div>
  </div>
</template>
