<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { AlertCircle, Box, ChevronDown, Maximize2, MousePointerClick, Search, X } from 'lucide-vue-next';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const householdMenuOpen = ref(false);

const matchedItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) {
    return store.activeItems.slice(0, 5);
  }
  return store.activeItems.filter((it) => {
    const path = store.locatePathForCompartment(it.compartmentId);
    return (
      it.name.toLowerCase().includes(q) ||
      it.category.toLowerCase().includes(q) ||
      (path?.furniture.name.toLowerCase().includes(q) ?? false) ||
      (path?.room.name.toLowerCase().includes(q) ?? false)
    );
  });
});

function toggleSearch(open: boolean): void {
  store.searchOpen = open;
  if (open) {
    store.alertPopoverOpen = false;
    householdMenuOpen.value = false;
    void nextTick(() => searchInputRef.value?.focus());
  } else {
    searchQuery.value = '';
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
  <div class="relative z-20 px-4 pt-3.5 md:px-6 md:pt-5 pointer-events-none flex flex-col gap-2.5 w-full">
    <div class="flex items-center justify-between gap-2 pointer-events-auto">
      <!-- 左侧：品牌重播 + 多屋企切换胶囊 + 返回大视野 -->
      <div class="flex items-center gap-2 min-w-0">
        <button
          type="button"
          class="flex items-center gap-2 px-3 py-2 rounded-2xl glass-pill hover:bg-white transition shrink-0"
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
            class="flex items-center gap-1 px-2.5 py-2 rounded-2xl glass-pill hover:bg-white text-[11px] font-medium text-[#2B2825] transition"
            @click.stop="householdMenuOpen = !householdMenuOpen"
          >
            <span class="truncate max-w-[72px]">{{ store.activeHousehold.name }}</span>
            <span class="px-1.5 py-0.5 rounded-md bg-[#F3F1EC] text-[9px] text-[#756F67]">
              {{ store.activeHousehold.myRole }}
            </span>
            <ChevronDown class="w-3 h-3 text-[#756F67]" />
          </button>

          <div
            v-if="householdMenuOpen"
            class="absolute left-0 top-[calc(100%+8px)] w-48 sheet-card rounded-2xl p-1.5 z-40"
          >
            <button
              v-for="hh in store.households"
              :key="hh.householdId"
              type="button"
              class="w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between transition"
              :class="
                hh.householdId === store.activeHouseholdId
                  ? 'bg-[#FBF0EB] text-[#D46B43] font-semibold'
                  : 'text-[#2B2825] hover:bg-[#FAF8F4]'
              "
              @click="
                store.switchHousehold(hh.householdId);
                householdMenuOpen = false;
              "
            >
              <span>{{ hh.name }}</span>
              <span class="text-[10px] opacity-75">{{ hh.myRole }}</span>
            </button>
          </div>
        </div>

        <button
          v-if="store.focusedMode"
          type="button"
          class="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#2B2825] hover:bg-[#D46B43] text-white text-xs font-medium shadow-lg transition shrink-0"
          @click="store.returnToRoomOverview"
        >
          <Maximize2 class="w-3.5 h-3.5" />
          <span>返回区间大视野</span>
        </button>
      </div>

      <!-- 右侧：极简叹号提醒（含空间滤镜与操作提示） + 折叠搜索图标 -->
      <div class="relative flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="relative glass-pill hover:bg-white w-9 h-9 rounded-full flex items-center justify-center text-[#2B2825] transition shrink-0"
          :class="{
            'ring-2 ring-[#D99B26] text-[#B27912]': store.lens === 'expiry',
            'ring-2 ring-[#D46B43] text-[#D46B43]': store.lens === 'seasonal'
          }"
          title="空间提醒（过期预警与换季）"
          @click.stop="toggleAlert"
        >
          <AlertCircle class="w-4 h-4" />
          <span
            v-if="store.expiringCount > 0"
            class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#D99B26] border-2 border-white amber-pulse"
          />
        </button>

        <div
          v-if="store.alertPopoverOpen"
          class="absolute right-11 top-[calc(100%+8px)] w-56 sheet-card rounded-2xl p-2.5 z-40"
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
              type="button"
              class="w-full px-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between"
              :class="
                store.lens === 'normal'
                  ? 'bg-[#F3F1EC] text-[#2B2825] font-semibold'
                  : 'text-[#756F67] hover:bg-[#FAF8F4]'
              "
              @click="
                store.setLens('normal');
                store.alertPopoverOpen = false;
              "
            >
              <span class="flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full bg-[#2B2825]" />
                常规视图
              </span>
              <span class="text-[10px] opacity-70">全屋暖木</span>
            </button>

            <button
              type="button"
              class="w-full px-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between"
              :class="
                store.lens === 'expiry'
                  ? 'bg-[#FDF5E6] text-[#9C6B14] font-semibold ring-1 ring-[#D99B26]/35'
                  : 'text-[#756F67] hover:bg-[#FAF8F4]'
              "
              @click="
                store.setLens('expiry');
                store.alertPopoverOpen = false;
              "
            >
              <span class="flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full bg-[#D99B26]" />
                过期预警
              </span>
              <span class="text-[10px] text-[#B27912] font-semibold">
                {{ store.expiringCount }} 件临期
              </span>
            </button>

            <button
              type="button"
              class="w-full px-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between"
              :class="
                store.lens === 'seasonal'
                  ? 'bg-[#FBF0EB] text-[#B8542E] font-semibold ring-1 ring-[#D46B43]/35'
                  : 'text-[#756F67] hover:bg-[#FAF8F4]'
              "
              @click="
                store.setLens('seasonal');
                store.alertPopoverOpen = false;
              "
            >
              <span class="flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full bg-[#D46B43]" />
                换季整理
              </span>
              <span class="text-[10px] text-[#D46B43] font-semibold">
                {{ store.seasonalCount }} 件换季
              </span>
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
          class="glass-pill hover:bg-white w-9 h-9 rounded-full flex items-center justify-center text-[#2B2825] transition shrink-0"
          title="搜索全屋物品"
          @click.stop="toggleSearch(true)"
        >
          <Search class="w-4 h-4" />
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
          type="text"
          placeholder="搜物品或房间，如“感冒药”“护照”“羽绒服”..."
          class="w-full bg-transparent text-sm text-[#2B2825] placeholder-[#A49E95] focus:outline-none"
          autocomplete="off"
          @keydown.esc="toggleSearch(false)"
        />
        <button
          type="button"
          class="text-[#756F67] hover:text-[#2B2825] p-0.5 rounded-full hover:bg-[#F3F1EC] transition"
          title="收起搜索栏"
          @click="toggleSearch(false)"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="absolute left-0 right-0 top-[calc(100%+8px)] sheet-card rounded-2xl p-2 max-h-64 overflow-y-auto custom-scroll z-40">
        <div v-if="!searchQuery.trim()" class="px-3 pt-1.5 pb-1 text-[10px] font-medium text-[#A49E95]">
          常找物品（直接输入关键词过滤）
        </div>
        <div v-if="matchedItems.length === 0" class="p-3 text-xs text-[#A49E95] text-center">
          没有找到“{{ searchQuery }}”，试试搜“药”“咖啡”“羽绒服”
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
              <div class="text-[11px] text-[#756F67] mt-0.5">
                {{ store.locatePathForCompartment(it.compartmentId)?.room.name }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.furniture.shortName }}
              </div>
            </div>
            <span class="text-[10px] font-medium text-[#D46B43] shrink-0">放大定位 →</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
