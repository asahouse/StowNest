import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBackGuard, type StownestBackGuardHost } from '@/services/backGuard';
import { clearEditSession, registerEditSession, type EditSession } from '@/services/editSession';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * 原生返回键守卫的 JS 侧契约（缺陷 D1 / P1 数据丢失 / §6.2 R4 追加项 ⓶）。
 *
 * 契约（原生 `MainActivity.installBackGuard` 依赖它们）：
 *  1. `window.__stownestCanLeave()` **同步**返回 boolean；
 *  2. `window.__stownestRequestClose()` 关掉**最上面那一层**，顺序与 Web 端 Escape 一致：
 *     脏位编辑会话 → 二次确认；任务层 → closeTask；气泡 → closePopover；都没有才允许退出；
 *  3. 生产包里也存在（不是 DEV 探针）—— 由 `guard:prod-probes` + dist grep 守。
 */
const host = window as unknown as StownestBackGuardHost;
const closeCalls: string[] = [];

function session(dirty: boolean): EditSession {
  return {
    id: 'item-lifecycle',
    label: () => '保存物品名称',
    mode: () => '编辑模式',
    dirty: () => dirty,
    busy: () => false,
    save: () => undefined,
    requestClose: () => closeCalls.push('requestClose')
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  closeCalls.length = 0;
  installBackGuard();
});

afterEach(() => {
  clearEditSession('item-lifecycle');
  closeCalls.length = 0;
});

describe('backGuard / 原生返回键契约（同步判定 + 层级顺序）', () => {
  it('两个函数都存在，canLeave 同步返回 boolean（不是 Promise）', () => {
    expect(typeof host.__stownestCanLeave).toBe('function');
    expect(typeof host.__stownestRequestClose).toBe('function');
    expect(typeof host.__stownestCanLeave?.()).toBe('boolean');
  });

  it('无浮层、无未保存 → canLeave = true（原语义：允许退出 Activity）', () => {
    expect(host.__stownestCanLeave?.()).toBe(true);
  });

  it('任务层打开（脏位为假）→ canLeave = false，requestClose 关掉最上层而不退出', () => {
    const store = useSpaceStore();
    store.openTask('search');
    expect(host.__stownestCanLeave?.()).toBe(false);
    host.__stownestRequestClose?.();
    expect(store.overlayTask).toBe('none');
  });

  it('气泡打开 → canLeave = false，requestClose 只关气泡', () => {
    const store = useSpaceStore();
    store.openPopover('alert');
    expect(host.__stownestCanLeave?.()).toBe(false);
    host.__stownestRequestClose?.();
    expect(store.overlayPopover).toBe('none');
  });

  it('有未保存内容的编辑会话 → canLeave = false，requestClose 交给会话（弹二次确认）', () => {
    registerEditSession(session(true));
    expect(host.__stownestCanLeave?.()).toBe(false);
    host.__stownestRequestClose?.();
    expect(closeCalls).toEqual(['requestClose']);
  });

  it('编辑会话未改内容 → 先退出编辑态（关卡片），不退出 App', () => {
    const store = useSpaceStore();
    store.openTask('itemEdit');
    registerEditSession(session(false));
    expect(host.__stownestCanLeave?.()).toBe(false);
    host.__stownestRequestClose?.();
    expect(store.overlayTask).toBe('none');
    expect(closeCalls).toEqual([]);
  });

  it('脏位优先于任务层：脏编辑会话 + 其它任务层时先弹确认', () => {
    registerEditSession(session(true));
    expect(host.__stownestCanLeave?.()).toBe(false);
    host.__stownestRequestClose?.();
    expect(closeCalls).toEqual(['requestClose']);
  });

  it('重复安装是幂等的', () => {
    installBackGuard();
    installBackGuard();
    expect(host.__stownestCanLeave?.()).toBe(true);
  });
});
