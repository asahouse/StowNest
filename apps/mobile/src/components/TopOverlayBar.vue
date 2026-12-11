<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import {
  AlertCircle,
  Box,
  ChevronDown,
  CloudOff,
  Eye,
  Maximize2,
  MousePointerClick,
  Pencil,
  Search,
  X
} from 'lucide-vue-next';
import illuEmptySearch from '@/assets/illustrations/illu-empty-search.svg';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { formatRoleLabel, getRoleBadgeClass, type SpaceLens } from '@/types/spatial';

const store = useSpaceStore();
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const householdMenuOpen = ref(false);

const lensOptions = computed(() => [
  {
    key: 'normal' as SpaceLens,
    label: '常规视图',
    dotClass: 'bg-[#2B2825]',
    activeClass: 'bg-[#F3F1EC] text-[#2B2825] font-semibold',
    metaText: '全屋暖木',
    metaClass: 'text-[#5E5850]'
  },
  {
    key: 'expiry' as SpaceLens,
    label: '过期预警',
    dotClass: 'bg-[#D99B26]',
    activeClass: 'bg-[#FDF5E6] text-[#8E5D09] font-semibold ring-1 ring-[#D99B26]/35',
    metaText: `${store.expiringCount} 件临期`,
    metaClass: 'text-[#8E5D09] font-semibold tabular-nums-strict'
  },
  {
    key: 'seasonal' as SpaceLens,
    label: '换季整理',
    dotClass: 'bg-[#D46B43]',
    activeClass: 'bg-[#FBF0EB] text-[#AE4722] font-semibold ring-1 ring-[#D46B43]/35',
    metaText: `${store.seasonalCount} 件换季`,
    metaClass: 'text-[#AE4722] font-semibold tabular-nums-strict'
  }
]);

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

onUnmounted(() => {
  if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
});

/** 离线角标文案：真断网与「接口暂时不可达」分开说，但两者都明确告知当前是本地过滤。 */
const searchOfflineBadge = computed(() => {
  if (!searchQuery.value.trim() || store.searchSource !== 'local') return null;
  if (store.backendMode !== 'online') return '离线搜索 · 本地过滤';
  return '搜索接口不可达 · 本地过滤';
});

function toggleSearch(open: boolean): void {
  store.searchOpen = open;
  if (open) {
    store.alertPopoverOpen = false;
    householdMenuOpen.value = false;
    void nextTick(() => searchInputRef.value?.focus());
  } else {
    searchQuery.value = '';
    store.searchRows = [];
    store.searchSource = 'local';
  }
}

function toggleAlert(): void {
  store.searchOpen = false;
  householdMenuOpen.value = false;
  store.alertPopoverOpen = !store.alertPopoverOpen;
}

function pickSearchItem(itemId: string): void {
  store.locateItemIn3D(itemId);
  toggleSearch(false);
}
</script>

