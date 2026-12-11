<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  AlertCircle,
  Box,
  ChevronDown,
  Eye,
  Maximize2,
  MousePointerClick,
  Pencil,
  Search
} from 'lucide-vue-next';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { formatRoleLabel, getRoleBadgeClass, type SpaceLens } from '@/types/spatial';

const store = useSpaceStore();

/**
 * 顶栏降级（issue #41 A2/§3.3）：任一任务层打开 → 整棵顶栏 `opacity .45 + pointer-events:none`。
 * 用 `inert-soft` 而不是只改根节点，是因为内部行/按钮自带 `pointer-events-auto`，
 * 只改父节点会让「不可点」落到空处（正是 A2 要防的假绿）。
 */
const topBarDegraded = computed(() => store.overlayTask !== 'none');

/**
 * C7 / F1：顶栏品牌文字的**规则式**显隐（PO 2026-12-12）。
 *
 * 判据只有一条：把品牌文字渲染出来，顶栏这一行还塞得下吗——
 *   - 塞不下 → 隐藏文字（按钮保留 logo 图标与 `aria-label`，读屏仍能念出应用名）；
 *   - 塞得下 → 正常显示。
 * 不做「哪些宽度 / 哪些字号档要隐藏」的枚举：130% 曾漏掉 115%，枚举法永远有下一个组合，
 * 而且 `w<400` 这样的阈值与真正的碰撞点并不对齐。
 *
 * 为什么必须「先强制渲染再量」：直接量当前状态的话，一旦隐藏必然「又放得下」，
 * 于是显示/隐藏来回横跳。把测量固定成「品牌文字可见」这一种状态，判据就是单调的。
 * 这个测量态只在同一个任务里存在（写完立刻删掉属性），不会进入绘制帧，也不会闪。
 */
const topBarRow = ref<HTMLElement | null>(null);
const brandCompact = ref(false);
/** 判定余量：亚像素级舍入不算「放不下」。 */
const BRAND_FIT_TOLERANCE_PX = 1;

function leftClusterOverflowWhenBrandRendered(): number | null {
  const row = topBarRow.value;
  if (!row) return null;
  const left = row.querySelector<HTMLElement>('[data-top-bar-left]');
  if (!left) return null;
  row.dataset.brandMeasure = 'true';
  const overflow = left.scrollWidth - left.clientWidth;
  delete row.dataset.brandMeasure;
  return overflow;
}

function decideBrandCompact(): void {
  const overflow = leftClusterOverflowWhenBrandRendered();
  if (overflow === null) return;
  const next = overflow > BRAND_FIT_TOLERANCE_PX;
  if (next !== brandCompact.value) brandCompact.value = next;
}

let brandFrame = 0;
function scheduleBrandDecision(): void {
  if (typeof requestAnimationFrame !== 'function') return;
  if (brandFrame) cancelAnimationFrame(brandFrame);
  brandFrame = requestAnimationFrame(() => {
    brandFrame = 0;
    decideBrandCompact();
  });
}

let brandObserver: ResizeObserver | null = null;

onMounted(() => {
  // 首帧同步定下来，避免窄屏先闪一下文字再隐藏。
  decideBrandCompact();
  if (typeof ResizeObserver !== 'undefined') {
    brandObserver = new ResizeObserver(() => scheduleBrandDecision());
    const row = topBarRow.value;
    if (row) {
      brandObserver.observe(row);
      const left = row.querySelector<HTMLElement>('[data-top-bar-left]');
      const right = row.querySelector<HTMLElement>('[data-top-bar-right]');
      if (left) brandObserver.observe(left);
      if (right) brandObserver.observe(right);
    }
  }
  window.addEventListener('resize', scheduleBrandDecision);
});

onBeforeUnmount(() => {
  brandObserver?.disconnect();
  brandObserver = null;
  window.removeEventListener('resize', scheduleBrandDecision);
  if (brandFrame) cancelAnimationFrame(brandFrame);
});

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

/** 搜索入口：只负责开任务层（搜索面板本体在 SearchPanel.vue，已拆出顶栏） */
function openSearch(): void {
  store.openTask('search');
}

