import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * issue #41 §3.2 任务层单例（A1/A2/A3/A4）的 store 级守卫。
 *
 * 端侧 30+6 组合矩阵在 Playwright 里跑（`tests/e2e/specs/09-overlay-exclusivity.spec.ts`），
 * 这里补的是同一套状态机的**毫秒级单元证据**：不涉及渲染与动画，
 * 因此能直接断言「同一帧只有一个 task」「旧层附属状态被清掉」「面板 snap 恢复」。
 */
vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return {
    ...actual,
    apiClient: {
      health: vi.fn(),
      getToken: vi.fn(() => null),
      setToken: vi.fn(),
      me: vi.fn(),
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      getSnapshot: vi.fn(),
      subscribeHouseholdEvents: vi.fn(() => () => undefined),
      retryHouseholdEventsNow: vi.fn()
    }
  };
});

const { useSpaceStore } = await import('@/stores/useSpaceStore');

const TASKS = ['search', 'itemEdit', 'bulkImport', 'household', 'scan', 'spaceEdit'] as const;

describe('useSpaceStore · overlay task singleton (issue #41 A1/A3/A4)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    delete document.body.dataset.overlay;
  });

  it('30 个有序组合：后开的一层在同一帧成为唯一所有者', () => {
    const store = useSpaceStore();
    for (const first of TASKS) {
      for (const second of TASKS) {
        if (first === second) continue;
        store.openTask(first);
        expect(store.overlayTask).toBe(first);
        store.openTask(second);
        // 同步断言：没有 await、没有动画窗口，读到的就是同一帧的状态
        expect(store.overlayTask).toBe(second);
      }
    }
  });

  it('6 个重入：重复打开同一层不产生第二个所有者/第二份附属状态', () => {
    const store = useSpaceStore();
    for (const kind of TASKS) {
      store.openTask(kind);
      store.openTask(kind);
      const active = TASKS.filter((t) => store.overlayTask === t);
      expect(store.overlayTask).toBe(kind);
      expect(active).toEqual([kind]);
    }
  });

  it('6 个布尔量投影跟随唯一所有者，且写穿 setter 不会误关别的层', () => {
    const store = useSpaceStore();
    store.openTask('search');
    expect(store.searchOpen).toBe(true);
    expect(store.itemLifecycleOpen).toBe(false);

    // 错误地写「另一层 = false」不能把当前层关掉（旧代码里到处是这种赋值）
    store.itemLifecycleOpen = false;
    expect(store.overlayTask).toBe('search');

    // 写「当前层 = false」才真的关
    store.searchOpen = false;
    expect(store.overlayTask).toBe('none');
  });

  it('切层时清掉上一层自己的附属状态（编辑目标 / 空间编辑收起态）', () => {
    const store = useSpaceStore();
    store.itemLifecycleTargetId = 'item-1';
    store.openTask('itemEdit');
    expect(store.overlayTask).toBe('itemEdit');

    store.openTask('household');
    expect(store.itemLifecycleTargetId).toBeNull();

    store.openTask('spaceEdit');
    store.setSpaceEditorMinimized(true);
    expect(store.spaceEditMinimized).toBe(true);
    store.openTask('search');
    expect(store.spaceEditMinimized).toBe(false);
  });

  it('A3：关闭后恢复打开前的面板 snap 位', () => {
    const store = useSpaceStore();
    store.sheetSnap = 'expanded';
    store.openTask('search');
    // 任务层打开期间给任务层腾高度
    expect(store.sheetSnap).toBe('collapsed');
    store.closeTask();
    expect(store.overlayTask).toBe('none');
    expect(store.sheetSnap).toBe('expanded');
  });

  it('物品编辑保留 half 作为上下文锚点（§3.3）', () => {
    const store = useSpaceStore();
    store.sheetSnap = 'collapsed';
    store.openTask('itemEdit');
    expect(store.sheetSnap).toBe('half');
  });

  it('A4：任务层打开期间气泡不弹；打开任务层会先收起已有气泡', () => {
    const store = useSpaceStore();
    store.openPopover('alert');
    expect(store.alertPopoverOpen).toBe(true);

    store.openTask('search');
    expect(store.alertPopoverOpen).toBe(false);

    store.togglePopover('householdMenu');
    expect(store.overlayPopover).toBe('none');
  });

  it('body[data-overlay="task"] 与唯一所有者同步（样式/断言之外的观测面）', () => {
    const store = useSpaceStore();
    expect(document.body.dataset.overlay).toBeUndefined();
    store.openTask('scan');
    expect(document.body.dataset.overlay).toBe('task');
    store.closeTask();
    expect(document.body.dataset.overlay).toBeUndefined();
  });
});
