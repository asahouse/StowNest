import { shallowRef } from 'vue';

/**
 * 键盘态编辑会话登记处（issue #41 §6.2 R4 / B 组 B5–B7）。
 *
 * 为什么需要它：
 *  - 键盘上方的 48 高保存条（`KeyboardBar.vue`）是**全局一条**，但「保存哪个字段、保存什么」
 *    只有当前打开的那个编辑卡片知道；
 *  - `App.vue` 的 Escape 与 Android 硬件返回键也只能拿到「当前是不是有编辑会话」，
 *    不知道它脏不脏、该不该弹「放弃修改？」。
 *
 * 所以卡片在打开时 {@link registerEditSession}，关闭时 {@link clearEditSession}，
 * 全局只保留唯一一个会话（`overlayTask` 单例的下游，同一时刻不可能有两个编辑卡片）。
 *
 * 字段全部写成 **getter 函数**而不是快照值：`KeyboardBar` 在 `computed` 里调用它们，
 * 因此卡片内部的 `ref/computed` 变化会自然触发保存条重算（不需要额外的订阅/事件总线）。
 */
export interface EditSession {
  /** 唯一标识（组件内固定字符串，用于「只清自己的会话」） */
  id: string;
  /** 保存条中间第一行：**具体字段名**（R4：不许只写「保存」） */
  label: () => string;
  /** 保存条中间第二行：模式（编辑模式 / 新建） */
  mode: () => string;
  /** 是否有未保存内容（决定关闭时走不走二次确认） */
  dirty: () => boolean;
  /** 保存中（保存条按钮置灰，防重复提交） */
  busy: () => boolean;
  /** 是否禁用保存（如离线/重连只读态） */
  disabled?: () => boolean;
  /** 右侧「保存」 */
  save: () => void | Promise<void>;
  /** 左侧「取消」以及一切关闭路径（X / 点遮罩 / Escape / 返回键）都必须走这里 */
  requestClose: () => void;
}

const currentSession = shallowRef<EditSession | null>(null);

/** 当前编辑会话（只读；`null` = 没有卡片在编辑） */
export const activeEditSession = currentSession;

export function registerEditSession(session: EditSession): void {
  currentSession.value = session;
}

/** 只清自己：避免「后关的卡片把新开的会话清掉」 */
export function clearEditSession(id: string): void {
  if (currentSession.value?.id === id) currentSession.value = null;
}

/**
 * 全局关闭入口：有会话就交给会话（它会自己决定「直接关」还是「弹二次确认」），
 * 返回 `true` 表示这次关闭已被编辑卡片接管。
 */
export function requestCloseActiveEditSession(): boolean {
  const session = currentSession.value;
  if (!session) return false;
  session.requestClose();
  return true;
}

/** 只读快照（日志 / 断言用，不参与渲染依赖） */
export function activeEditSessionSnapshot(): {
  id: string;
  label: string;
  mode: string;
  dirty: boolean;
  busy: boolean;
} | null {
  const session = currentSession.value;
  if (!session) return null;
  return {
    id: session.id,
    label: session.label(),
    mode: session.mode(),
    dirty: session.dirty(),
    busy: session.busy()
  };
}