<template>
  <div class="relative z-20 px-4 pt-[max(0.875rem,env(safe-area-inset-top))] md:px-6 md:pt-5 pointer-events-none flex flex-col gap-2.5 w-full">
    <div class="flex items-center justify-between gap-2 pointer-events-auto">
      <!-- 左侧：品牌重播 + 多屋企切换胶囊 + 返回大视野 -->
      <div class="flex items-center gap-2 min-w-0">
        <button
          type="button"
          data-testid="replay-splash-btn"
          class="flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-2xl glass-pill hover:bg-white transition shrink-0"
          title="重播启动页"
          @click="store.splashVisible = true"
        >
          <div class="w-6 h-6 rounded-lg bg-[#D46B43] flex items-center justify-center text-white">
            <Box class="w-3.5 h-3.5" />
          </div>
          <span class="text-xs font-semibold tracking-wide text-[#2B2825]">屋企 3D</span>
        </button>

        <!-- 跨多家庭快速切换器 -->
        <div class="relative">
          <button
            type="button"
            data-testid="household-switcher"
            class="flex items-center gap-1.5 px-2.5 py-2 min-h-[40px] rounded-2xl glass-pill hover:bg-white text-[11px] font-medium text-[#2B2825] transition"
            @click.stop="householdMenuOpen = !householdMenuOpen"
          >
            <span class="truncate max-w-[72px]">{{ store.activeHousehold.name }}</span>
            <span
              class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium"
              :class="getRoleBadgeClass(store.activeHousehold.myRole)"
            >
              <Eye v-if="store.activeHousehold.myRole === 'VIEWER'" class="w-3 h-3 shrink-0" />
              {{ formatRoleLabel(store.activeHousehold.myRole, true) }}
            </span>
            <ChevronDown class="w-3 h-3 text-[#756F67]" />
          </button>

          <div
            v-if="householdMenuOpen"
            class="absolute left-0 top-[calc(100%+8px)] w-52 sheet-card rounded-2xl p-1.5 z-40"
          >
            <button
              v-for="hh in store.households"
              :key="hh.householdId"
              :data-testid="`household-option-${hh.householdId}`"
              type="button"
              class="w-full px-3 py-2.5 rounded-xl text-left text-xs flex items-center justify-between transition"
              :class="
                hh.householdId === store.activeHouseholdId
                  ? 'bg-[#FBF0EB] text-[#AE4722] font-semibold'
                  : 'text-[#2B2825] hover:bg-[#FAF8F4]'
              "
              @click="
                store.switchHousehold(hh.householdId);
                householdMenuOpen = false;
              "
            >
              <span>{{ hh.name }}</span>
              <span
                class="px-1.5 py-0.5 rounded-md text-[10px]"
                :class="getRoleBadgeClass(hh.myRole)"
              >
                {{ formatRoleLabel(hh.myRole, true) }}
              </span>
            </button>
          </div>
        </div>

        <button
          v-if="store.focusedMode"
          type="button"
          class="hidden sm:flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-2xl bg-[#2B2825] hover:bg-[#D46B43] text-white text-xs font-medium shadow-lg transition shrink-0"
          @click="store.returnToRoomOverview"
        >
          <Maximize2 class="w-3.5 h-3.5" />
          <span>返回区间大视野</span>
        </button>
      </div>

      <!-- 右侧：极简叹号提醒（含空间滤镜与操作提示） + 折叠搜索图标（44×44 dp 触摸热区） -->
      <div class="relative flex items-center gap-1 shrink-0">
        <button
          type="button"
          data-testid="alert-toggle-btn"
          class="relative w-11 h-11 flex items-center justify-center shrink-0"
          title="空间提醒（过期预警与换季）"
          @click.stop="toggleAlert"
        >
          <span
            class="relative glass-pill hover:bg-white w-9 h-9 rounded-full flex items-center justify-center text-[#2B2825] transition"
            :class="{
              'ring-2 ring-[#D99B26] text-[#8E5D09]': store.lens === 'expiry',
              'ring-2 ring-[#D46B43] text-[#AE4722]': store.lens === 'seasonal'
            }"
          >
            <AlertCircle class="w-4 h-4" />
            <span
              v-if="store.expiringCount > 0"
              class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#D99B26] border-2 border-white amber-pulse"
            />
          </span>
        </button>

        <div
          v-if="store.alertPopoverOpen"
          data-testid="alert-popover"
          class="absolute right-12 top-[calc(100%+6px)] w-56 sheet-card rounded-2xl p-2.5 z-40"
        >
          <div class="flex items-center justify-between px-1.5 pb-2 mb-1.5 border-b border-[#F2EFE8]">
            <span class="text-[11px] font-semibold text-[#2B2825]">空间状态提醒</span>
            <span class="text-[10px] text-[#756F67]">
              {{
                store.lens === 'normal'
                  ? '点击筛选'
                  : store.lens === 'expiry'
                    ? '已开启过期预警'
                    : '已开启换季'
              }}
            </span>
          </div>

          <div class="flex flex-col gap-1">
            <button
              v-for="lensItem in lensOptions"
              :key="lensItem.key"
              :data-testid="`lens-btn-${lensItem.key}`"
              type="button"
              class="w-full px-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between"
              :class="
                store.lens === lensItem.key
                  ? lensItem.activeClass
                  : 'text-[#756F67] hover:bg-[#FAF8F4]'
              "
              @click="
                store.setLens(lensItem.key);
                store.alertPopoverOpen = false;
              "
            >
              <span class="flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full" :class="lensItem.dotClass" />
                {{ lensItem.label }}
              </span>
              <span class="text-[10px]" :class="lensItem.metaClass">
                {{ lensItem.metaText }}
              </span>
            </button>
          </div>

          <div class="mt-2 pt-2 border-t border-[#F2EFE8]">
            <button
              v-if="store.canEditSpace"
              type="button"
              data-testid="space-edit-entry"
              class="w-full px-2.5 py-2 rounded-xl text-xs text-[#2B2825] hover:bg-[#FBF0EB] transition flex items-center justify-between"
              @click.stop="store.openSpaceEditor()"
            >
              <span class="flex items-center gap-2">
                <Pencil class="w-3.5 h-3.5 text-[#D46B43]" />
                编辑空间布局
              </span>
              <span class="text-[10px] text-[#756F67]">房间 · 家具 · 抽屉</span>
            </button>
          </div>

          <div class="mt-2 pt-2 border-t border-[#F2EFE8] px-1.5 flex items-start gap-1.5 text-[10.5px] leading-relaxed text-[#756F67]">
            <MousePointerClick class="w-3.5 h-3.5 text-[#D46B43] shrink-0 mt-0.5" />
            <span>{{
              store.focusedMode
                ? '已聚焦单件家具 · 点左侧黑色标签可切回区间大视野'
                : '点击家具放大查看存储 · 左侧竖条滑动切区间'
            }}</span>
          </div>
        </div>

        <button
          v-if="!store.searchOpen"
          type="button"
          data-testid="search-toggle-btn"
          class="w-11 h-11 flex items-center justify-center shrink-0"
          title="搜索全屋物品"
          @click.stop="toggleSearch(true)"
        >
          <span class="glass-pill hover:bg-white w-9 h-9 rounded-full flex items-center justify-center text-[#2B2825] transition">
            <Search class="w-4 h-4" />
          </span>
        </button>
      </div>
    </div>

    <!-- 折叠搜索栏（未激活默认隐藏） -->
    <div v-if="store.searchOpen" class="pointer-events-auto relative max-w-md w-full ml-auto">
      <div class="flex items-center glass-pill rounded-2xl px-3.5 py-2.5 gap-2.5 ring-2 ring-[#D46B43]/30">
        <Search class="w-4 h-4 text-[#D46B43] shrink-0" />
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          data-testid="search-input"
          type="text"
          placeholder="搜物品或房间，如“感冒药”“护照”“羽绒服”..."
          class="w-full bg-transparent text-sm text-[#2B2825] placeholder-[#A49E95] focus:outline-none"
          autocomplete="off"
          @keydown.esc="toggleSearch(false)"
        />
        <button
          type="button"
          class="text-[#756F67] hover:text-[#2B2825] p-1 rounded-full hover:bg-[#F3F1EC] transition"
          title="收起搜索栏"
          @click="toggleSearch(false)"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="absolute left-0 right-0 top-[calc(100%+8px)] sheet-card rounded-2xl p-2 max-h-64 overflow-y-auto custom-scroll z-40">
        <div
          v-if="searchOfflineBadge"
          data-testid="search-offline-badge"
          class="mx-1 mb-1 px-2.5 py-1 rounded-xl bg-[#FDF5E6] text-[10.5px] font-semibold text-[#8E5D09] inline-flex items-center gap-1"
        >
          <CloudOff class="w-3 h-3" />
          <span>{{ searchOfflineBadge }}</span>
        </div>
        <div v-if="!searchQuery.trim()" class="px-3 pt-1.5 pb-1 text-[10px] font-medium text-[#6E685F]">
          常找物品（直接输入关键词过滤）
        </div>
        <div v-if="matchedItems.length === 0" class="py-4 px-3 text-center">
          <img
            :src="illuEmptySearch"
            alt="没有找到相关物品"
            class="w-24 h-[72px] mx-auto mb-2 object-contain"
          />
          <div class="text-xs font-medium text-[#2B2825]">没有找到“{{ searchQuery }}”</div>
          <div class="text-[11px] text-[#6E685F] mt-0.5">试试换个关键词，如“药”“护照”“冬被”</div>
          <button
            type="button"
            class="mt-2.5 px-3 py-1 rounded-full bg-[#F3F1EC] hover:bg-[#EAE6DE] text-[11px] font-medium text-[#5E5850] transition"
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
            class="w-full px-3 py-2 rounded-xl hover:bg-[#FBF0EB]/60 flex items-center justify-between text-left transition"
            @click.stop="pickSearchItem(it.id)"
          >
            <div>
              <div class="text-xs font-medium text-[#2B2825]">{{ it.name }}</div>
              <div class="text-[11px] text-[#756F67] mt-0.5">{{ it.locationLabel }}</div>
            </div>
            <span class="text-[11px] font-medium text-[#AE4722] shrink-0">放大定位 →</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