/**
 * 搜索面板预热（C 组主包拆分 §2.5）：搜索是「点开就要立刻能打字」的入口，
 * 面板本体已被 defineAsyncComponent 拆成独立 chunk，首次打开会多一次网络往返。
 * 在 `pointerdown`（点击最早的一帧，早于 click）先发起同一个 `import()`；
 * 与 App.vue 的 `() => import('@/components/SearchPanel.vue')` 同指定符，Vite 复用同一 chunk，
 * 不会重复请求；预热失败/被丢弃也只是退回「click 时再拉」，不阻断打开。
 * 失败静默：真正需要它的是 `openTask`，那里的 Suspense/异步包装会重新发起请求。
 */
function prewarmSearchPanel(): void {
  void import('@/components/SearchPanel.vue').catch(() => undefined);
}

/** 提醒气泡（z-popover 50）：任务层打开期间不弹（openPopover 内部直接忽略） */
function toggleAlert(): void {
  store.togglePopover('alert');
}

/** 空间编辑入口（任务层 spaceEdit）：先收气泡再开层由 store.openTask 保证 */
function openSpaceEditor(): void {
  store.openSpaceEditor();
}
</script>

<template>
  <div
    data-testid="top-bar"
    class="relative z-[var(--z-chrome)] px-[var(--gutter)] pt-[max(0.875rem,env(safe-area-inset-top))] pointer-events-auto flex flex-col gap-[var(--block-gap)] w-full"
    :class="{ 'inert-soft': topBarDegraded }"
    :aria-hidden="topBarDegraded ? 'true' : undefined"
  >
    <!-- C3/F1：130% 下顶栏必须单行。inner row 用 nowrap + min-h token（44/48/52）。
         宽度不够时的让位顺序：① 品牌文字按「实测放得下才显示」的规则隐藏（icon + aria-label 保留）；
         ② 屋企名 truncate；③ 身份徽章不允许被降级，也不允许改成顶栏横滑。 -->
    <div
      ref="topBarRow"
      data-testid="top-bar-row"
      class="flex flex-nowrap items-center justify-between gap-2 pointer-events-auto min-w-0 min-h-[var(--top-bar-h)]"
      :data-brand-compact="brandCompact ? 'true' : undefined"
    >
      <!-- 左侧：品牌重播 + 多屋企切换胶囊 + 返回大视野 -->
      <div data-top-bar-left class="flex items-center gap-2 min-w-0">
        <button
          type="button"
          data-testid="replay-splash-btn"
          aria-label="屋企 3D 收纳（重播启动页）"
          class="flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-2xl glass-pill hover:bg-white transition shrink-0"
          title="重播启动页"
          @click="store.replaySplash()"
        >
          <div class="w-6 h-6 rounded-lg bg-[#D46B43] flex items-center justify-center text-white">
            <Box class="w-3.5 h-3.5" />
          </div>
          <!-- F1：品牌文字是否显示由「渲染出来是否放得下」实测决定（见 script 里的 decideBrandCompact），
               不再用 `hidden min-[400px]:inline` + `data-fs-scale=130` 这类枚举；
               aria-label 始终在按钮上，所以文字隐藏后读屏仍能念出应用名。 -->
          <span data-testid="brand-label" class="text-caption font-semibold tracking-wide text-[#2B2825]">屋企 3D</span>
        </button>

        <!-- 跨多家庭快速切换器 -->
        <div class="relative">
          <button
            type="button"
            data-testid="household-switcher"
            class="flex items-center gap-1.5 px-2.5 py-2 min-h-[44px] rounded-2xl glass-pill hover:bg-white text-caption font-medium text-[#2B2825] transition"
            :aria-label="`切换屋企：${store.activeHousehold.name}，当前角色${formatRoleLabel(store.activeHousehold.myRole)}`"
            @click.stop="store.togglePopover('householdMenu')"
          >
            <span class="truncate max-w-[72px] min-[400px]:max-w-[120px]">{{ store.activeHousehold.name }}</span>
            <!-- R1：w < 400 角色徽章移入菜单，只保留「一次点击可达」的菜单首行 -->
            <span
              data-testid="household-role-badge"
              class="hidden min-[400px]:inline-flex shrink-0 whitespace-nowrap items-center gap-0.5 px-1.5 py-0.5 rounded-md text-micro font-medium"
              :class="getRoleBadgeClass(store.activeHousehold.myRole)"
            >
              <Eye v-if="store.activeHousehold.myRole === 'VIEWER'" class="w-3 h-3 shrink-0" />
              {{ formatRoleLabel(store.activeHousehold.myRole, true) }}
            </span>
            <ChevronDown class="w-3 h-3 text-[#756F67]" />
          </button>

          <div
            v-if="store.householdMenuOpen"
            data-popover="householdMenu"
            class="absolute left-0 top-[calc(100%+8px)] w-52 sheet-card rounded-2xl p-1.5 z-[var(--z-popover)]"
          >
            <p data-testid="household-menu-role" class="px-3 pt-2 pb-1.5 text-micro text-[#756F67]">
              当前角色：
              <span class="font-medium text-[#2B2825]">{{ formatRoleLabel(store.activeHousehold.myRole) }}</span>
            </p>
            <button
              v-for="hh in store.households"
              :key="hh.householdId"
              :data-testid="`household-option-${hh.householdId}`"
              type="button"
              class="w-full min-h-[44px] px-3 py-2.5 rounded-xl text-left text-caption flex items-center justify-between transition"
              :class="
                hh.householdId === store.activeHouseholdId
                  ? 'bg-[#FBF0EB] text-[#AE4722] font-semibold'
                  : 'text-[#2B2825] hover:bg-[#FAF8F4]'
              "
              @click="
                store.switchHousehold(hh.householdId);
                store.closePopover();
              "
            >
              <span>{{ hh.name }}</span>
              <span
                class="px-1.5 py-0.5 rounded-md text-micro"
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
          class="hidden sm:flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-2xl bg-[#2B2825] hover:bg-[#D46B43] text-white text-caption font-medium shadow-lg transition shrink-0"
          @click="store.returnToRoomOverview"
        >
          <Maximize2 class="w-3.5 h-3.5" />
          <span>返回区间大视野</span>
        </button>
      </div>

      <!-- 右侧：极简叹号提醒（含空间滤镜与操作提示） + 折叠搜索图标（44×44 dp 触摸热区） -->
      <div data-top-bar-right class="relative flex items-center gap-1 shrink-0">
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
          data-popover="alert"
          class="absolute right-12 top-[calc(100%+6px)] w-56 sheet-card rounded-2xl p-2.5 z-[var(--z-popover)]"
        >
          <div class="flex items-center justify-between px-1.5 pb-2 mb-1.5 border-b border-[#F2EFE8]">
            <span class="text-caption font-semibold text-[#2B2825]">空间状态提醒</span>
            <span class="text-micro text-[#756F67]">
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
              class="w-full px-2.5 py-2 rounded-xl text-caption transition flex items-center justify-between"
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
              <span class="text-micro" :class="lensItem.metaClass">
                {{ lensItem.metaText }}
              </span>
            </button>
          </div>

          <div class="mt-2 pt-2 border-t border-[#F2EFE8]">
            <button
              v-if="store.canEditSpace"
              type="button"
              data-testid="space-edit-entry"
              data-open-task="spaceEdit"
              class="w-full px-2.5 py-2 rounded-xl text-caption text-[#2B2825] hover:bg-[#FBF0EB] transition flex items-center justify-between"
              @click.stop="openSpaceEditor"
            >
              <span class="flex items-center gap-2">
                <Pencil class="w-3.5 h-3.5 text-[#D46B43]" />
                编辑空间布局
              </span>
              <span class="text-micro text-[#756F67]">房间 · 家具 · 抽屉</span>
            </button>
          </div>

          <div class="mt-2 pt-2 border-t border-[#F2EFE8] px-1.5 flex items-start gap-1.5 text-micro leading-relaxed text-[#756F67]">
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
          data-open-task="search"
          data-testid="search-toggle-btn"
          class="w-11 h-11 flex items-center justify-center shrink-0"
          title="搜索全屋物品"
          @pointerdown="prewarmSearchPanel"
          @click.stop="openSearch"
        >
          <span class="glass-pill hover:bg-white w-9 h-9 rounded-full flex items-center justify-center text-[#2B2825] transition">
            <Search class="w-4 h-4" />
          </span>
        </button>
      </div>
    </div>

  </div>
</template>
