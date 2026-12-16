import { activeEditSession, requestCloseActiveEditSession } from '@/services/editSession';
import { requestCloseActiveBuilderSession } from '@/services/builderSession';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * 原生返回键守卫的 JS 侧契约（缺陷 D1 / P1 数据丢失 / issue #41 §6.2 R4 追加项 ⓶）。
 *
 * 背景（端侧实测，`docs/qa/18-b-group-keyboard-and-safe-area.md` §8.1）：
 * Android 13+ 的返回键走 `OnBackInvokedCallback`，Capacitor 的 `BridgeActivity` 在
 * 「WebView 无可后退历史」时直接把 Activity finish。编辑卡片压的哨兵是
 * `history.pushState('')` 的**同 URL** 条目，WebView 的 `canGoBack()` 对同 URL 条目判 false，
 * `popstate` 永远不来 —— 有未保存内容时按返回键会**静默丢数据**。
 *
 * 修法（纯原生拦截 + JS 同步判定，不引入 `@capacitor/app`、不动 gradle）：
 * `MainActivity` 注册常驻 `OnBackPressedCallback`，回调里 `evaluateJavascript` 问这两个函数：
 *
 *  - `window.__stownestCanLeave()`：**同步**返回 `boolean`。
 *    `true` = 当前没有任何「该被这次返回关掉」的东西，可以放行（原生 finish）；
 *  - `window.__stownestRequestClose()`：关掉**最上面那一层**，语义与 Web 端 Escape 完全一致。
 *
 * 返回键的层级顺序（与 `App.vue` 的 Escape 分发同一套）：
 *  1. 有 dirty 的编辑会话 → {@link requestCloseActiveEditSession}（弹 `[data-unsaved-confirm]`）；
 *  2. 有任务层（搜索 / 物品编辑 / 批量入库 / 家庭 / 拍照 / 空间编辑）→ `store.closeTask()`；
 *  3. 有锚定气泡（家庭菜单 / 状态提醒）→ `store.closePopover()`；
 *  4. 以上都没有 → 允许退出 Activity（**原语义**：无浮层 + 无未保存才退出）。
 *
 * 两条硬约束：
 *  1. **同步**：原生侧拿到的是同步返回值，不许 `await`、不许返回 Promise；
 *  2. 这两个函数是**原生契约**，不是 E2E 探针 —— 生产包里必须存在，
 *     所以函数名里不含 `guard:prod-probes` 禁的 `__stownet` 子串，也不放进 DEV 才有的
 *     `dev/e2eStateOverrides.ts`。
 *
 * 「浮层还在，但脏位为假」的情形（打开了卡片没改内容）走第 2 条 → 关闭卡片而**不**退出 App，
 * 这正是 PO 验收项「无未保存内容时返回要先退出编辑态/关闭面板」。
 */
export interface StownestBackGuardHost {
  /** 同步判定：true = 可以离开（原生 finish）；false = 还有一层该被关掉 */
  __stownestCanLeave?: () => boolean;
  /** 关掉最上面那一层（脏位 → 二次确认；任务层 → closeTask；气泡 → closePopover） */
  __stownestRequestClose?: () => void;
}

/** 当前返回键应该处理的最上层 */
type TopLayer = 'unsaved' | 'task' | 'popover' | 'none';

/**
 * 求「返回键该关哪一层」。
 *
 * `useSpaceStore()` 在这里**按需解析**（installBackGuard 可能在 `app.use(createPinia())`
 * 之前调用，此刻取 store 会抛「no active Pinia」）。返回键是用户动作，那时 pinia 一定已就绪。
 */
function resolveTopLayer(): TopLayer {
  const session = activeEditSession.value;
  if (session && session.dirty()) return 'unsaved';
  const store = useSpaceStore();
  // 搭空间向导有未保存草稿/确认层 → 与脏编辑会话同一优先级（返回键先弹确认）
  if (
    store.overlayTask === 'spaceEdit' &&
    (store.spaceBuilderDirty || store.spaceBuilderConfirmOpen)
  ) {
    return 'unsaved';
  }
  if (store.overlayTask !== 'none') return 'task';
  if (store.overlayPopover !== 'none') return 'popover';
  return 'none';
}

/**
 * 安装返回键守卫契约。幂等，重复调用只是覆盖同名函数。
 */
export function installBackGuard(): void {
  if (typeof window === 'undefined') return;
  const host = window as unknown as StownestBackGuardHost;

  host.__stownestCanLeave = (): boolean => resolveTopLayer() === 'none';

  host.__stownestRequestClose = (): void => {
    const top = resolveTopLayer();
    if (top === 'unsaved') {
      // 与 Web 端 Escape 同一条路径：脏位 → 弹「放弃修改？」，绝不静默丢弃
      const store = useSpaceStore();
      if (store.overlayTask === 'spaceEdit' && requestCloseActiveBuilderSession()) return;
      requestCloseActiveEditSession();
      return;
    }
    if (top === 'task') {
      const store = useSpaceStore();
      if (store.overlayTask === 'spaceEdit' && requestCloseActiveBuilderSession()) return;
      store.closeTask();
      return;
    }
    if (top === 'popover') {
      useSpaceStore().closePopover();
    }
  };
}
