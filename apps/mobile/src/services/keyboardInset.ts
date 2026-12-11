import { reactive, readonly } from 'vue';

/**
 * 键盘 / IME 避让 inset 桥（issue #41 §1.6 / §6.2 R4 / §8.5 第 14 条 · B 组 B1–B3）。
 *
 * 链路（必须是真的原生事件驱动，不是「猜一次高度」）：
 *   `@capacitor/keyboard`（`resize: 'none'`，见 capacitor.config.ts）
 *     → `keyboardWillShow / keyboardDidShow / keyboardWillHide / keyboardDidHide`
 *     → {@link applyKeyboardInset}：写 `html[data-kb="open"]` + `html { --kb-h: Npx }`
 *     → CSS：底部 5-Tab 隐藏、面板 `bottom: var(--kb-h)`、保存条 `bottom: var(--kb-h)`。
 *
 * 三条设计约束：
 *  1. **只用 `resize: 'none'`**（§1.6）：`resize: 'body'` 会让 `vh` 在动画期间反复跳变，
 *     面板高度跟着抖；这里把「键盘占多少」收敛成一个 CSS 变量，高度重算交给 CSS。
 *  2. **取 `visualViewport` 与原生高度的较大值**（§1.6）：Android 各家 ROM 的
 *     `keyboardHeight` 与 `visualViewport` 收缩量不一定相等，取 max 保证输入框一定不被压住；
 *     两者都为 0 时视为「没键盘」，`data-kb` 直接摘掉（不写 `open` + `--kb-h: 0px` 之外的状态）。
 *  3. **动效结束后再校正一次**（R4）：`keyboardDidShow` +250ms 对当前焦点字段再做一次
 *     `scrollIntoView({ block: 'center' })`，因为 will-show 时键盘还没落位、容器高度还在变。
 *
 * `@capacitor/keyboard` 走**动态 import**：Web / E2E 预览里根本用不到它，
 * 静态 import 会让这几 KB 常驻主 chunk（本组体积口径只认「主 chunk + 首屏 eager 闭包」）。
 */

/** `html[data-kb]` 的取值：只有键盘真的在的时候才 `open`，其余情况属性整个摘掉 */
export const KB_ATTR = 'data-kb';
export const KB_ATTR_OPEN = 'open';
/** CSS 变量名：键盘占位高度（px）。默认 `0px`（style.css 的 `:root`） */
export const KB_HEIGHT_VAR = '--kb-h';
/** R4 要求的二次校正延迟：`keyboardDidShow` 之后再等 250ms */
export const KB_DID_SHOW_RECHECK_MS = 250;

/** 触发本次 inset 变更的来源，日志/断言里要能一眼看出是原生事件还是别的 */
export type KeyboardInsetSource =
  | 'keyboardWillShow'
  | 'keyboardDidShow'
  | 'keyboardWillHide'
  | 'keyboardDidHide'
  | 'visualViewport'
  | 'test'
  | 'none';

export interface KeyboardInsetSnapshot {
  open: boolean;
  height: number;
  source: KeyboardInsetSource;
  /** 收到过的事件条数（E2E / 报告里的「事件日志」计数） */
  events: number;
  /** 最近一次事件的串行日志，格式 `seq:source:height`，最多 20 条 */
  log: string[];
}

const MAX_LOG = 20;

const state = reactive<KeyboardInsetSnapshot>({
  open: false,
  height: 0,
  source: 'none',
  events: 0,
  log: []
});

/** 只读快照：组件读 `open/height`，测试读 `log` */
export const keyboardInset = readonly(state);

/**
 * `visualViewport` 收缩出来的键盘占位高度（px，向下取整，负值归 0）。
 *
 * `visualViewport` 在 WebView 里可能因「地址栏收起 / 双指缩放 / 键盘」三者任一变化，
 * 所以只在**原生事件缺失**（纯 Web 预览）或作为 max 的一项时使用，不单独作为真值。
 */
export function viewportKeyboardInset(): number {
  if (typeof window === 'undefined') return 0;
  const vv = window.visualViewport;
  if (!vv) return 0;
  const inset = window.innerHeight - (vv.height + vv.offsetTop);
  return Number.isFinite(inset) && inset > 0 ? Math.round(inset) : 0;
}

/**
 * 原生高度与 visualViewport 收缩量取较大值（§1.6「取较大值」）。
 * 两者都 <1px 视为 0：避免亚像素抖动把 `data-kb` 来回翻。
 */
export function resolveKeyboardInset(nativeHeight: number, viewportInset: number): number {
  const native = Number.isFinite(nativeHeight) ? Math.max(0, Math.round(nativeHeight)) : 0;
  const viewport = Number.isFinite(viewportInset) ? Math.max(0, Math.round(viewportInset)) : 0;
  const resolved = Math.max(native, viewport);
  return resolved >= 1 ? resolved : 0;
}

/**
 * 最近一次**原生**上报的键盘高度（px）。`visualViewport` 兜底只能抬高、不能覆盖它——
 * 否则键盘开着时一次「地址栏收起」的 viewport resize 就会把 `--kb-h` 归零。
 */
let nativeKeyboardHeight = 0;

/**
 * 唯一写入口：把键盘占位写到 DOM（`html[data-kb]` + `--kb-h`），并更新只读快照。
 * 原生监听、visualViewport 兜底、E2E 注入三条路径都走这里，保证行为一致。
 *
 * 返回最终生效的 px（0 = 键盘已收起）。
 */
export function applyKeyboardInset(
  rawHeight: number,
  source: KeyboardInsetSource,
  viewportInset: number = viewportKeyboardInset()
): number {
  nativeKeyboardHeight = Number.isFinite(rawHeight) ? Math.max(0, Math.round(rawHeight)) : 0;
  return commitKeyboardInset(source, viewportInset);
}

