import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyKeyboardInset,
  installKeyboardInset,
  KB_ATTR,
  KB_ATTR_OPEN,
  KB_DID_SHOW_RECHECK_MS,
  KB_HEIGHT_VAR,
  KEYBOARD_EVENTS,
  keyboardInset,
  resetKeyboardInset,
  resolveKeyboardInset,
  setKeyboardInsetForTest,
  viewportKeyboardInset,
  type KeyboardEventName,
  type KeyboardListener,
  type KeyboardNativeBridge
} from '@/services/keyboardInset';

/**
 * 键盘 / IME 避让桥（issue #41 §1.6 / §6.2 R4 · B 组 B1–B3）单测。
 *
 * 这里验的是**事件 → DOM 写入**这一段：注入一个假的 `@capacitor/keyboard` 桥，
 * 按真实生命周期顺序发 `keyboardWillShow → keyboardDidShow → keyboardWillHide → keyboardDidHide`，
 * 断言 `html[data-kb]` 与 `--kb-h` 跟着变。真机 logcat 的对照见 09g 与报告，
 * 但「谁在什么时候把 --kb-h 改成多少」这条链路在 CI 里就是靠本文件守住的。
 */

const root = document.documentElement;

afterEach(() => {
  resetKeyboardInset();
  root.removeAttribute(KB_ATTR);
  root.style.removeProperty(KB_HEIGHT_VAR);
  document.body.innerHTML = '';
  vi.useRealTimers();
});

/** 假原生桥：记录每个事件的回调，供用例按顺序触发 */
function createFakeBridge() {
  const handlers = new Map<KeyboardEventName, (info: { keyboardHeight: number }) => void>();
  const removed: KeyboardEventName[] = [];
  const bridge: KeyboardNativeBridge = {
    addListener(event, callback) {
      handlers.set(event, callback);
      const listener: KeyboardListener = {
        remove: () => {
          removed.push(event);
          handlers.delete(event);
        }
      };
      return Promise.resolve(listener);
    }
  };
  return {
    bridge,
    removed,
    handlers,
    emit(event: KeyboardEventName, keyboardHeight: number) {
      const handler = handlers.get(event);
      if (!handler) throw new Error(`事件 ${event} 未注册`);
      handler({ keyboardHeight });
    }
  };
}

