import type { useSpaceStore } from '@/stores/useSpaceStore';
import {
  keyboardInset,
  resetKeyboardInset,
  setKeyboardInsetForTest
} from '@/services/keyboardInset';

/**
 * 开发 / E2E 专用钩子（**生产构建不存在的模块**）。
 *
 * 唯一调用点：`App.vue` 的 `if (import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === 'true')`
 * 分支里的动态 import。生产构建时该条件被常量折叠成 false，整个分支连同本文件
 * 和它引用的字符串一起被摇树掉——`apps/mobile/dist` 里不会出现
 * `?state=offline` 注入或 `__stowTest` 钩子（红线段 1 的「探针不进生产包」）。
 *
 * 这里只做两件事，都不改变任何业务逻辑：
 *  1. 按 URL 查询参数把连接态强制置为离线（A5 / D7 的状态条断言用）；
 *  2. 在 `window` 上暴露任务层开关，供 30+6 有序组合矩阵直接驱动单例状态机
 *     （真实入口只在各自所属页面可见，无法在「一层已开」时点击到下一层的真实入口）。
 *     真实入口 `[data-open-task]` 由单独的契约用例逐条点击验证（见 e2e 报告）。
 */
type SpaceStore = ReturnType<typeof useSpaceStore>;

export interface StowTestHook {
  openTask: (kind: Parameters<SpaceStore['openTask']>[0]) => void;
  closeTask: () => void;
  currentTask: () => SpaceStore['overlayTask'];
  /**
   * 键盘 / IME 避让注入（issue #41 §1.6 / B 组 B1–B3）：
   * 与原生事件走**同一个** `applyKeyboardInset` 写入路径，只是高度由测试指定。
   * 桌面 Chromium 没有软键盘，`keyboardWillShow` 永远不会来，
   * 不用这个口就只能在真机上验，而真机截图进不了 golden / CI。
   */
  setKeyboardInset: (height: number) => void;
  resetKeyboardInset: () => void;
  keyboardSnapshot: () => {
    open: boolean;
    height: number;
    source: string;
    events: number;
    log: string[];
  };
}

/** 查询参数名与值分开写：即使被误打包，也不产生 `state=offline` 这个整串字面量 */
const FORCED_STATE_PARAM = 'state';
const FORCED_STATE_OFFLINE = 'offline';

export function installE2eStateOverrides(store: SpaceStore): void {
  const query = new URLSearchParams(window.location.search);
  if (query.get(FORCED_STATE_PARAM) === FORCED_STATE_OFFLINE) {
    store.forceOfflineForDiagnostics();
  }

  const host = window as unknown as { __stowTest?: StowTestHook };
  host.__stowTest = {
    openTask: (kind) => {
      // 物品编辑卡片必须有编辑目标（生产路径由清单行传入 itemId）；
      // 组合矩阵只关心「层与层之间的互斥」，这里补第一件物品作为缺省目标。
      if (kind === 'itemEdit' && !store.itemLifecycleTargetId) {
        const first = store.activeItems[0];
        if (first) {
          store.openItemLifecycle(first.id);
          return;
        }
      }
      store.openTask(kind);
    },
    closeTask: () => store.closeTask(),
    currentTask: () => store.overlayTask,
    setKeyboardInset: (height: number) => setKeyboardInsetForTest(height),
    resetKeyboardInset: () => resetKeyboardInset(),
    keyboardSnapshot: () => ({
      open: keyboardInset.open,
      height: keyboardInset.height,
      source: keyboardInset.source,
      events: keyboardInset.events,
      log: [...keyboardInset.log]
    })
  };
}
