<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { AlertTriangle, CloudOff, RefreshCw } from 'lucide-vue-next';
import AuthPanel from '@/components/AuthPanel.vue';
import SplashScreen from '@/components/SplashScreen.vue';
import TopOverlayBar from '@/components/TopOverlayBar.vue';
import StatusStrip from '@/components/StatusStrip.vue';
import RoomScrubber from '@/components/RoomScrubber.vue';
import SpaceCanvas from '@/components/SpaceCanvas.vue';
import BottomSheetPanel from '@/components/BottomSheetPanel.vue';
// C 组主包拆分（docs/eng/bundle-split-plan-2026-12-11.md §2.1）：房间/家具/抽屉编辑器
// 只在顶栏「编辑空间」里按需打开，静态 import 时它独占 20 kB 常驻主 chunk。
// 与 ItemLifecycleSheet/BatchIngestSheet 同一写法，首次打开才拉 chunk。
// Phase B-2：「搭空间」向导（SpaceBuilder）占 spaceEdit 槽位；仍按需异步加载，
// 主 chunk 不因新增向导逻辑而膨胀（预算门禁 225,280 B）。
const SpaceBuilderSheet = defineAsyncComponent(() => import('@/components/SpaceBuilderSheet.vue'));
// C 组主包拆分 §2.2：家庭管理面板是低频入口（顶栏菜单 → 家庭），邀请/推送逻辑在 store 里，
// 不在组件内，拆成异步 chunk 不影响推送处理。
const HouseholdManageSheet = defineAsyncComponent(() => import('@/components/HouseholdManageSheet.vue'));
// C 组主包拆分 §2.4：AI 拍照入库面板（相机拍/相册选/扫描结果）同样只在用户主动打开时用，
// 组件内探针逻辑有 DEV 守卫，动态化不改变产物内容（guard:prod-probes 仍 0 命中）。
const PhotoScanModal = defineAsyncComponent(() => import('@/components/PhotoScanModal.vue'));
// C 组主包拆分 §2.5：搜索面板 → 异步 + 顶栏 pointerdown 预热（见 TopOverlayBar.prewarmSearchPanel）。
// 风险点：面板内部「打开即聚焦」是 watch(searchOpen)+nextTick+rAF 两帧校正（A 组已修），
// 异步化只改变挂载时机，不改变这段逻辑；必须靠 09/09b 矩阵与 01 Baseline 3 的焦点断言守。
const SearchPanel = defineAsyncComponent(() => import('@/components/SearchPanel.vue'));
// P0-3 PKG-04：物品编辑/移动/删除与批量入库面板只在「全屋物品清单」里按需打开，
// 用异步组件拆到独立 chunk——主入口 chunk 有 220 KiB 预算门禁（CI），
// 两条低频面板不该把首屏包体顶过门线。
const ItemLifecycleSheet = defineAsyncComponent(() => import('@/components/ItemLifecycleSheet.vue'));
const BatchIngestSheet = defineAsyncComponent(() => import('@/components/BatchIngestSheet.vue'));
import { useSpaceStore } from '@/stores/useSpaceStore';
import { requestCloseActiveEditSession } from '@/services/editSession';
import { requestCloseActiveBuilderSession } from '@/services/builderSession';

const store = useSpaceStore();

/**
 * 开发/E2E 钩子开关：与 SpaceCanvas 的只读探针同一口径（vite dev 或显式 VITE_E2E_HOOKS=true）。
 * 生产构建里 `import.meta.env.DEV` 被折叠为 false，条件整体为 false →
 * 下面的动态 import 连同 `src/dev/e2eStateOverrides.ts`（`?state=offline` 与 `__stowTest`）
 * 一起被摇树掉，dist 里既无该 chunk 也无关键字（见报告 §dist grep）。
 */
const DEV_HARNESS_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === 'true';

onMounted(async () => {
  await store.bootstrap();
  if (!DEV_HARNESS_ENABLED) return;
  const harness = await import('@/dev/e2eStateOverrides');
  harness.installE2eStateOverrides(store);
});

/** 任务层统一 Escape 退出（含被顶掉后残留的情形）；SearchPanel 内部的同键监听幂等 */
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  // 键盘态编辑卡片优先：它可能要先弹「放弃修改？」二次确认（R4），
  // 不能像以前那样直接 closeTask，否则未保存内容会被静默丢弃。
  if (requestCloseActiveEditSession()) return;
  if (store.overlayTask === 'spaceEdit' && requestCloseActiveBuilderSession()) return;
  if (store.overlayTask === 'none') return;
  store.closeTask();
}

onMounted(() => window.addEventListener('keydown', onWindowKeydown));
onUnmounted(() => window.removeEventListener('keydown', onWindowKeydown));