/** 只按当前 `nativeKeyboardHeight` + 当前 viewport 重算一次（不改原生高度） */
function commitKeyboardInset(
  source: KeyboardInsetSource,
  viewportInset: number = viewportKeyboardInset()
): number {
  const height = resolveKeyboardInset(nativeKeyboardHeight, viewportInset);
  const open = height > 0;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.setProperty(KB_HEIGHT_VAR, `${height}px`);
    if (open) root.setAttribute(KB_ATTR, KB_ATTR_OPEN);
    else root.removeAttribute(KB_ATTR);
  }

  state.height = height;
  state.open = open;
  state.source = source;
  state.events += 1;
  const line = `${state.events}:${source}:${height}`;
  state.log.push(line);
  if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
  // 事件日志：真机 logcat / E2E console 都能直接看到「谁把 --kb-h 改成多少」
  console.log(`[kb-inset] ${line}`);

  return height;
}

/**
 * 把当前焦点字段滚到可视区中间（§1.6「scrollIntoView({ block: 'center' })」）。
 * `keyboardWillShow` 与 `keyboardDidShow +250ms` 各调用一次；键盘态下还要求
 * 焦点框与键盘矩形**不相交**（09g 断言），这里只负责把框送到中间，避让由 `--kb-h` 负责。
 */
export function scrollFocusedFieldIntoView(): void {
  if (typeof document === 'undefined') return;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return;
  const tag = active.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
  if (typeof active.scrollIntoView !== 'function') return;
  active.scrollIntoView({ block: 'center', inline: 'nearest' });
}

/** 键盘必须监听的事件（顺序即生命周期顺序） */
export const KEYBOARD_EVENTS = [
  'keyboardWillShow',
  'keyboardDidShow',
  'keyboardWillHide',
  'keyboardDidHide'
] as const;

export type KeyboardEventName = (typeof KEYBOARD_EVENTS)[number];
export type KeyboardListener = {
  remove: () => void | Promise<void>;
};

/**
 * 原生桥的最小接口（`@capacitor/keyboard` 的 `Keyboard` 对象满足它，单测可直接注入假实现）。
 * 只声明本模块用到的 `addListener`，不引整个 plugin 类型。
 */
export interface KeyboardNativeBridge {
  addListener(
    event: KeyboardEventName,
    callback: (info: { keyboardHeight: number }) => void
  ): Promise<KeyboardListener> | KeyboardListener;
}

let recheckTimer: number | null = null;

function clearRecheckTimer(): void {
  if (recheckTimer !== null) {
    window.clearTimeout(recheckTimer);
    recheckTimer = null;
  }
}

/**
 * 装配键盘 inset 桥。返回清理函数（单测 / 热重载 / 组件卸载用）。
 *
 * - 原生平台：`import('@capacitor/keyboard')` 后挂 4 个生命周期事件；
 * - 任意平台：再挂一个 `visualViewport.resize` 兜底（纯 Web 预览 / 原生事件缺失时仍能避让）。
 *
 * `bridge` 参数只给单测用：传假实现即可在 happy-dom 里跑完整的「事件 → DOM 写入」链路。
 */
export async function installKeyboardInset(
  bridge?: KeyboardNativeBridge | null
): Promise<() => void> {
  const removers: Array<() => void> = [];

  const attach = async (native: KeyboardNativeBridge | null): Promise<void> => {
    if (!native) return;
    for (const event of KEYBOARD_EVENTS) {
      const listener = await native.addListener(event, (info) => {
        const height = applyKeyboardInset(info?.keyboardHeight ?? 0, event);
        if (event === 'keyboardWillShow' || event === 'keyboardDidShow') {
          scrollFocusedFieldIntoView();
        }
        if (event === 'keyboardDidShow') {
          clearRecheckTimer();
          recheckTimer = window.setTimeout(() => {
            recheckTimer = null;
            // 动效结束后再校正一次位置与可见区（R4 硬要求），不重算高度（高度由原生事件定）
            scrollFocusedFieldIntoView();
            console.log(`[kb-inset] recheck+${KB_DID_SHOW_RECHECK_MS}ms height=${height}`);
          }, KB_DID_SHOW_RECHECK_MS);
        }
        if (event === 'keyboardWillHide' || event === 'keyboardDidHide') {
          clearRecheckTimer();
        }
      });
      removers.push(() => void listener.remove());
    }
  };

  let native = bridge ?? null;
  if (native === null && bridge === undefined) {
    try {
      const mod = await import('@capacitor/keyboard');
      native = mod.Keyboard as unknown as KeyboardNativeBridge;
    } catch {
      // Web / 未安装插件：不阻断启动，交给 visualViewport 兜底
      native = null;
    }
  }
  await attach(native);

  if (typeof window !== 'undefined' && window.visualViewport) {
    const onViewportResize = (): void => {
      // 不改原生高度：原生事件说了算，viewport 只作为「较大值」的另一项
      commitKeyboardInset('visualViewport');
    };
    window.visualViewport.addEventListener('resize', onViewportResize);
    removers.push(() => window.visualViewport?.removeEventListener('resize', onViewportResize));
  }

  return () => {
    clearRecheckTimer();
    for (const remove of removers) remove();
    removers.length = 0;
  };
}

/** 复位（登出 / 任务层收起时保证不留残高）；只给宿主与测试用，不参与业务流 */
export function resetKeyboardInset(): void {
  applyKeyboardInset(0, 'none', 0);
}

/** E2E / 单测注入：与原生事件走**同一个** commit 路径，只是高度由测试指定 */
export function setKeyboardInsetForTest(height: number): number {
  return applyKeyboardInset(height, 'test', 0);
}
