<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Box,
  ChevronUp,
  CloudOff,
  ListChecks,
  LocateFixed,
  LogOut,
  Plus,
  Search,
  Settings,
  Sparkles,
  UserPlus,
  Users,
  ZoomIn
} from 'lucide-vue-next';
import illuEmptyDrawer from '@/assets/illustrations/illu-empty-drawer.svg';
import illuEmptyRoom from '@/assets/illustrations/illu-empty-room.svg';
import illuHealthyClear from '@/assets/illustrations/illu-healthy-clear.svg';
import { resolveItemBadgeVisual } from '@/constants/itemIconRegistry';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { keyboardInset } from '@/services/keyboardInset';
import { builderReadOnlyHint } from '@/engine/spaceBuilder';
import {
  formatExpiryBadge,
  formatRoleLabel,
  getDaysUntilExpiry,
  getRoleBadgeClass,
  isExpiringSoon,
  type NavTab
} from '@/types/spatial';

const store = useSpaceStore();

/**
 * 家庭页的同步态文案（#21）：在线/重连中/已离线 三态必须能一眼区分。
 * 注意：演示模式（mock）文案保持为「离线预览」——它本来就是本地数据，不能报成网络故障。
 */
const syncStatusLabel = computed(() => {
  if (store.backendMode === 'online') return '实时同步中';
  if (store.backendMode === 'reconnecting') return '重连中';
  if (store.backendMode === 'offline') return '已离线';
  return '离线预览';
});

const touchStartY = ref<number | null>(null);
/**
 * 键盘态（issue #41 §1.6 · B 组 B4）：
 *  - 底部 5-Tab **隐藏（不是压缩）**：面板底边此时贴在键盘上沿，5-Tab 再挤 56 就只能剩两行列表；
 *    “切换”由键盘上方的保存条旁取消负责“离开”，不会把用户困住（R4）。
 *  - 面板避开键盘（`bottom: var(--kb-h)`）：用 `translateY(calc(-1 * var(--kb-h)))` 把整块抬到键盘上沿。
 *    **不用 margin-bottom**：面板高度 + flex-1 视口（`min-h-[18vh]`）相加会溢出 flex 列，
 *    margin 会停在「溢出位置」而不是键盘上沿（实测差 50px）；transform 不动布局、也不做高度重算，
 *    IME 动画期间不会抖。键盘盖住的那一段在视觉上就是被键盘遮住，不会露空白。
 */
const kbOpen = computed(() => keyboardInset.open);

/* === 面板内容区的 scrollTop 归位（功能缺陷修复，B 组回归发现）===
 *
 * 现象：在 360×640（长列表也不够一屏）里，「房间总览 → 点家具进详情」后，用户看到的是详情被往上推了：
 * 内容区 scrollTop 从 0 变成 160（= 点家具卡片前 scrollIntoViewIfNeeded 为了让卡片入屏而滚的那段），
 * 换到详情视图后容器没有归位。用户视角就是「我刚点的东西跑了」，130% 字号 + 长列表会放大。
 *
 * 修法（只动本组件，不引入全局滚动逻辑）：只在「视图身份」变化时把内容区 scrollTop 归 0：
 *   - 切换 5-Tab；
 *   - 总览 ↔ 家具详情（focusedMode / 目标家具 id）。
 * **不**包含 selectedCompartmentId —— 同一家具里点另一个抽屉胶囊时不该把列表拽回顶部；
 * **不**包含 sheetSnap —— 上拉/下拉只改高度，不抢用户当前的滚动位置。
 * 其它面板（SpaceEdit / 搜索 / 物品编辑）不共享这个 watcher，行为不变。
 */
const panelScroller = ref<HTMLElement | null>(null);
const viewIdentity = computed(() =>
  [
    store.activeTab,
    store.focusedMode ? (store.selectedFurnitureId ?? store.selectedFurniture?.id ?? 'detail') : 'overview'
  ].join('|')
);
watch(viewIdentity, async () => {
  await nextTick();
  const el = panelScroller.value;
  if (el) el.scrollTop = 0;
});
const isViewer = computed(() => store.activeHousehold.myRole === 'VIEWER');
// 演示账号切换入口仅在开发态渲染，生产 build 不暴露体验账号
const showDemoSwitcher =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_SWITCHER !== 'false';

/**
 * 面板三段高度（issue #41 §1.5 / C4）：
 *  - collapsed 15vh / half 46vh 保持既有手感；
 *  - expanded 不再写死 82vh：短屏（360×640）82vh 会把 canvas 压到 0，
 *    改用 `--sheet-expanded-h = min(82vh, 100dvh − 顶栏 − 状态条 − 96px)`，
 *    保证 3D 视口至少留 96px（R2）。
 */
const sheetHeightClass = computed(() => {
  if (store.sheetSnap === 'collapsed') return 'h-[15vh]';
  if (store.sheetSnap === 'expanded') return 'h-[var(--sheet-expanded-h)]';
  return 'h-[46vh]';
});

/* === C5 / R3：抽屉胶囊单行横向滚动 + >4 个转下拉 + 溢出提示 === */
const compartments = computed(() => store.selectedFurniture?.compartments ?? []);
const compartmentScroller = ref<HTMLElement | null>(null);
const compartmentOverflowing = ref(false);
const compartmentMenuOpen = ref(false);

function measureCompartmentOverflow(): void {
  const el = compartmentScroller.value;
  compartmentOverflowing.value = Boolean(el && el.scrollWidth - el.clientWidth > 1);
}

