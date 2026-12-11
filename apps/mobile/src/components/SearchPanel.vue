<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { CloudOff, Search, X } from 'lucide-vue-next';
import illuEmptySearch from '@/assets/illustrations/illu-empty-search.svg';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * 搜索面板（issue #41 §3.3「搜索面板」= 任务型浮层，z-task 60）。
 *
 * 为什么从 `TopOverlayBar.vue` 拆出来：A 组要求任务层打开时顶栏整棵子树
 * `opacity ≤ .45 + pointer-events:none`（不可点、不抢焦点），而搜索面板本身也是任务层——
 * 它若继续渲染在顶栏内部，就会连自己一起被降级。拆成独立组件后：
 * 顶栏退化成「入口按钮」并整体降级，搜索面板以 `[data-overlay-task="search"]` 独占交互。
 *
 * 覆盖四条测试入口（红线 1）：`data-overlay-task` / `data-open-task`（入口在顶栏）/
 * `[data-close-task]` / `?state=offline`（状态条由 StatusStrip 消费）。
 */
const store = useSpaceStore();
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);

const matchedItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) {
    return store.activeItems.slice(0, 5).map((it) => ({
      id: it.id,
      name: it.name,
      locationLabel: locationLabelOf(it.compartmentId)
    }));
  }
  return store.searchRows;
});

function locationLabelOf(compartmentId: string): string {
  const path = store.locatePathForCompartment(compartmentId);
  return path ? `${path.room.name} · ${path.furniture.shortName}` : '';
}

/**
 * 搜索走**真实接口** `/items/search`（P0-3 PKG-04 功能面 5）：输入停 250ms 才发请求，
 * 避免中文输入法组词过程中每个字符都打一次接口。
 *
 * 离线口径（PO 硬口径 2）：断网/演示模式不报错、不空列表，而是回落端侧过滤（`store.searchSource='local'`）
 * 并在下拉顶部显示「离线搜索 · 本地过滤」角标，既有「断网仍能找物」行为不变。
 */
let searchDebounceTimer: number | null = null;
watch(searchQuery, (value) => {
  if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
  if (!store.searchOpen) return;
  searchDebounceTimer = window.setTimeout(() => {
    searchDebounceTimer = null;
    void store.runItemSearch(value);
  }, 250);
});

/** 离线角标文案：真断网与「接口暂时不可达」分开说，但两者都明确告知当前是本地过滤。 */
const searchOfflineBadge = computed(() => {
  if (!searchQuery.value.trim() || store.searchSource !== 'local') return null;
  if (store.backendMode !== 'online') return '离线搜索 · 本地过滤';
  return '搜索接口不可达 · 本地过滤';
});

function closeSearch(): void {
  store.closeTask();
}

function resetSearch(): void {
  searchQuery.value = '';
  store.searchRows = [];
  store.searchSource = 'local';
}

function pickSearchItem(itemId: string): void {
  store.locateItemIn3D(itemId);
  closeSearch();
}

/** 任务层统一 Escape 退出：有 [data-close-task] 也保留键盘路径，避免只能点按钮 */
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (!store.searchOpen) return;
  event.preventDefault();
  closeSearch();
}

/**
 * 打开即聚焦。为什么是 watch + 两帧校正：
 * 入口按钮（顶栏搜索图标）在 `searchOpen=true` 的同一帧被 `v-if` 卸载，
 * 浏览器会把 activeElement 落回 `body`——只在 onMounted 里 focus 一次，
 * 会在部分时序下被这次卸载覆盖（Baseline 3 的 `toBeFocused` 就会抖）。
 * 因此 flush:'post' 后再补一帧，与 B 组「IME 动画结束后再校正一次」同思路。
 */
watch(
  () => store.searchOpen,
  async (open) => {
    if (!open) return;
    await nextTick();
    searchInputRef.value?.focus();
    requestAnimationFrame(() => searchInputRef.value?.focus());
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
});