/** 主界面仅在已登录（online）或显式演示模式（mock）下渲染 */
const showMainShell = computed(
  () => store.authState === 'authenticated' || store.authState === 'mock'
);
const showAuthPanel = computed(() => store.authState === 'unauthenticated');
const showBootError = computed(() => store.authState === 'error');
/**
 * 启动页是否存在于 DOM（item:71 / 09d）：只有两种情形——
 *  1. `authBooting`：还在判定登录状态；
 *  2. `splashReplayMounted` **且**主界面已就位：登录后的「重播启动页」品牌回放（装饰层，pointer-events-none）。
 * 未登录 / 致命错误 / 登出后两个条件都不成立 → 启动页整棵子树不在 DOM 里，
 * 阻断层（AuthPanel 或 boot-error-panel）是唯一可交互层，不依赖 z 或 DOM 顺序。
 */
const showSplash = computed(
  () => store.authBooting || (store.splashReplayMounted && showMainShell.value)
);
/** 演示模式入口只在开发态或 VITE_USE_MOCK 下渲染，生产构建不暴露 */
const demoEntryEnabled = computed(
  () => import.meta.env.DEV || import.meta.env.VITE_USE_MOCK === 'true'
);

function handleViewportBackgroundClick(): void {
  store.alertPopoverOpen = false;
}
</script>

<template>
  <div
    class="flex flex-col md:flex-row h-full w-full overflow-hidden bg-[#F3F1EC]"
    @click="handleViewportBackgroundClick"
  >
    <!-- 未登录：认证面板（不再有 demo 自动登录） -->
    <AuthPanel v-if="showAuthPanel" />

    <!-- 后端不可达 / 500：显式错误态 + 重试，绝不静默回落 mock -->
    <section
      v-else-if="showBootError"
      data-testid="boot-error-panel"
      class="fixed inset-0 z-[var(--z-blocker)] studio-grid flex flex-col items-center justify-center px-6 text-center"
    >
      <div class="w-full max-w-sm p-5 rounded-3xl bg-white border border-[#EAE5DC] shadow-sm">
        <div class="w-11 h-11 mx-auto rounded-2xl bg-[#FDECE8] flex items-center justify-center text-[#B03720]">
          <CloudOff class="w-5 h-5" />
        </div>
        <h2 class="mt-3 text-h2 font-semibold text-[#2B2825]">暂时无法连接服务端</h2>
        <p data-testid="boot-error-message" class="mt-1.5 text-label leading-relaxed text-[#756F67]">
          {{ store.bootstrapError }}
        </p>
        <button
          type="button"
          data-testid="boot-retry-btn"
          class="mt-4 w-full flex items-center justify-center gap-1.5 min-h-[44px] rounded-2xl bg-[#2B2825] text-white text-body font-semibold"
          @click="store.bootstrap()"
        >
          <RefreshCw class="w-4 h-4" />
          <span>重试连接</span>
        </button>
        <button
          v-if="demoEntryEnabled"
          type="button"
          data-testid="enter-demo-mode-btn"
          class="mt-2 w-full flex items-center justify-center gap-1.5 min-h-[44px] rounded-2xl bg-white border border-[#E6E1D8] text-[#6E685F] text-caption font-medium"
          @click="store.enterDemoMode()"
        >
          <AlertTriangle class="w-3.5 h-3.5 text-[#D99B26]" />
          <span>进入演示模式（本地 Mock）</span>
        </button>
      </div>
    </section>

    <!-- 已登录 / 演示模式：既有主界面 -->
    <template v-if="showMainShell">
      <!-- 主 3D 建筑视口（随移动端底部 Sheet 高度动态伸缩） -->
      <div class="relative flex-1 min-h-[18vh] md:h-full studio-grid overflow-hidden flex flex-col">
        <TopOverlayBar />
        <StatusStrip />
        <RoomScrubber />
        <SpaceCanvas />
      </div>

      <BottomSheetPanel />
      <HouseholdManageSheet
        :open="store.householdManageOpen"
        @close="store.householdManageOpen = false"
        @changed="store.refreshActiveSnapshot()"
      />
      <PhotoScanModal />
      <ItemLifecycleSheet />
      <BatchIngestSheet />
      <SpaceBuilderSheet />

      <!-- 任务型浮层：搜索面板（z-task 60，全局单例之一） -->
      <SearchPanel />
    </template>

    <!--
      启动页的存在由 authBooting（登录态判定窗口）状态决定，不参与 z / DOM 顺序竞争（item:71 / 09d）：
      判定一有结论（未登录 → AuthPanel；已登录 → 主界面；不可达 → boot-error-panel）就把启动页
      整棵子树从 DOM 移除，因此阻断层最多只有一个可交互层。
      `splashReplayMounted` 只给登录后顶栏的「重播启动页」品牌回放用，且需要主界面已就位（showSplash），
      那个状态不可能与登录面板 / 错误面板并存。
      Toast(z-toast=80) 排在最后但 z 更低，始终在阻断层之下。
    -->
    <SplashScreen v-if="showSplash" />

    <!-- Toast 轻提示（data-testid 供 golden 用例等「瞬态提示消失」再截图，不改变任何渲染） -->
    <div
      data-testid="toast"
      class="fixed top-5 left-1/2 -translate-x-1/2 z-[var(--z-toast)] bg-[#2B2825] text-white text-caption font-medium px-4 py-2.5 rounded-full shadow-xl pointer-events-none transition-all duration-300"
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