describe('keyboardInset / resolveKeyboardInset（取较大值，亚像素归零）', () => {
  it('原生高度与 visualViewport 收缩量取较大值', () => {
    expect(resolveKeyboardInset(280, 0)).toBe(280);
    expect(resolveKeyboardInset(0, 240)).toBe(240);
    expect(resolveKeyboardInset(280, 240)).toBe(280);
    expect(resolveKeyboardInset(240, 280)).toBe(280);
  });

  it('两者都小于 1px 时归 0，避免亚像素抖动把 data-kb 来回翻', () => {
    expect(resolveKeyboardInset(0, 0)).toBe(0);
    expect(resolveKeyboardInset(0.4, 0.2)).toBe(0);
    expect(resolveKeyboardInset(-5, -3)).toBe(0);
  });

  it('Non-finite 一律按 0 处理，不写 NaN 进 CSS 变量', () => {
    expect(resolveKeyboardInset(Number.NaN, 0)).toBe(0);
    expect(resolveKeyboardInset(0, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('viewportKeyboardInset：happy-dom 没有 visualViewport 时返回 0', () => {
    expect(viewportKeyboardInset()).toBe(0);
  });
});

describe('keyboardInset / applyKeyboardInset 写 DOM', () => {
  it('高度 > 0 → html[data-kb="open"] + --kb-h: Npx', () => {
    const height = applyKeyboardInset(280, 'keyboardWillShow', 0);
    expect(height).toBe(280);
    expect(root.getAttribute(KB_ATTR)).toBe(KB_ATTR_OPEN);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('280px');
    expect(keyboardInset.open).toBe(true);
    expect(keyboardInset.height).toBe(280);
    expect(keyboardInset.source).toBe('keyboardWillShow');
  });

  it('高度 0 → 属性整个摘掉（不是留 data-kb="open" + 0px）', () => {
    applyKeyboardInset(280, 'keyboardWillShow', 0);
    applyKeyboardInset(0, 'keyboardWillHide', 0);
    expect(root.hasAttribute(KB_ATTR)).toBe(false);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('0px');
    expect(keyboardInset.open).toBe(false);
  });

  it('每次写入都进事件日志：序号:来源:高度', () => {
    applyKeyboardInset(280, 'keyboardWillShow', 0);
    applyKeyboardInset(280, 'keyboardDidShow', 0);
    applyKeyboardInset(0, 'keyboardWillHide', 0);
    expect(keyboardInset.log.slice(-3)).toEqual([
      `${keyboardInset.events - 2}:keyboardWillShow:280`,
      `${keyboardInset.events - 1}:keyboardDidShow:280`,
      `${keyboardInset.events}:keyboardWillHide:0`
    ]);
  });
});

describe('keyboardInset / installKeyboardInset 真实事件链路', () => {
  it('四个原生生命周期事件全部挂上，并按顺序驱动 data-kb / --kb-h', async () => {
    const fake = createFakeBridge();
    const dispose = await installKeyboardInset({ bridge: fake.bridge, isNativePlatform: () => true });
    expect([...fake.handlers.keys()].sort()).toEqual([...KEYBOARD_EVENTS].sort());

    fake.emit('keyboardWillShow', 280);
    expect(root.getAttribute(KB_ATTR)).toBe(KB_ATTR_OPEN);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('280px');

    fake.emit('keyboardDidShow', 280);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('280px');

    fake.emit('keyboardWillHide', 0);
    expect(root.hasAttribute(KB_ATTR)).toBe(false);

    fake.emit('keyboardDidHide', 0);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('0px');

    // 事件日志能一眼看出「谁把 --kb-h 改成多少」
    expect(keyboardInset.log.slice(-4)).toEqual([
      `${keyboardInset.events - 3}:keyboardWillShow:280`,
      `${keyboardInset.events - 2}:keyboardDidShow:280`,
      `${keyboardInset.events - 1}:keyboardWillHide:0`,
      `${keyboardInset.events}:keyboardDidHide:0`
    ]);

    dispose();
    expect(fake.removed.sort()).toEqual([...KEYBOARD_EVENTS].sort());
  });

  it('keyboardDidShow +250ms 再校正一次焦点字段（R4 硬要求）', async () => {
    vi.useFakeTimers();
    const fake = createFakeBridge();
    const dispose = await installKeyboardInset({ bridge: fake.bridge, isNativePlatform: () => true });

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    const scrollIntoView = vi.fn();
    (input as unknown as { scrollIntoView: () => void }).scrollIntoView = scrollIntoView;

    fake.emit('keyboardWillShow', 280);
    const afterWillShow = scrollIntoView.mock.calls.length;
    expect(afterWillShow).toBeGreaterThanOrEqual(1);

    fake.emit('keyboardDidShow', 280);
    // 立即调用一次 + 250ms 再调用一次
    const beforeRecheck = scrollIntoView.mock.calls.length;
    vi.advanceTimersByTime(KB_DID_SHOW_RECHECK_MS);
    expect(scrollIntoView.mock.calls.length).toBe(beforeRecheck + 1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' });

    dispose();
  });

  it('keyboardWillHide 会取消 pending 的 +250ms 校正，不让迟到的定时器把游标拽回去', async () => {
    vi.useFakeTimers();
    const fake = createFakeBridge();
    const dispose = await installKeyboardInset({ bridge: fake.bridge, isNativePlatform: () => true });

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    const scrollIntoView = vi.fn();
    (input as unknown as { scrollIntoView: () => void }).scrollIntoView = scrollIntoView;

    fake.emit('keyboardDidShow', 280);
    const afterDidShow = scrollIntoView.mock.calls.length;
    fake.emit('keyboardWillHide', 0);
    vi.advanceTimersByTime(KB_DID_SHOW_RECHECK_MS * 4);
    // 收起后不应再有任何 scrollIntoView：迟到的定时器会把用户视线又拽回输入框
    expect(scrollIntoView.mock.calls.length).toBe(afterDidShow);

    dispose();
  });
});

describe('keyboardInset / 平台门控契约（PR #49 CI 35 failed 的回归）', () => {
  /**
   * 契约三条（PO 追加验收）：
   *  ① web 下 `installKeyboardInset()` 不产生任何 pageerror / 未处理 rejection；
   *  ② web 下**不注册任何** `native.addListener`（连 import 都不做）；
   *  ③ 仍保留 `visualViewport` 兜底可用。
   * 再保留一条正向反证：原生（`isNativePlatform() === true`）时 4 个事件都注册上。
   */

  it('① + ② web 平台：不 import 插件、不调用 addListener、不抛错', async () => {
    // 只要这个假桥被用到就说明平台门控失效了 —— 调用即失败
    const addListener = vi.fn(() => {
      throw new Error('web 平台不该调用 addListener');
    });
    const forbiddenBridge: KeyboardNativeBridge = { addListener };

    // 注入 bridge 但平台判定为 web：按契约 web 下不应 attach（本用例断言 addListener 调用次数为 0）
    const dispose = await installKeyboardInset({
      bridge: forbiddenBridge,
      isNativePlatform: () => false
    });
    dispose();

    // 不注入 bridge + 平台判定为 web：走真正的 web 分支（连 import 都不做）
    const disposeWeb = await installKeyboardInset({ isNativePlatform: () => false });
    disposeWeb();

    expect(addListener).not.toHaveBeenCalled();
    // 不抛错 = 没有冒到 window 的未处理 rejection（E2E 侧由 09g B12 用 pageerror 兜）
    expect(root.hasAttribute(KB_ATTR)).toBe(false);
  });

  it('① 桥本身抛「not implemented on web」时逐事件兜住，不冒到调用方', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const throwingBridge: KeyboardNativeBridge = {
      addListener() {
        throw new Error('"Keyboard" plugin is not implemented on web');
      }
    };

    // 直接注入抛错桥（跳过平台门控，模拟「原生判定为 true 但插件实际不可用」）
    await expect(
      installKeyboardInset({ bridge: throwingBridge, isNativePlatform: () => true })
    ).resolves.toBeTypeOf('function');
    // 四个事件各失败一次 → 四条可见日志，便于排查
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('[kb-inset] 注册'))).toHaveLength(
      KEYBOARD_EVENTS.length
    );
    warn.mockRestore();
  });

  it('③ web 分支仍保留 visualViewport 兜底（安装后能用同一 commit 路径驱动 data-kb）', async () => {
    const dispose = await installKeyboardInset({ isNativePlatform: () => false });
    // happy-dom 没有 visualViewport，这里只断言「安装过程本身不抛、且 commit 路径可用」
    expect(() => setKeyboardInsetForTest(200)).not.toThrow();
    expect(root.getAttribute(KB_ATTR)).toBe(KB_ATTR_OPEN);
    setKeyboardInsetForTest(0);
    expect(root.hasAttribute(KB_ATTR)).toBe(false);
    dispose();
  });

  it('反向证明：原生平台时 4 个事件全部注册', async () => {
    const fake = createFakeBridge();
    const dispose = await installKeyboardInset({
      bridge: fake.bridge,
      isNativePlatform: () => true
    });
    expect([...fake.handlers.keys()].sort()).toEqual([...KEYBOARD_EVENTS].sort());
    dispose();
  });
});

describe('keyboardInset / 测试注入与原生事件走同一路径', () => {
  it('setKeyboardInsetForTest 与原生事件写入同样的 DOM', () => {
    setKeyboardInsetForTest(300);
    expect(root.getAttribute(KB_ATTR)).toBe(KB_ATTR_OPEN);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('300px');
    expect(keyboardInset.source).toBe('test');

    setKeyboardInsetForTest(0);
    expect(root.hasAttribute(KB_ATTR)).toBe(false);
  });

  it('注入期间的原生事件不受影响（测试钩子不是旁路）', async () => {
    const fake = createFakeBridge();
    const dispose = await installKeyboardInset({ bridge: fake.bridge, isNativePlatform: () => true });
    setKeyboardInsetForTest(200);
    fake.emit('keyboardWillShow', 320);
    expect(root.style.getPropertyValue(KB_HEIGHT_VAR)).toBe('320px');
    dispose();
  });
});