// 关闭（含被其它任务层顶掉）时清空查询与结果，下一次打开是干净状态
watch(
  () => store.searchOpen,
  (open) => {
    if (!open) resetSearch();
  }
);
</script>

<template>
  <div
    v-if="store.searchOpen"
    data-overlay-task="search"
    data-testid="search-panel"
    role="dialog"
    aria-modal="true"
    aria-label="搜索全屋物品"
    class="fixed inset-0 z-[var(--z-task)]"
  >
    <!-- 轻遮罩：点外部关闭（不阻挡面板自身） -->
    <div class="absolute inset-0 bg-[#2B2825]/20" @click="closeSearch" />

    <div
      class="relative mx-4 md:mx-6 mt-[max(0.875rem,env(safe-area-inset-top))]"
    >
      <div class="flex items-center glass-pill rounded-2xl px-3.5 py-2.5 gap-2.5 ring-2 ring-[#D46B43]/30">
        <Search class="w-4 h-4 text-[#D46B43] shrink-0" />
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          data-testid="search-input"
          type="text"
          placeholder="搜物品或房间，如“感冒药”“护照”“羽绒服”..."
          class="w-full bg-transparent text-body text-[#2B2825] placeholder-[#A49E95] focus:outline-none"
          autocomplete="off"
          @keydown.esc="closeSearch"
        />
        <button
          type="button"
          data-close-task="search"
          data-testid="search-close-btn"
          class="w-11 h-11 -my-2 -mr-2 flex items-center justify-center shrink-0"
          title="收起搜索栏"
          aria-label="关闭搜索"
          @click="closeSearch"
        >
          <span class="w-8 h-8 rounded-full text-[#756F67] hover:text-[#2B2825] hover:bg-[#F3F1EC] flex items-center justify-center transition">
            <X class="w-4 h-4" />
          </span>
        </button>
      </div>

      <div class="mt-2 sheet-card rounded-2xl p-2 max-h-[60vh] overflow-y-auto custom-scroll">
        <div
          v-if="searchOfflineBadge"
          data-testid="search-offline-badge"
          class="mx-1 mb-1 px-2.5 py-1 rounded-xl bg-[#FDF5E6] text-micro font-semibold text-[#8E5D09] inline-flex items-center gap-1"
        >
          <CloudOff class="w-3 h-3" />
          <span>{{ searchOfflineBadge }}</span>
        </div>
        <div v-if="!searchQuery.trim()" class="px-3 pt-1.5 pb-1 text-micro font-medium text-[#6E685F]">
          常找物品（直接输入关键词过滤）
        </div>
        <div v-if="matchedItems.length === 0" class="py-4 px-3 text-center">
          <img
            :src="illuEmptySearch"
            alt="没有找到相关物品"
            class="w-24 h-[72px] mx-auto mb-2 object-contain"
          />
          <div class="text-caption font-medium text-[#2B2825]">没有找到“{{ searchQuery }}”</div>
          <div class="text-caption text-[#6E685F] mt-0.5">试试换个关键词，如“药”“护照”“冬被”</div>
          <button
            type="button"
            class="mt-2.5 px-3 py-1 rounded-full bg-[#F3F1EC] hover:bg-[#EAE6DE] text-caption font-medium text-[#5E5850] transition"
            @click="searchQuery = ''"
          >
            清空搜索词
          </button>
        </div>
        <div v-else class="flex flex-col gap-1">
          <button
            v-for="it in matchedItems"
            :key="it.id"
            type="button"
            class="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[#FBF0EB]/60 flex items-center justify-between text-left transition"
            @click.stop="pickSearchItem(it.id)"
          >
            <div class="min-w-0">
              <div class="text-caption font-medium text-[#2B2825] truncate">{{ it.name }}</div>
              <div class="text-caption text-[#756F67] mt-0.5 truncate">{{ it.locationLabel }}</div>
            </div>
            <span class="text-caption font-medium text-[#AE4722] shrink-0">放大定位 →</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
