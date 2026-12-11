<script setup lang="ts">
import { computed } from 'vue';
import { CloudOff, Eye } from 'lucide-vue-next';
import { useSpaceStore, type StatusRow } from '@/stores/useSpaceStore';

/**
 * 状态条（issue #41 §5.2 / §5.3 · A5 + D7）。
 *
 * 三条状态现在全部收口到这里，且**同屏 ≤2 行**（上限在 store 的 `statusRows` 里保证）：
 *  1. `connection`：当前离线 / 重连中（原 A 组只接管这一条，选择器 `data-testid="offline-banner"`
 *     + `data-state="offline|reconnecting"` 保持不变，#21 断网剧本不用改）；
 *  2. `viewer`：访客只读身份（原先在 BottomSheetPanel 滚动流第一行，会随面板滚走，用户在 3D 里
 *     看不出「我现在是只读」）；
 *  3. `preview`：离线预览（演示模式，本地数据，文案不能报成网络故障）。
 *
 * 位置不变：仍在文档流里，顶栏之下、3D 视口之上，**不做 absolute**。
 * 行数变化只改这一条的高度，canvas 的让位由 `SpaceCanvas` 读 `store.statusRows.length` 决定，
 * 所以「状态条与 canvas 不相交」不依赖某一条横幅自己的显隐逻辑。
 */
const store = useSpaceStore();

const rows = computed<StatusRow[]>(() => store.statusRows ?? []);
const visible = computed(() => rows.value.length > 0);
const rowCount = computed(() => rows.value.length);

/**
 * 高度 = n 行 × `--status-strip-h` + (n-1) 个行间距。
 * 写成 calc 而不是在 JS 里算 px：字号档（100/115/130）会改 `--status-strip-h` 的来源 token，
 * CSS 变量能让状态条与面板 expanded 公式用的是同一套值。
 */
const stripHeight = computed(() => {
  if (!visible.value) return '0px';
  return `calc(${rowCount.value} * var(--status-strip-h) + ${rowCount.value - 1} * var(--status-row-gap))`;
});

function rowTestId(row: StatusRow): string {
  return row.id === 'connection' ? 'offline-banner' : `status-row-${row.id}`;
}

/** 视觉分级：网络故障最重（赤陶浅底），只读次之（中性米灰），演示预览最轻（更淡） */
function rowClass(row: StatusRow): string {
  if (row.id === 'connection') return 'border-[#F3D3CB] bg-[#FDECE8] text-[#8A3A22]';
  if (row.id === 'viewer') return 'border-[#DCD6CB] bg-[#EAE6DE]/75 text-[#5E5850]';
  return 'border-[#E6E1D8] bg-[#EFECE6] text-[#5E5850]';
}
</script>

<template>
  <div
    data-status-strip
    data-testid="status-strip"
    :data-status-row-count="rowCount"
    :data-status-row-limit="2"
    class="relative z-[var(--z-chrome)] w-full px-4 md:px-6"
    :style="{ height: stripHeight }"
  >
    <div
      v-for="row in rows"
      :key="row.id"
      data-status-row
      :data-status-row-id="row.id"
      :data-testid="rowTestId(row)"
      :data-state="row.state"
      class="h-[var(--status-strip-h)] flex items-center gap-2 px-3 rounded-xl border text-caption"
      :class="rowClass(row)"
      role="status"
      aria-live="polite"
    >
      <CloudOff v-if="row.id === 'connection'" class="w-3.5 h-3.5 shrink-0" />
      <Eye v-else-if="row.id === 'viewer'" class="w-3.5 h-3.5 shrink-0" />
      <CloudOff v-else class="w-3.5 h-3.5 shrink-0" />
      <span class="truncate">{{ row.text }}</span>
    </div>
  </div>
</template>
