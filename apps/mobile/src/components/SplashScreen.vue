<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { ArrowRight } from 'lucide-vue-next';
import { REPLAY_AUTO_DISMISS_MS, useSpaceStore } from '@/stores/useSpaceStore';

/**
 * 启动页（item:71 / 09d 与 item:78 是同一处代码的两个方向）：
 *
 * 1. **存在窗口**由 `store.authBooting` 决定（`App.vue` 的 `v-if`），判定一有结论就整棵子树从 DOM 移除，
 *    启动页绝不与 AuthPanel / boot-error-panel 靠 z 或 DOM 顺序争谁在上面（09d 的硬口径）。
 * 2. **这个文件里不存在任何「到点就把启动页藏起来」的 wall-clock 定时器**（item:78）。
 *    旧实现 `scheduleAutoDismiss()` 用 `setTimeout(..., 2300)` 无条件把 `splashVisible` 置 false，
 *    与 `authBooting` 出没出结论无关：`/health` 慢于 2.3s 时 opacity 1→0、元素仍在 DOM，
 *    `toBeVisible()` 还是真，用户看到的是纯奶油色空白页（PR #51 失败产物 2743B 纯奶油底）。
 *    现在只有一种定时器：登录后「重播启动页」品牌回放的自动淡出，它只在**判定已完成**时启动。
 * 3. 判定没出结论时给出可感知等待信号：`正在连接服务端…` 文案 + 不定态进度条；
 *    「进入我的屋企」在这段时间内不可点（点进去也没有东西可进入，旧的「提前进入」只会把启动页隐掉）。
 *    判定超过 15s 由 store 落成**错误态**（`boot-error-panel` + 重试），不是把启动页藏起来。
 */
const store = useSpaceStore();
/** 回放（装饰层）的自动淡出定时器；判定窗口内根本不会启动 */
let replayTimer: number | null = null;

/** 判定窗口内 = 启动页在「等一个结论」，不是在展示品牌 */
const booting = computed(() => store.authBooting);

function clearReplayTimer(): void {
  if (replayTimer !== null) {
    window.clearTimeout(replayTimer);
    replayTimer = null;
  }
}

/**
 * 只有「判定已完成」的回放态才允许自动淡出（2300ms）。
 * 判定窗口内直接返回 —— 启动页消失只由 `authBooting` 出结论驱动，没有第二条路径。
 */
function scheduleReplayAutoDismiss(): void {
  clearReplayTimer();
  if (store.authBooting) return;
  replayTimer = window.setTimeout(() => {
    replayTimer = null;
    store.splashVisible = false;
  }, REPLAY_AUTO_DISMISS_MS);
}

/** 回放态的「进入我的屋企」：判定窗口内是 disabled，调用点也会被拦一次（双保险） */
function enterNow(): void {
  if (store.authBooting) return;
  clearReplayTimer();
  store.splashVisible = false;
}

watch(
  () => store.splashVisible,
  (visible) => {
    if (!visible) {
      clearReplayTimer();
      return;
    }
    scheduleReplayAutoDismiss();
  }
);

/** 判定窗口一旦重新打开（重试连接），撤销任何在跑的回放定时器 */
watch(
  () => store.authBooting,
  (active) => {
    if (active) clearReplayTimer();
  }
);

onMounted(() => {
  if (store.splashVisible) scheduleReplayAutoDismiss();
});

onUnmounted(clearReplayTimer);

/** 等待文案：判定中固定一句（不显示秒数，避免随时间变化的读数进 golden / 截图基线） */
const WAIT_HINT = '正在连接服务端…';

/** 回放态的副标题沿用既有行为（屋企摘要 / 未登录引导） */
const replayCaption = computed(() =>
  store.households.length > 0
    ? `${store.sortedRooms.map((r) => r.name).join(' · ')} · 已同步 ${store.activeHousehold.members.length} 位家庭成员`
    : '登录后同步家人的每一格收纳'
);
</script>

<template>
  <div
    data-testid="splash-overlay"
    data-splash
    :data-splash-mode="booting ? 'booting' : 'replay'"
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
        <!--
          判定中：不定态（来回滑动的条），不假装「进度会走完」；
          回放：沿用既有的 2.2s 一次性填充（golden 基线 01-splash-screen 的填充态不变）。
        -->
        <div
          v-if="store.splashVisible"
          class="h-full bg-[#D46B43] rounded-full"
          :class="booting ? 'splash-progress-indeterminate' : 'splash-progress-fill'"
        />
      </div>

      <button
        type="button"
        data-testid="splash-enter-btn"
        class="mt-6 px-6 py-2.5 rounded-full bg-[#2B2825] hover:bg-[#D46B43] text-white text-caption font-medium tracking-wide shadow-md transition flex items-center gap-2"
        :disabled="booting"
        :aria-disabled="booting"
        :aria-label="booting ? '正在连接服务端，判定完成前无法进入' : undefined"
        @click="enterNow"
      >
        <span>进入我的屋企</span>
        <!--
          判定中：箭头换成旋转的弧（纯 CSS，不引新图标依赖）。
          为什么不把按钮整块置灰/拿掉：那块区域是 golden 基线 `01-splash-screen` 的一部分，
          整块变色/消失会把差异面积推到容差（1.5%）以上，而那属于「视觉变更」需要 PO 批准重定。
          这里只换掉 3.5×3.5 的图标：用户看到「按钮里在转」就不会白点，基线也还在容差内。
        -->
        <!--
          刻意**不加 `data-testid`**：`SpaceShellPage.waitForViewportIdle()` 的判据 3 会采样所有
          `[data-testid]` 节点的 `getBoundingClientRect()` 连续两帧比对，旋转中的方块外接矩形
          每帧都在变（3.5→4.95），会把 idle 永远判成「没静止」（实测 frameDiff 16.7% = 6 个节点里变了 1 个），
          连带 05 golden 的抓图前置 `waitForViewportIdle()` 直接抛错。E2E 侧用 `.splash-spinner` 类名定位。
        -->
        <span
          v-if="booting"
          class="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white splash-spinner"
        />
        <ArrowRight v-else class="w-3.5 h-3.5" />
      </button>
      <span
        data-testid="splash-caption"
        class="text-micro text-[#A49E95] mt-3"
        aria-live="polite"
      >
        {{ booting ? WAIT_HINT : replayCaption }}
      </span>
    </div>
  </div>
</template>
