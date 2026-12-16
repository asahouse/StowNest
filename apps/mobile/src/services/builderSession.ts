/**
 * 「搭空间」向导的退出拦截登记处（与 `editSession.ts` 同一思路）。
 *
 * `App.vue` 的 Escape 与 `backGuard.ts` 的 Android 返回键都只能拿到「当前有没有编辑会话」，
 * 不知道向导内部是否有未提交草稿 / 是否要逐层回退（Step 3→2→1→关闭任务层 / 二级页返回）。
 * 向导挂载时登记自己的关闭处理器；没有登记（异步组件尚未加载完）时返回 false，
 * 调用方退回 `store.closeTask()` 的旧语义。
 */
export interface BuilderExitHandler {
  /** 返回 true 表示这次退出已由向导接管（弹确认 / 回退一步 / 关闭任务层） */
  requestExit: () => boolean;
}

let currentHandler: BuilderExitHandler | null = null;

export function registerBuilderExitHandler(handler: BuilderExitHandler): void {
  currentHandler = handler;
}

export function clearBuilderExitHandler(handler: BuilderExitHandler): void {
  if (currentHandler === handler) currentHandler = null;
}

export function requestCloseActiveBuilderSession(): boolean {
  const handler = currentHandler;
  if (!handler) return false;
  return handler.requestExit();
}