watch(
  [compartments, () => store.sheetSnap, () => store.selectedFurnitureId],
  async () => {
    await nextTick();
    measureCompartmentOverflow();
  },
  { immediate: true }
);

let compartmentResizeObserver: ResizeObserver | null = null;
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return;
  compartmentResizeObserver = new ResizeObserver(measureCompartmentOverflow);
});
onUnmounted(() => compartmentResizeObserver?.disconnect());
watch(compartmentScroller, (el) => {
  if (!compartmentResizeObserver) return;
  compartmentResizeObserver.disconnect();
  if (el) compartmentResizeObserver.observe(el);
  measureCompartmentOverflow();
});

function selectCompartmentFromMenu(id: string): void {
  store.selectCompartment(id);
  compartmentMenuOpen.value = false;
}

function cycleSnap(): void {
  if (store.sheetSnap === 'collapsed') store.sheetSnap = 'half';
  else if (store.sheetSnap === 'half') store.sheetSnap = 'expanded';
  else store.sheetSnap = 'collapsed';
}

function onHandleTouchStart(e: TouchEvent): void {
  touchStartY.value = e.touches[0]?.clientY ?? null;
}

function onHandleTouchEnd(e: TouchEvent): void {
  if (touchStartY.value === null) return;
  const endY = e.changedTouches[0]?.clientY ?? touchStartY.value;
  const dy = endY - touchStartY.value;
  touchStartY.value = null;

  if (dy < -30) {
    store.sheetSnap = store.sheetSnap === 'collapsed' ? 'half' : 'expanded';
  } else if (dy > 30) {
    store.sheetSnap = store.sheetSnap === 'expanded' ? 'half' : 'collapsed';
  }
}

const roomItems = computed(() => store.getItemsInRoom(store.activeRoom.id));
const roomExpCount = computed(() => roomItems.value.filter((i) => isExpiringSoon(i)).length);
const roomSeasCount = computed(() => roomItems.value.filter((i) => i.seasonal).length);

const focusedCompartmentItems = computed(() => {
  if (!store.selectedFurniture) return [];
  if (store.selectedCompartmentId) {
    return store.getItemsInCompartment(store.selectedCompartmentId);
  }
  return store.getItemsInFurniture(store.selectedFurniture.id);
});

const takenCount = computed(() => store.activeItems.filter((i) => Boolean(i.takenByName)).length);

const filteredInventory = computed(() => {
  const list = [...store.activeItems];
  if (store.inventoryFilter === 'expiry') {
    return list
      .filter((i) => isExpiringSoon(i))
      .sort((a, b) => (getDaysUntilExpiry(a.expireAt) ?? 999) - (getDaysUntilExpiry(b.expireAt) ?? 999));
  }
  if (store.inventoryFilter === 'seasonal') return list.filter((i) => i.seasonal);
  if (store.inventoryFilter === 'taken') return list.filter((i) => Boolean(i.takenByName));
  return list;
});

function selectTab(tab: NavTab | 'add'): void {
  if (tab === 'add') {
    if (isViewer.value) {
      store.showToast('访客仅可查看，联系主理人升级权限');
      return;
    }
    if (store.rejectWhileDisconnected()) return;
    store.addModalOpen = true;
    return;
  }
  store.activeTab = tab;
  if (store.sheetSnap === 'collapsed') {
    store.sheetSnap = 'half';
  }
  if (tab === 'search') {
    store.searchOpen = true;
  }
  // P0-3 PKG-04：清单页的 AI 余量徽章每次进页都从服务端重读（不缓存旧值）
  if (tab === 'inventory') {
    void store.refreshAiQuota();
  }
}
</script>

