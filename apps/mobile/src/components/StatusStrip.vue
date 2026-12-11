<script setup lang="ts">
import { computed } from 'vue';
import { CloudOff } from 'lucide-vue-next';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * 状态条（issue #41 §5.3 / A5 / D7）：连接态横幅**必须在文档流里独立一行**，
 * 位于顶栏之下、3D 视口之上，不允许再 absolute 叠在 canvas 或列表上。
 *
 * 本 PR（A 组）只接管 `connectionBanner`（「当前离线 / 重连中 · 正在恢复实时同步…」）——
 * 它是唯一会同时压住 canvas 与列表的那一条，也是 A5 的断言对象。
 * 「离线预览」「访客只读」两条仍留在储物面板内容区（它们在面板滚动流里，不压 canvas），
 * 由 D 组按 §5.2/§5.3 一起收进状态条并去重（见报告「范围与分工」）。
 *
 * 测试入口（红线 1）：`[data-status-strip]` + 沿用 `data-testid="offline-banner"` +
 * `data-state="offline|reconnecting"`，既有 #21 断网剧本选择器不变。
 */
const store = useSpaceStore();

const visible = computed(() => store.connectionBanner !== null);
</script>

<template>
  <div
    data-status-strip
    data-testid="status-strip"
    class="relative z-[var(--z-chrome)] w-full px-4 md:px-6"
    :style="{ height: visible ? 'var(--status-strip-h)' : '0px' }"
  >
    <div
      v-if="store.connectionBanner"
      data-testid="offline-banner"
      :data-state="store.connectionBanner.state"
      class="h-full flex items-center gap-2 px-3 rounded-xl border border-[#F3D3CB] bg-[#FDECE8] text-caption text-[#8A3A22]"
      role="status"
      aria-live="polite"
    >
      <CloudOff class="w-3.5 h-3.5 shrink-0" />
      <span class="truncate">{{ store.connectionBanner.text }}</span>
    </div>
  </div>
</template>