<template>
  <aside
    data-testid="bottom-sheet"
    class="relative z-[var(--z-sheet)] w-full md:w-[390px] lg:w-[420px] md:h-full bg-white border-t md:border-t-0 md:border-l border-[#E6E1D8] flex flex-col shadow-[0_-8px_30px_rgba(43,40,37,0.06)] md:shadow-none transition-[height] duration-300 ease-out rounded-t-3xl md:rounded-none"
    :class="sheetHeightClass"
    :style="kbOpen ? { transform: 'translateY(calc(-1 * var(--kb-h)))' } : undefined"
  >
    <!-- 移动端三段式拖拽手柄（收起 / 半屏 / 全屏） -->
    <div
      data-testid="sheet-drag-handle"
      class="md:hidden shrink-0 pt-2 pb-1 flex flex-col items-center justify-center cursor-pointer touch-none"
      @touchstart="onHandleTouchStart"
      @touchend="onHandleTouchEnd"
      @click="cycleSnap"
    >
      <div class="w-10 h-1 rounded-full bg-[#DCD6CB]" />
      <div class="text-micro text-[#6E685F] mt-1 flex items-center gap-1">
        <ChevronUp
          class="w-3 h-3 transition-transform"
          :class="store.sheetSnap === 'expanded' ? 'rotate-180' : ''"
        />
        <span>{{
          store.sheetSnap === 'collapsed'
            ? '上拉展开储物详情'
            : store.sheetSnap === 'half'
              ? '上拉全屏 · 下拉全览 3D'
              : '下拉回到半屏'
        }}</span>
      </div>
    </div>

    <!-- 主内容滚动区 -->
    <div
      ref="panelScroller"
      class="flex-1 overflow-y-auto custom-scroll px-[var(--gutter)] pt-3"
      :class="kbOpen ? 'pb-[calc(96px_+_var(--kb-h))] kb-scroll' : 'pb-24'"
    >
      <!--
        连接态横幅（#21）已上移到 `<StatusStrip>`（issue #41 A5 / §5.3）：
        它原先是面板滚动流里的第一行，断网时会与 canvas / 列表在同一屏挤在一起；
        现在固定在顶栏之下、3D 视口之上的文档流一行，选择器仍是 data-testid="offline-banner"。

        「离线预览」与「访客只读」两条也一起收进 `<StatusStrip>`（issue #41 D7 / §5.2）：
        它们原先在这里随面板滚走，用户在 3D 视口里看不出「我现在是只读」；
        收口后同屏状态条由 store 的 `statusRows` 统一限量 ≤2。
      -->

      <!-- TAB 1: 3D 空间概览 / 单柜多抽屉特写 -->
      <template v-if="store.activeTab === 'space'">
        <template v-if="store.focusedMode && store.selectedFurniture">
          <div class="flex items-center justify-between mb-3">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F3F1EC] hover:bg-[#EAE5DC] text-caption font-medium text-[#2B2825] transition"
              @click="store.returnToRoomOverview"
            >
              <ArrowLeft class="w-3.5 h-3.5" />
              <span>返回{{ store.activeRoom.name }}大视野</span>
            </button>
            <span class="text-caption text-[#A49E95]">特写模式</span>
          </div>

          <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-[#EAE5DC]">
            <div>
              <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full bg-[#D46B43]" />
                <h2 class="text-h2 font-semibold text-[#2B2825]">
                  {{ store.selectedFurniture.name }}
                </h2>
              </div>
              <p class="text-caption text-[#756F67] mt-1">
                {{ store.activeRoom.name }} ({{ store.activeRoom.areaSqm }} m²) ·
                {{ store.selectedFurniture.subtitle }}
              </p>
            </div>
            <div class="flex items-center shrink-0 pt-0.5">
              <span
                v-for="mid in store.selectedFurniture.sharedMemberIds"
                :key="mid"
                class="w-6 h-6 rounded-full text-micro font-semibold text-white flex items-center justify-center border-2 border-white -ml-1.5 first:ml-0"
                :style="{
                  background:
                    store.activeHousehold.members.find((m) => m.userId === mid)?.avatarBg ??
                    '#D46B43'
                }"
              >
                {{ store.activeHousehold.members.find((m) => m.userId === mid)?.initials ?? '家' }}
              </span>
            </div>
          </div>

          <!-- 多抽屉 / 隔层切换胶囊（5 层模型 Compartment；issue #41 C5 / R3）：
               ≤4 个：单行横向滚动，绝不换行（360@130% 换行会把列表挤走）；
               >4 个：转下拉，标题写「共 N 个」；能滚动时显示「左右滑动」提示。 -->
          <div
            v-if="compartments.length > 0"
            data-testid="compartment-bar"
            class="mt-3 pb-2 border-b border-[#F2EFE8]"
          >
            <template v-if="compartments.length <= 4">
              <div class="relative">
                <div
                  ref="compartmentScroller"
                  data-testid="compartment-scroller"
                  class="scroll-x-single gap-1.5"
                >
                  <button
                    v-for="comp in compartments"
                    :key="comp.id"
                    type="button"
                    :data-testid="`compartment-chip-${comp.id}`"
                    class="shrink-0 min-h-[44px] px-3 rounded-xl text-caption font-medium transition"
                    :class="
                      store.selectedCompartmentId === comp.id
                        ? 'bg-[#D46B43] text-white shadow-sm'
                        : 'bg-[#F3F1EC] text-[#756F67] hover:text-[#2B2825]'
                    "
                    @click="store.selectCompartment(comp.id)"
                  >
                    {{ comp.name }} ({{ store.getItemsInCompartment(comp.id).length }})
                  </button>
                </div>
                <span
                  v-if="compartmentOverflowing"
                  data-testid="compartment-overflow-hint"
                  class="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 pl-4 pr-1 py-1 bg-gradient-to-l from-white via-white/95 to-transparent text-micro text-[#A49E95]"
                >
                  左右滑动
                </span>
              </div>
            </template>

            <div v-else class="relative">
              <button
                type="button"
                data-testid="compartment-select-toggle"
                class="w-full min-h-[44px] px-3 rounded-xl bg-[#F3F1EC] text-caption font-medium text-[#2B2825] flex items-center justify-between gap-2"
                :aria-expanded="compartmentMenuOpen ? 'true' : 'false'"
                @click="compartmentMenuOpen = !compartmentMenuOpen"
              >
                <span class="truncate">
                  {{ store.selectedFurniture.compartments.find((c) => c.id === store.selectedCompartmentId)?.name ?? '选择抽屉' }}
                </span>
                <span class="shrink-0 text-micro text-[#756F67]">共 {{ compartments.length }} 个</span>
                <ChevronUp
                  class="w-3.5 h-3.5 shrink-0 transition-transform"
                  :class="compartmentMenuOpen ? 'rotate-180' : ''"
                />
              </button>
              <div
                v-if="compartmentMenuOpen"
                data-testid="compartment-dropdown"
                class="absolute left-0 right-0 top-[calc(100%+4px)] z-[var(--z-popover)] sheet-card rounded-xl p-1"
              >
                <button
                  v-for="comp in compartments"
                  :key="comp.id"
                  type="button"
                  :data-testid="`compartment-option-${comp.id}`"
                  class="w-full min-h-[44px] px-2.5 rounded-lg text-left text-caption flex items-center justify-between gap-2"
                  :class="
                    store.selectedCompartmentId === comp.id
                      ? 'bg-[#FBF0EB] text-[#AE4722] font-semibold'
                      : 'text-[#2B2825] hover:bg-[#FAF8F4]'
                  "
                  @click="selectCompartmentFromMenu(comp.id)"
                >
                  <span class="truncate">{{ comp.name }}</span>
                  <span class="text-micro text-[#756F67]">{{ store.getItemsInCompartment(comp.id).length }} 件</span>
                </button>
              </div>
            </div>
          </div>

          <!-- 当前抽屉物品列表 -->
          <div v-if="focusedCompartmentItems.length === 0" class="py-8 text-center">
            <img
              :src="illuEmptyDrawer"
              alt="这格抽屉还空着"
              class="w-28 h-[84px] mx-auto mb-2.5 object-contain"
            />
            <div class="text-caption font-medium text-[#2B2825]">这格抽屉还空着</div>
            <div class="text-caption text-[#6E685F] mt-1">
              {{ isViewer ? '当前为只读访客，可切换其他储物格浏览' : '点下方居中「+」按钮，拍照或手动录入收纳' }}
            </div>
            <button
              v-if="!isViewer"
              type="button"
              data-testid="empty-drawer-add-btn"
              :disabled="store.isNetworkReadOnly"
              :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
              class="mt-3 px-3.5 py-1.5 rounded-full border border-[#D46B43]/60 text-[#AE4722] bg-[#FBF0EB]/60 hover:bg-[#FBF0EB] text-caption font-medium transition disabled:opacity-50 disabled:cursor-not-allowed"
              @click="selectTab('add')"
            >
              拍照或手动入库
            </button>
          </div>
          <div v-else class="mt-1">
            <div
              v-for="it in focusedCompartmentItems"
              :key="it.id"
              :data-testid="`item-row-${it.id}`"
              class="group min-h-[var(--row-h)] py-2 border-b border-[#F2EFE8] last:border-b-0 flex items-center gap-3"
              :class="{ 'opacity-60': Boolean(it.takenByName) }"
            >
              <div
                class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                :class="resolveItemBadgeVisual(it).ringClass"
                :style="{
                  backgroundColor: resolveItemBadgeVisual(it).bg,
                  color: resolveItemBadgeVisual(it).color
                }"
              >
                <span
                  class="w-4 h-4 inline-flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4"
                  v-html="resolveItemBadgeVisual(it).svg"
                />
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-1.5">
                  <span
                    class="text-body font-medium text-[#2B2825] truncate"
                    :class="{ 'line-through': Boolean(it.takenByName) }"
                  >
                    {{ it.name }}
                  </span>
                </div>
                <div class="text-caption text-[#756F67] mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span>{{ it.category }}</span>
                  <span>·</span>
                  <span>{{
                    it.takenByName ? `${it.takenByName} 拿走了` : `${it.updatedByName} 录入`
                  }}</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span
                  v-if="formatExpiryBadge(it.expireAt)"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-micro font-medium tabular-nums-strict"
                  :class="formatExpiryBadge(it.expireAt)!.badgeClass"
                >
                  <AlertTriangle
                    v-if="formatExpiryBadge(it.expireAt)!.status === 'expired'"
                    class="w-3 h-3 shrink-0"
                  />
                  <span
                    v-else-if="formatExpiryBadge(it.expireAt)!.status === 'today'"
                    class="w-1.5 h-1.5 rounded-full bg-[#C84B31] animate-pulse shrink-0"
                  />
                  <span
                    v-else-if="formatExpiryBadge(it.expireAt)!.status === 'soon'"
                    class="w-1.5 h-1.5 rounded-full bg-[#D99B26] shrink-0"
                  />
                  <span>{{ formatExpiryBadge(it.expireAt)!.label }}</span>
                </span>
                <span
                  v-if="it.seasonal"
                  class="px-2 py-0.5 rounded-full text-micro font-medium bg-[#FBF0EB] text-[#AE4722]"
                >
                  换季
                </span>
                <button
                  type="button"
                  :data-testid="`item-take-btn-${it.id}`"
                  :disabled="isViewer || store.isNetworkReadOnly"
                  :aria-disabled="isViewer || store.isNetworkReadOnly ? 'true' : undefined"
                  class="px-2.5 py-1 min-h-[44px] rounded-lg text-caption font-medium border transition"
                  :class="
                    isViewer || store.isNetworkReadOnly
                      ? 'bg-[#F3F1EC] border-[#E6E1D8] text-[#827B72] opacity-55 cursor-not-allowed'
                      : it.takenByName
                        ? 'border-[#D46B43] text-[#AE4722] bg-[#FBF0EB]'
                        : 'border-[#E6E1D8] text-[#756F67] hover:border-[#2B2825] hover:text-[#2B2825]'
                  "
                  @click="store.toggleTakeItem(it.id)"
                >
                  {{ it.takenByName ? '放回' : '拿走' }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- 房间大视野概览 -->
        <template v-else>
          <!-- E0-B 有屋企无房间：说明文案（主 CTA 在 3D 视口空态卡，避免重复入口） -->
          <div
            v-if="store.activeHousehold.rooms.length === 0"
            class="py-8 text-center flex flex-col items-center gap-2"
          >
            <img
              :src="illuEmptyRoom"
              alt="这个家还是空的"
              class="w-28 h-[84px] mx-auto object-contain"
            />
            <div class="text-h2 font-semibold text-[#2B2825]">这个家还是空的</div>
            <div class="text-caption text-[#6E685F]">在上方 3D 视口点「开始搭空间」，拉出第一个房间</div>
            <p v-if="!store.canEditSpace" class="text-caption text-[#827B72]">
              {{ builderReadOnlyHint(store.activeHousehold.myRole) }}
            </p>
          </div>
          <template v-else>
          <div class="pb-4 border-b border-[#EAE5DC]">
            <div class="flex items-center justify-between">
              <div>
                <span class="text-caption font-medium text-[#AE4722] tracking-wide">区间大视野</span>
                <h2 class="text-h1 font-semibold text-[#2B2825] mt-0.5">
                  {{ store.activeRoom.name }}空间概览
                </h2>
              </div>
              <span class="px-2.5 py-1 rounded-xl bg-[#F3F1EC] text-caption font-medium text-[#5E5850] tabular-nums-strict">
                {{ store.activeRoom.areaSqm }} m²
              </span>
            </div>

            <div class="grid grid-cols-3 gap-2 mt-3.5">
              <div class="p-2.5 rounded-xl bg-[#F8F6F1]">
                <div class="text-h2 font-semibold text-[#2B2825] tabular-nums-strict">{{ roomItems.length }}</div>
                <div class="text-micro text-[#5E5850]">已收纳物品</div>
              </div>
              <div class="p-2.5 rounded-xl bg-[#FDF5E6]">
                <div class="text-h2 font-semibold text-[#8E5D09] tabular-nums-strict">{{ roomExpCount }}</div>
                <div class="text-micro text-[#8E5D09]">30天内临期</div>
              </div>
              <div class="p-2.5 rounded-xl bg-[#FBF0EB]">
                <div class="text-h2 font-semibold text-[#AE4722] tabular-nums-strict">{{ roomSeasCount }}</div>
                <div class="text-micro text-[#AE4722]">换季物品</div>
              </div>
            </div>
          </div>

          <div
            v-if="store.activeRoom.furnitures.length === 0"
            data-testid="empty-room-no-furniture"
            class="py-6 text-center flex flex-col items-center gap-2"
          >
            <img
              :src="illuEmptyRoom"
              alt="房间已就绪，放点家具吧"
              class="w-28 h-[84px] mx-auto object-contain"
            />
            <div class="text-h2 font-semibold text-[#2B2825]">房间已就绪，放点家具吧</div>
            <div class="text-caption text-[#6E685F]">点一下就能把柜子放进房间，再拖着摆好</div>
            <button
              type="button"
              data-testid="space-builder-start"
              class="mt-1 w-full min-h-[48px] rounded-full bg-[#D46B43] text-white text-body font-semibold disabled:opacity-50"
              :disabled="!store.canEditSpace || store.isNetworkReadOnly"
              :aria-disabled="!store.canEditSpace || store.isNetworkReadOnly ? 'true' : undefined"
              @click="store.openSpaceEditor(2)"
            >
              开始搭空间
            </button>
            <p v-if="!store.canEditSpace" class="text-caption text-[#827B72]">
              {{ builderReadOnlyHint(store.activeHousehold.myRole) }}
            </p>
          </div>
          <div v-else class="mt-4">
            <div class="text-caption font-medium text-[#756F67] mb-2.5">
              点击下方家具或 3D 模型，放大查看内部分层存储
            </div>
            <div class="flex flex-col gap-2">
              <button
                v-for="fur in store.activeRoom.furnitures"
                :key="fur.id"
                type="button"
                class="w-full p-3.5 rounded-2xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/35 flex items-center justify-between text-left transition group"
                @click="store.focusFurniture(fur.id)"
              >
                <div>
                  <div class="text-body font-medium text-[#2B2825] group-hover:text-[#AE4722] transition">
                    {{ fur.name }}
                  </div>
                  <div class="text-caption text-[#6E685F] mt-0.5 tabular-nums-strict">
                    {{ fur.subtitle }} · {{ fur.compartments.length }} 格 · 共
                    {{ store.getItemsInFurniture(fur.id).length }} 件
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span
                    v-if="store.getItemsInFurniture(fur.id).filter((i) => isExpiringSoon(i)).length > 0"
                    class="px-2 py-0.5 rounded-full text-micro font-medium bg-[#FDF5E6] text-[#8E5D09] tabular-nums-strict"
                  >
                    {{ store.getItemsInFurniture(fur.id).filter((i) => isExpiringSoon(i)).length }} 临期
                  </span>
                  <ZoomIn class="w-4 h-4 text-[#6E685F] group-hover:text-[#AE4722] transition" />
                </div>
              </button>
            </div>
          </div>
          </template>
        </template>
      </template>

      <!-- TAB 2: 极速寻物 -->
      <template v-else-if="store.activeTab === 'search'">
        <h2 class="text-h2 font-semibold text-[#2B2825] mb-1">极速寻物捷径</h2>
        <p class="text-caption text-[#756F67] mb-4">点任意条目，3D 镜头自动切至对应房间并拉出抽屉</p>

        <div class="grid grid-cols-3 gap-2 mb-5">
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#FDF5E6] text-left hover:ring-1 hover:ring-[#D99B26] transition"
            @click="
              store.setLens('expiry');
              store.activeTab = 'space';
            "
          >
            <div class="text-h1 font-semibold text-[#8E5D09] tabular-nums-strict">{{ store.expiringCount }}</div>
            <div class="text-caption text-[#8E5D09] mt-0.5">临期预警</div>
          </button>
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#FBF0EB] text-left hover:ring-1 hover:ring-[#D46B43] transition"
            @click="
              store.setLens('seasonal');
              store.activeTab = 'space';
            "
          >
            <div class="text-h1 font-semibold text-[#AE4722] tabular-nums-strict">{{ store.seasonalCount }}</div>
            <div class="text-caption text-[#AE4722] mt-0.5">换季待理</div>
          </button>
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#F3F1EC] text-left hover:ring-1 hover:ring-[#2B2825]/30 transition"
            @click="
              store.inventoryFilter = 'taken';
              store.activeTab = 'inventory';
            "
          >
            <div class="text-h1 font-semibold text-[#2B2825] tabular-nums-strict">{{ takenCount }}</div>
            <div class="text-caption text-[#5E5850] mt-0.5">家人借出中</div>
          </button>
        </div>

        <div class="text-caption font-medium text-[#756F67] mb-2">高频常找物品（点击直达 3D 特写）</div>
        <div class="flex flex-col gap-1.5">
          <button
            v-for="it in store.activeItems.slice(0, 6)"
            :key="it.id"
            type="button"
            class="w-full p-3 rounded-xl border border-[#EFEBE3] hover:border-[#D46B43] hover:bg-[#FBF0EB]/35 flex items-center justify-between text-left transition"
            @click="store.locateItemIn3D(it.id)"
          >
            <div>
              <div class="text-caption font-medium text-[#2B2825]">{{ it.name }}</div>
              <div class="text-caption text-[#8D867C] mt-0.5">
                {{ store.locatePathForCompartment(it.compartmentId)?.room.name }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.furniture.shortName }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.compartment.name }}
              </div>
            </div>
            <ArrowUpRight class="w-4 h-4 text-[#D46B43]" />
          </button>
        </div>
      </template>

      <!-- TAB 3: 全屋物品清单 -->
      <template v-else-if="store.activeTab === 'inventory'">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-h2 font-semibold text-[#2B2825]">全屋物品清单</h2>
          <span class="text-caption text-[#756F67]">共 {{ filteredInventory.length }} 件</span>
        </div>

        <!-- P0-3 PKG-04：AI 每日余量要（服务端真值）+ 批量入库入口 -->
        <div class="flex items-center gap-2 flex-wrap mb-3">
          <span
            v-if="store.aiQuota"
            data-testid="ai-quota-badge"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FDF5E6] text-caption font-semibold text-[#8E5D09] tabular-nums-strict"
          >
            <Sparkles class="w-3.5 h-3.5" />
            今日剩余 {{ store.aiQuota.dailyRemaining }}/{{ store.aiQuota.dailyLimit }}
          </span>
          <span
            v-else
            data-testid="ai-quota-badge-empty"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3F1EC] text-caption font-medium text-[#756F67]"
          >
            <Sparkles class="w-3.5 h-3.5" />
            AI 余量待同步
          </span>
          <button
            v-if="!isViewer"
            type="button"
            data-testid="batch-ingest-entry"
            data-open-task="bulkImport"
            :disabled="store.isNetworkReadOnly"
            :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
            class="ml-auto px-3 py-1 rounded-full bg-[#2B2825] text-white text-caption font-semibold min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
            @click="store.openBatchIngest()"
          >
            批量入库
          </button>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap mb-4">
          <button
            v-for="f in [
              { k: 'all', l: `全部 (${store.activeItems.length})` },
              { k: 'expiry', l: '临期优先' },
              { k: 'seasonal', l: '换季' },
              { k: 'taken', l: '借出中' }
            ] as const"
            :key="f.k"
            type="button"
            class="px-3 py-1.5 rounded-full text-caption font-medium transition"
            :class="
              store.inventoryFilter === f.k
                ? 'bg-[#2B2825] text-white'
                : 'bg-[#F3F1EC] text-[#756F67] hover:text-[#2B2825]'
            "
            @click="store.inventoryFilter = f.k"
          >
            {{ f.l }}
          </button>
        </div>

        <div v-if="filteredInventory.length === 0" class="py-8 text-center">
          <img
            :src="illuHealthyClear"
            alt="一切井井有条"
            class="w-28 h-[84px] mx-auto mb-2.5 object-contain"
          />
          <div class="text-caption font-medium text-[#2B2825]">一切井井有条</div>
          <div class="text-caption text-[#6E685F] mt-1">当前筛选条件下暂无物品</div>
          <button
            v-if="store.inventoryFilter !== 'all'"
            type="button"
            class="mt-3 px-3.5 py-1.5 rounded-full bg-[#F3F1EC] hover:bg-[#EAE6DE] text-caption font-medium text-[#5E5850] transition"
            @click="store.inventoryFilter = 'all'"
          >
            查看全屋全部物品
          </button>
        </div>
        <div v-else class="flex flex-col divide-y divide-[#F2EFE8]">
          <div
            v-for="it in filteredInventory"
            :key="it.id"
            :data-testid="`item-row-${it.id}`"
            class="min-h-[var(--row-h)] py-2 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-[#FAF8F4] -mx-2 px-2 rounded-xl transition"
            @click="store.locateItemIn3D(it.id)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <div
                class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                :class="resolveItemBadgeVisual(it).ringClass"
                :style="{
                  backgroundColor: resolveItemBadgeVisual(it).bg,
                  color: resolveItemBadgeVisual(it).color
                }"
              >
                <span
                  class="w-4 h-4 inline-flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4"
                  v-html="resolveItemBadgeVisual(it).svg"
                />
              </div>
              <div class="min-w-0">
                <div
                  class="text-body font-medium text-[#2B2825] truncate"
                  :class="{ 'line-through opacity-65': Boolean(it.takenByName) }"
                >
                  {{ it.name }}
                </div>
                <div class="text-caption text-[#756F67] mt-0.5 truncate">
                  {{ store.locatePathForCompartment(it.compartmentId)?.room.name }} ·
                  {{ store.locatePathForCompartment(it.compartmentId)?.furniture.shortName }}
                  {{ it.takenByName ? ` · ${it.takenByName}使用中` : '' }}
                </div>
                <div
                  v-if="it.batchId"
                  :data-testid="`item-batch-badge-${it.id}`"
                  class="text-micro text-[#8E5D09] mt-0.5 truncate"
                >
                  批量批次 {{ it.batchId }}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span
                v-if="formatExpiryBadge(it.expireAt) && isExpiringSoon(it)"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-micro font-medium tabular-nums-strict"
                :class="formatExpiryBadge(it.expireAt)!.badgeClass"
              >
                <AlertTriangle
                  v-if="formatExpiryBadge(it.expireAt)!.status === 'expired'"
                  class="w-3 h-3 shrink-0"
                />
                <span
                  v-else-if="formatExpiryBadge(it.expireAt)!.status === 'today'"
                  class="w-1.5 h-1.5 rounded-full bg-[#C84B31] animate-pulse shrink-0"
                />
                <span
                  v-else
                  class="w-1.5 h-1.5 rounded-full bg-[#D99B26] shrink-0"
                />
                <span>{{ formatExpiryBadge(it.expireAt)!.label }}</span>
              </span>
              <LocateFixed class="w-3.5 h-3.5 text-[#6E685F]" />
              <button
                v-if="!isViewer"
                type="button"
                :data-testid="`item-edit-btn-${it.id}`"
                data-open-task="itemEdit"
                :disabled="store.isNetworkReadOnly"
                :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
                class="px-2 py-1 rounded-lg text-micro font-medium border border-[#E6E1D8] text-[#756F67] hover:border-[#D46B43] hover:text-[#AE4722] transition disabled:opacity-50 disabled:cursor-not-allowed"
                @click.stop="store.openItemLifecycle(it.id)"
              >
                编辑
              </button>
            </div>
          </div>
        </div>
      </template>

      <!-- TAB 4: 家与我（跨多家庭成员与角色） -->
      <template v-else>
        <div class="flex items-center justify-between gap-2 mb-1">
          <h2 class="text-h2 font-semibold text-[#2B2825]">
            {{ store.activeHousehold.name }} · 共享成员
          </h2>
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-micro font-medium"
            :class="
              store.backendMode === 'online'
                ? 'bg-[#EEF5EE] text-[#3F6B42]'
                : 'bg-[#EFECE6] text-[#5E5850]'
            "
          >
            <span
              v-if="store.backendMode === 'online'"
              class="w-1.5 h-1.5 rounded-full bg-[#3F6B42]"
            />
            <CloudOff v-else class="w-3 h-3" />
            <span>{{ syncStatusLabel }}</span>
          </span>
        </div>
        <div class="mb-3 flex items-center gap-2 flex-wrap">
          <p class="text-caption text-[#756F67] flex items-center gap-1.5 flex-wrap min-w-0">
            <span>当前账号：{{ store.currentUser.nickname }} ({{ store.currentUser.username }})</span>
            <span>·</span>
            <span>在本屋企身份：</span>
            <span
              class="px-2 py-0.5 rounded-md text-micro font-medium"
              :class="getRoleBadgeClass(store.activeHousehold.myRole)"
            >
              {{ formatRoleLabel(store.activeHousehold.myRole, true) }}
            </span>
          </p>
          <button
            type="button"
            data-testid="logout-btn"
            class="ml-auto px-3 min-h-[44px] rounded-xl bg-white border border-[#E6E1D8] hover:border-[#D46B43] text-caption font-medium text-[#6E685F] flex items-center justify-center gap-1.5 transition"
            @click="store.logout()"
          >
            <LogOut class="w-3.5 h-3.5 text-[#AE4722]" />
            <span>退出登录</span>
          </button>
        </div>

        <!-- 多家庭账号快速切换体验（仅开发调试或环境变量开启时渲染） -->
        <div v-if="showDemoSwitcher" class="flex items-center gap-1.5 flex-wrap mb-3.5">
          <span class="text-micro text-[#6E685F]">切换体验成员:</span>
          <button
            v-for="acc in [
              { u: 'demo', label: '我 (demo)' },
              { u: 'mom', label: '妈妈 (mom)' },
              { u: 'dad', label: '爸爸 (dad)' }
            ] as const"
            :key="acc.u"
            :data-testid="`account-switch-${acc.u}`"
            type="button"
            class="px-2.5 py-1 rounded-lg text-micro font-medium border transition"
            :class="
              store.currentUser.username === acc.u
                ? 'bg-[#2B2825] text-white border-[#2B2825]'
                : 'bg-white text-[#756F67] border-[#E6E1D8] hover:border-[#D46B43]'
            "
            @click="store.switchDemoAccount(acc.u)"
          >
            {{ acc.label }}
          </button>
        </div>

        <div class="flex items-center gap-3 p-3.5 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] mb-5">
          <div
            v-for="m in store.activeHousehold.members"
            :key="m.userId"
            class="flex flex-col items-center gap-1"
          >
            <div
              class="w-10 h-10 rounded-full text-body font-semibold text-white flex items-center justify-center shadow-sm"
              :style="{ background: m.avatarBg }"
            >
              {{ m.initials }}
            </div>
            <span class="text-caption text-[#2B2825] font-medium">{{ m.name }}</span>
            <span
              class="px-1.5 py-0.5 rounded text-micro font-medium"
              :class="getRoleBadgeClass(m.role)"
            >
              {{ formatRoleLabel(m.role) }}
            </span>
          </div>

          <button
            v-if="!isViewer"
            type="button"
            data-testid="invite-btn"
            :disabled="store.isNetworkReadOnly"
            :aria-disabled="store.isNetworkReadOnly ? 'true' : undefined"
            class="ml-auto px-3 py-2 rounded-xl bg-white border border-[#E6E1D8] hover:border-[#D46B43] text-caption font-medium text-[#2B2825] flex items-center gap-1.5 transition disabled:opacity-50 disabled:cursor-not-allowed"
            @click="store.createInviteCode()"
          >
            <UserPlus class="w-3.5 h-3.5 text-[#AE4722]" />
            <span>邀请家人</span>
          </button>
        </div>

        <!-- PKG-02：家庭管理入口（成员 RBAC / 邀请码 / 退出 / 转让 / 解散） -->
        <button
          type="button"
          data-testid="household-manage-entry"
          data-open-task="household"
          class="w-full min-h-[44px] mb-5 px-3.5 rounded-2xl bg-white border border-[#E6E1D8] hover:border-[#D46B43] text-caption font-medium text-[#2B2825] flex items-center justify-between transition"
          @click="store.householdManageOpen = true"
        >
          <span class="flex items-center gap-1.5">
            <Settings class="w-3.5 h-3.5 text-[#AE4722]" />
            家庭管理
          </span>
          <span class="text-micro text-[#756F67]">
            {{ isViewer ? '查看成员 · 退出屋企' : '成员 · 邀请码 · 屋企设置' }}
          </span>
        </button>

        <div class="text-caption font-medium text-[#756F67] mb-2.5">最近物品拿取与入库动态</div>
        <div class="flex flex-col gap-2.5">
          <div
            v-for="log in store.activeHousehold.logs"
            :key="log.id"
            class="p-3 rounded-xl border border-[#F0ECE4] bg-white"
          >
            <div class="flex items-center justify-between text-caption text-[#6E685F]">
              <span class="font-medium text-[#2B2825]">{{ log.member }}</span>
              <span>{{ log.time }}</span>
            </div>
            <div class="text-caption text-[#2B2825] mt-1">{{ log.action }}</div>
            <div class="text-micro text-[#6E685F] mt-1">{{ log.roomLabel }}</div>
          </div>
        </div>
      </template>
    </div>

    <!-- 底部 5-Tab 极简细线导航（合并唯一居中赤陶 + 入库入口，适配 Android Safe Area） -->
    <nav
      v-if="!kbOpen"
      data-testid="tab-bar"
      class="shrink-0 min-h-[var(--tab-bar-h)] pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-[#EAE5DC] px-2 flex items-center justify-around"
    >
      <button
        type="button"
        data-testid="tab-space"
        class="flex flex-col items-center justify-center gap-1 w-14 min-h-[44px] py-1 transition"
        :class="store.activeTab === 'space' ? 'text-[#AE4722]' : 'text-[#6E685F] hover:text-[#2B2825]'"
        @click="selectTab('space')"
      >
        <Box class="w-5 h-5 stroke-[1.75]" />
        <span class="text-micro font-medium">3D 空间</span>
      </button>
      <button
        type="button"
        data-testid="tab-search"
        class="flex flex-col items-center justify-center gap-1 w-14 min-h-[44px] py-1 transition"
        :class="store.activeTab === 'search' ? 'text-[#AE4722]' : 'text-[#6E685F] hover:text-[#2B2825]'"
        @click="selectTab('search')"
      >
        <Search class="w-5 h-5 stroke-[1.75]" />
        <span class="text-micro font-medium">搜物</span>
      </button>
      <button
        type="button"
        data-testid="tab-add-btn"
        data-open-task="scan"
        :disabled="store.isNetworkReadOnly"
        :aria-disabled="isViewer || store.isNetworkReadOnly ? 'true' : undefined"
        class="flex items-center justify-center w-12 h-11 rounded-2xl transition"
        :class="
          isViewer || store.isNetworkReadOnly
            ? 'bg-[#F3F1EC] text-[#827B72] border border-[#E6E1D8] opacity-55 cursor-not-allowed'
            : 'bg-[#D46B43] hover:bg-[#BE5B35] active:scale-95 text-white shadow-md shadow-[#D46B43]/25'
        "
        :title="isViewer ? '访客仅可查看' : store.isNetworkReadOnly ? store.offlineWriteHint : '拍照或手动快速入库'"
        @click="selectTab('add')"
      >
        <Plus class="w-5 h-5 stroke-[2]" />
      </button>
      <button
        type="button"
        data-testid="tab-inventory"
        class="flex flex-col items-center justify-center gap-1 w-14 min-h-[44px] py-1 transition"
        :class="store.activeTab === 'inventory' ? 'text-[#AE4722]' : 'text-[#6E685F] hover:text-[#2B2825]'"
        @click="selectTab('inventory')"
      >
        <ListChecks class="w-5 h-5 stroke-[1.75]" />
        <span class="text-micro font-medium">清单</span>
      </button>
      <button
        type="button"
        data-testid="tab-family"
        class="flex flex-col items-center justify-center gap-1 w-14 min-h-[44px] py-1 transition"
        :class="store.activeTab === 'family' ? 'text-[#AE4722]' : 'text-[#6E685F] hover:text-[#2B2825]'"
        @click="selectTab('family')"
      >
        <Users class="w-5 h-5 stroke-[1.75]" />
        <span class="text-micro font-medium">家与我</span>
      </button>
    </nav>
  </aside>
</template>
