import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemMutationResultDto } from '@/services/apiClient';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';

const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  getSnapshot: vi.fn(),
  createItem: vi.fn(),
  takeItem: vi.fn(),
  returnItem: vi.fn(),
  photoScan: vi.fn(),
  createInvite: vi.fn(),
  subscribeHouseholdEvents: vi.fn(() => () => undefined)
}));

const mockNativeBridge = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  triggerDetentHaptic: vi.fn(async () => undefined),
  captureCompartmentPhoto: vi.fn<() => Promise<string | null>>(async () => null),
  scheduleExpiryReminder: vi.fn(async () => undefined)
}));

vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return {
    ApiError: actual.ApiError,
    apiClient: mockApiClient
  };
});

vi.mock('@/services/nativeBridge', () => ({
  nativeBridge: mockNativeBridge
}));

import PhotoScanModal from '@/components/PhotoScanModal.vue';
import {
  ITEM_ICON_LABELS,
  RENDERABLE_ICON_KEYS
} from '@/constants/itemIconRegistry';
import { useSpaceStore } from '@/stores/useSpaceStore';

describe('PhotoScanModal.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockNativeBridge.isNative.mockReturnValue(false);
    mockNativeBridge.captureCompartmentPhoto.mockResolvedValue(null);
  });

  it('locks default compartment when opened and applies AI candidate presets', async () => {
    const store = useSpaceStore();
    store.selectedCompartmentId = 'comp_med_bottom';
    const wrapper = mount(PhotoScanModal);

    store.addModalOpen = true;
    await flushPromises();

    const select = wrapper.find('select');
    expect((select.element as HTMLSelectElement).value).toBe('comp_med_bottom');
    expect(wrapper.text()).toContain('下层护理囤货格');

    const scarfPreset = wrapper
      .findAll('button')
      .find((b) => b.text().includes('羊绒围巾'));
    expect(scarfPreset).toBeDefined();
    await scarfPreset!.trigger('click');

    const nameInput = wrapper.find('input[type="text"]').element as HTMLInputElement;
    const seasonalCheckbox = wrapper.find('input[type="checkbox"]').element as HTMLInputElement;
    expect(nameInput.value).toBe('羊绒围巾 (燕麦色)');
    expect(seasonalCheckbox.checked).toBe(true);
  });

  it('submits new item, resets form fields, and closes modal', async () => {
    const store = useSpaceStore();
    store.selectedCompartmentId = 'comp_med_top';
    const wrapper = mount(PhotoScanModal);

    store.addModalOpen = true;
    await flushPromises();

    mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/jpeg;base64,VALID_PHOTO');

    const captureBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('模拟拍照触发 AI 识物'));
    await captureBtn!.trigger('click');
    await flushPromises();

    expect(wrapper.find('img[alt="抽屉拍照预览"]').exists()).toBe(true);

    await wrapper.find('input[type="text"]').setValue('便携体温枪');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(store.addModalOpen).toBe(false);
    expect(store.activeItems[0].name).toBe('便携体温枪');

    // Re-open to verify state reset
    store.addModalOpen = true;
    await flushPromises();
    expect((wrapper.find('input[type="text"]').element as HTMLInputElement).value).toBe('');
    expect((wrapper.find('input[type="number"]').element as HTMLInputElement).value).toBe('');
    expect(wrapper.find('img[alt="抽屉拍照预览"]').exists()).toBe(false);
  });

  it('preserves captured photo and allows manual submit on HTTP 429 minute/daily rate limits or null AI result (AC-3.4)', async () => {
    const capturedPhoto = 'data:image/jpeg;base64,DRAWER_SNAPSHOT_AC_3_4';
    mockNativeBridge.captureCompartmentPhoto.mockResolvedValue(capturedPhoto);

    const store = useSpaceStore();
    store.backendMode = 'online';
    store.selectedCompartmentId = 'comp_med_top';
    const wrapper = mount(PhotoScanModal);
    store.addModalOpen = true;
    await flushPromises();

    // Case 1: 429 minute rate limit
    mockApiClient.photoScan.mockRejectedValueOnce(new Error('HTTP 429: 每分钟限 10 次'));
    const captureBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('模拟拍照触发 AI 识物'));
    await captureBtn!.trigger('click');
    await flushPromises();

    const imgAfterMinuteLimit = wrapper.find('img[alt="抽屉拍照预览"]');
    expect(imgAfterMinuteLimit.exists()).toBe(true);
    expect(imgAfterMinuteLimit.attributes('src')).toBe(capturedPhoto);
    expect(store.addModalOpen).toBe(true);

    // Case 2: 429 daily quota exhausted
    mockApiClient.photoScan.mockRejectedValueOnce(new Error('HTTP 429: 今日限额 100/100'));
    await captureBtn!.trigger('click');
    await flushPromises();

    expect(wrapper.find('img[alt="抽屉拍照预览"]').attributes('src')).toBe(capturedPhoto);

    // Case 3: Manual override submit succeeds without losing photo workflow
    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));

    await wrapper.find('input[type="text"]').setValue('手动补录感冒灵');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.createItem).toHaveBeenCalledWith(1001, {
      compartmentId: Number.NaN,
      name: '手动补录感冒灵',
      // 未应用 AI 候选预设时，分类默认为「日用」且过期天数为 null
      category: '日用',
      expireDays: null,
      seasonal: false
    });
    expect(store.addModalOpen).toBe(false);

    // Case 4: scanPhotoWithAi returns null in mock mode
    store.backendMode = 'mock';
    store.addModalOpen = true;
    await flushPromises();
    const scanSpy = vi.spyOn(store, 'scanPhotoWithAi').mockResolvedValueOnce(null);
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('模拟拍照触发 AI 识物'))!
      .trigger('click');
    await flushPromises();

    expect(scanSpy).toHaveBeenCalled();
    expect(wrapper.find('img[alt="抽屉拍照预览"]').attributes('src')).toBe(capturedPhoto);
    await wrapper.find('input[type="text"]').setValue('离线手动入库棉签');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(store.activeItems[0].name).toBe('离线手动入库棉签');
  });

  it('submits numeric expireDays without TypeError across integer and boundary inputs (QA-BUG-020)', async () => {
    const store = useSpaceStore();
    store.backendMode = 'online';
    store.selectedCompartmentId = 'comp_med_top';
    const wrapper = mount(PhotoScanModal);

    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));

    // 1. 数值型 7（模拟浏览器 Vue 3 对 type="number" v-model 自动强转为 number）
    store.addModalOpen = true;
    await flushPromises();
    await wrapper.find('input[type="text"]').setValue('退烧药水');
    const numInput = wrapper.find('input[type="number"]');
    (numInput.element as HTMLInputElement).value = '7';
    await numInput.trigger('input');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
      compartmentId: Number.NaN,
      name: '退烧药水',
      category: '日用',
      expireDays: 7,
      seasonal: false
    });
    expect(store.addModalOpen).toBe(false);

    // 2. 数值型 30（mock 模式验证入库并生成绝对 expireAt）
    store.backendMode = 'mock';
    store.addModalOpen = true;
    await flushPromises();
    await wrapper.find('input[type="text"]').setValue('眼药水');
    await wrapper.find('input[type="number"]').setValue(30 as unknown as string);
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(store.addModalOpen).toBe(false);
    expect(store.activeItems[0].name).toBe('眼药水');
    expect(store.activeItems[0].expireAt).toBeTruthy();

    // 3. 边界值：小数截断、0/负数/非数字归零为 null、空白归零为 null
    //    下限 1 / 上限 1000（模板 min="1" max="1000"）与混合空白串一并纳入，
    //    覆盖 QA-BUG-020 漏网根因：happy-dom 不做 type="number" 的数值转换，只有显式喂数值才能守住。
    const cases: Array<{ label: string; raw: string; expected: number | null }> = [
      { label: 'one', raw: '1', expected: 1 },
      { label: 'decimal', raw: '14.9', expected: 14 },
      { label: 'max', raw: '1000', expected: 1000 },
      { label: 'subone', raw: '0.5', expected: null },
      { label: 'zero', raw: '0', expected: null },
      { label: 'negative', raw: '-5', expected: null },
      { label: 'blank', raw: '   ', expected: null },
      { label: 'padded', raw: ' 30 ', expected: 30 },
      { label: 'invalid', raw: 'abc', expected: null },
      { label: 'nan', raw: 'NaN', expected: null },
      { label: 'infinity', raw: 'Infinity', expected: null }
    ];
    store.backendMode = 'online';
    for (const tc of cases) {
      store.addModalOpen = true;
      await flushPromises();
      await wrapper.find('input[type="text"]').setValue(`边界-${tc.label}`);
      await wrapper.find('input[type="number"]').setValue(tc.raw);
      await wrapper.find('form').trigger('submit');
      await flushPromises();

      expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
        compartmentId: Number.NaN,
        name: `边界-${tc.label}`,
        category: '日用',
        expireDays: tc.expected,
        seasonal: false
      });
      expect(store.addModalOpen).toBe(false);
    }
  });

  it('submits successfully with expireDays absent (never filled) and with raw numeric ref values (QA-BUG-020)', async () => {
    const store = useSpaceStore();
    store.backendMode = 'online';
    store.selectedCompartmentId = 'comp_med_top';
    const wrapper = mount(PhotoScanModal);

    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));

    // 场景 A：完全不填写过期天数（真实用户最常见的路径）→ expireDays 必须为 null 而不是 '' 或 undefined
    store.addModalOpen = true;
    await flushPromises();
    await wrapper.find('input[type="text"]').setValue('未填天数棉签');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
      compartmentId: Number.NaN,
      name: '未填天数棉签',
      category: '日用',
      expireDays: null,
      seasonal: false
    });
    expect(store.addModalOpen).toBe(false);

    // 场景 B：直接向组件 ref 塞真实 number（等价于浏览器 v-model.number 的结果），
    // 断言 parseExpireDays 不再对 number 调用字符串方法
    store.addModalOpen = true;
    await flushPromises();
    const vm = wrapper.vm as unknown as { expireDays?: unknown };
    if ('expireDays' in vm) {
      vm.expireDays = 42;
    } else {
      await wrapper.find('input[type="number"]').setValue(42 as unknown as string);
    }
    await wrapper.find('input[type="text"]').setValue('数值直塞酒精棉');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
      compartmentId: Number.NaN,
      name: '数值直塞酒精棉',
      category: '日用',
      expireDays: 42,
      seasonal: false
    });
  });

  // ---- P0-1 OBS-1/OBS-2：扫描结果字段落库（候选 icon/quantity）+ 候选 bbox 框选呈现 ----
  describe('scan result fields (iconKey / quantity / bbox)', () => {
    const candidate = {
      name: '日式退烧贴 (6片)',
      category: '药品',
      icon: 'pill',
      quantity: 3,
      suggestedExpireDays: 28,
      seasonal: false,
      confidence: 0.96,
      bbox: [0.18, 0.22, 0.44, 0.51]
    };

    function mountOnlineModalWithCandidates() {
      const store = useSpaceStore();
      store.backendMode = 'online';
      store.selectedCompartmentId = 'comp_med_top';
      const wrapper = mount(PhotoScanModal);
      mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
      mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));
      return { store, wrapper };
    }

    async function captureCandidates(wrapper: ReturnType<typeof mount>) {
      mockApiClient.photoScan.mockResolvedValue({
        provider: 'mock-agentscope-user',
        candidates: [candidate]
      });
      await wrapper
        .findAll('button')
        .find((b) => b.text().includes('模拟拍照触发 AI 识物'))!
        .trigger('click');
      await flushPromises();
    }

    it('applies candidate icon/quantity into the form and submits them to createItem', async () => {
      mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/png;base64,STUB');
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      await captureCandidates(wrapper);

      // 表单回填：数量跟候选走，图标被标记为选中
      const quantityInput = wrapper.find('[data-testid="quantity-input"]').element as HTMLInputElement;
      expect(quantityInput.value).toBe('3');
      expect((wrapper.find('input[type="text"]').element as HTMLInputElement).value).toBe(candidate.name);
      const selectedIcon = wrapper.find('[data-testid="icon-option-pill"]');
      expect(selectedIcon.exists()).toBe(true);
      expect(selectedIcon.attributes('class') ?? '').toContain('border-[#D46B43]');

      await wrapper.find('form').trigger('submit');
      await flushPromises();

      expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
        compartmentId: Number.NaN,
        name: candidate.name,
        category: candidate.category,
        expireDays: 28,
        seasonal: false,
        iconKey: 'pill',
        quantity: 3
      });
    });

    it('lets the user override quantity and icon before submitting', async () => {
      mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/png;base64,STUB');
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      await captureCandidates(wrapper);

      await wrapper.find('[data-testid="quantity-input"]').setValue('7');
      await wrapper.find('[data-testid="icon-option-bandage"]').trigger('click');
      await wrapper.find('form').trigger('submit');
      await flushPromises();

      expect(mockApiClient.createItem).toHaveBeenLastCalledWith(1001, {
        compartmentId: Number.NaN,
        name: candidate.name,
        category: candidate.category,
        expireDays: 28,
        seasonal: false,
        iconKey: 'bandage',
        quantity: 7
      });
    });

    it('omits iconKey/quantity when nothing is picked (legacy request body unchanged)', async () => {
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      await wrapper.find('input[type="text"]').setValue('手动补录感冒灵');
      await wrapper.find('form').trigger('submit');
      await flushPromises();

      const [, payload] = mockApiClient.createItem.mock.calls.at(-1)! as [number, Record<string, unknown>];
      expect(payload.iconKey).toBeUndefined();
      expect(payload.quantity).toBeUndefined();
      // JSON 里直接消失，老服务端收到的请求体与历史版本逐字节一致
      expect(JSON.stringify(payload)).not.toContain('iconKey');
      expect(JSON.stringify(payload)).not.toContain('quantity');
    });

    it('renders a DOM bbox highlight on the candidate thumbnail (no WebGL)', async () => {
      mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/png;base64,STUB');
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      await captureCandidates(wrapper);

      const bbox = wrapper.find('[data-testid="ai-candidate-0-bbox"]');
      expect(bbox.exists()).toBe(true);
      const style = bbox.attributes('style') ?? '';
      expect(style).toContain('left: 18%');
      expect(style).toContain('top: 22%');
      expect(style).toContain('width: 26%');
      expect(style).toContain('height: 29%');
      // 纯 DOM：没有 canvas / WebGL 参与
      expect(wrapper.find('canvas').exists()).toBe(false);
      // 候选卡片可点选切换
      expect(wrapper.find('[data-testid="ai-candidate-0"]').exists()).toBe(true);
    });

    it('renders no bbox frame at all when the candidate has no usable bbox', async () => {
      mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/png;base64,STUB');
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      mockApiClient.photoScan.mockResolvedValue({
        provider: 'mock-agentscope-user',
        candidates: [
          { ...candidate, bbox: [] },
          { ...candidate, name: '无 bbox 候选', bbox: [0.4, 0.4, 0.4, 0.4] },
          { ...candidate, name: '越界 bbox 候选', bbox: [0.2, 0.2, 1.6, 0.5] }
        ]
      });
      await wrapper
        .findAll('button')
        .find((b) => b.text().includes('模拟拍照触发 AI 识物'))!
        .trigger('click');
      await flushPromises();

      expect(wrapper.findAll('[data-testid$="-bbox"]')).toHaveLength(0);
      // 候选仍然渲染（只是不画框），不留空白框占位
      expect(wrapper.findAll('[data-testid^="ai-candidate-"]').length).toBeGreaterThanOrEqual(3);
    });

    it('falls back to derived icon when the candidate icon key is not whitelisted', async () => {
      mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/png;base64,STUB');
      const { store, wrapper } = mountOnlineModalWithCandidates();
      store.addModalOpen = true;
      await flushPromises();

      mockApiClient.photoScan.mockResolvedValue({
        provider: 'mock-agentscope-user',
        candidates: [{ ...candidate, icon: 'Not-A-Real-Icon' }]
      });
      await wrapper
        .findAll('button')
        .find((b) => b.text().includes('模拟拍照触发 AI 识物'))!
        .trigger('click');
      await flushPromises();

      await wrapper.find('form').trigger('submit');
      await flushPromises();

      const [, payload] = mockApiClient.createItem.mock.calls.at(-1)! as [number, Record<string, unknown>];
      expect(payload.iconKey).toBeUndefined();
      expect(payload.quantity).toBe(3);
    });
  });

  // ---- 项目负责人「可用」门槛：触控 ≥44dp / 数量范围可见 / 选中项可辨识 + 无障碍 ----
  describe('usable & accessible icon picker / quantity input', () => {
    function mountModal() {
      const store = useSpaceStore();
      store.selectedCompartmentId = 'comp_med_top';
      const wrapper = mount(PhotoScanModal);
      store.addModalOpen = true;
      return { store, wrapper };
    }

    it('守卫 ②（组件）：渲染按钮数 == RENDERABLE_ICON_KEYS.length，且每个按钮有中文 aria-label', async () => {
      const { wrapper } = mountModal();
      await flushPromises();

      const picker = wrapper.find('[data-testid="icon-picker"]');
      expect(picker.exists()).toBe(true);
      // role=group + 中文组名（屏幕阅读器念「图标选择」）
      expect(picker.attributes('role')).toBe('group');
      expect(picker.attributes('aria-label')).toBe('图标选择');

      const buttons = picker.findAll('button');
      expect(buttons).toHaveLength(RENDERABLE_ICON_KEYS.length);
      for (const [index, button] of buttons.entries()) {
        const key = RENDERABLE_ICON_KEYS[index];
        const label = button.attributes('aria-label') ?? '';
        expect(label.trim().length, `${key} 的 aria-label 为空`).toBeGreaterThan(0);
        expect(label).toBe(ITEM_ICON_LABELS[key]);
        // 不许把英文键名念给用户
        expect(label).not.toBe(key);
        expect(button.attributes('aria-pressed')).toBe('false');
        // 触控目标 ≥44dp
        expect(button.attributes('class') ?? '').toContain('min-h-[44px]');
        expect(button.attributes('class') ?? '').toContain('min-w-[44px]');
      }
      // 5 列网格（触控格数变少、单格变大）
      expect(picker.attributes('class') ?? '').toContain('grid-cols-5');
    });

    it('点选图标后 aria-pressed / 「已选：<中文名>」同步，恢复默认后回到默认文案', async () => {
      const { wrapper } = mountModal();
      await flushPromises();

      expect(wrapper.find('[data-testid="icon-selected-label"]').text()).toBe('已选：默认（按到期自动选）');

      await wrapper.find('[data-testid="icon-option-pill"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="icon-option-pill"]').attributes('aria-pressed')).toBe('true');
      expect(wrapper.find('[data-testid="icon-option-bandage"]').attributes('aria-pressed')).toBe('false');
      const selectedLabel = wrapper.find('[data-testid="icon-selected-label"]').text();
      expect(selectedLabel).toBe('已选：药品');
      // 选择器旁边的可见图标名也不能是英文键
      expect(selectedLabel).not.toContain('pill');

      await wrapper.find('[data-testid="icon-reset"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="icon-selected-label"]').text()).toBe('已选：默认（按到期自动选）');
      expect(wrapper.find('[data-testid="icon-option-pill"]').attributes('aria-pressed')).toBe('false');
    });

    it('数量输入：type=number + inputmode=numeric + 44dp 高 + 可见「1–999」提示', async () => {
      const { wrapper } = mountModal();
      await flushPromises();

      const quantity = wrapper.find('[data-testid="quantity-input"]');
      expect(quantity.exists()).toBe(true);
      expect(quantity.attributes('type')).toBe('number');
      expect(quantity.attributes('inputmode')).toBe('numeric');
      expect(quantity.attributes('min')).toBe('1');
      expect(quantity.attributes('max')).toBe('999');
      expect(quantity.attributes('class') ?? '').toContain('min-h-[44px]');

      // 范围提示必须是**界面上看得见的文字**（不是只有 min/max 属性）
      const hint = wrapper.find('[data-testid="quantity-hint"]');
      expect(hint.exists()).toBe(true);
      expect(hint.text()).toContain('1–999');
      expect(quantity.attributes('aria-describedby')).toBe(hint.attributes('id'));
    });

    it('数量越界/非法值仍按既有口径落库（UI 提示不改变 parseQuantity 语义）', async () => {
      const store = useSpaceStore();
      store.backendMode = 'online';
      store.selectedCompartmentId = 'comp_med_top';
      const wrapper = mount(PhotoScanModal);
      mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
      mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));

      store.addModalOpen = true;
      await flushPromises();
      await wrapper.find('input[type="text"]').setValue('数量守卫棉签');
      await wrapper.find('[data-testid="quantity-input"]').setValue('1200');
      await wrapper.find('form').trigger('submit');
      await flushPromises();

      const [, payload] = mockApiClient.createItem.mock.calls.at(-1)! as [number, Record<string, unknown>];
      expect(payload.quantity).toBe(999);
    });
  });

  describe('offline / reconnecting read-only & draft preservation', () => {
    it.each(['offline', 'reconnecting'] as const)(
      'disables AI capture and item submit in %s mode with zero write calls, preserves form/photo draft across reconnect, and submits once online',
      async (mode) => {
        const store = useSpaceStore();
        store.authState = 'authenticated';
        store.backendMode = 'online';
        store.selectedCompartmentId = '10003';
        mockApiClient.getToken.mockReturnValue('tok');
        mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
        mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));
        mockNativeBridge.captureCompartmentPhoto.mockResolvedValue('data:image/jpeg;base64,OFFLINE_KEEP');

        const wrapper = mount(PhotoScanModal);
        store.addModalOpen = true;
        await flushPromises();

        await wrapper.find('[data-testid="item-name-input"]').setValue('断网暂存退烧贴');
        await wrapper.find('[data-testid="quantity-input"]').setValue('2');
        store.backendMode = mode;
        await flushPromises();

        expect(wrapper.find('[data-testid="photo-scan-offline-hint"]').exists()).toBe(true);
        const captureBtn = wrapper.find('[data-testid="ai-capture-btn"]');
        const submitBtn = wrapper.find('[data-testid="submit-item-btn"]');
        expect(captureBtn.attributes('disabled')).toBeDefined();
        expect(captureBtn.attributes('aria-disabled')).toBe('true');
        expect(submitBtn.attributes('disabled')).toBeDefined();
        expect(submitBtn.attributes('aria-disabled')).toBe('true');

        await captureBtn.trigger('click');
        await wrapper.find('form').trigger('submit');
        await flushPromises();
        expect(mockNativeBridge.captureCompartmentPhoto).not.toHaveBeenCalled();
        expect(mockApiClient.photoScan).not.toHaveBeenCalled();
        expect(mockApiClient.createItem).not.toHaveBeenCalled();
        expect(store.addModalOpen).toBe(true);

        // 恢复在线并对账 → 表单草稿保留、按钮恢复可用并可成功提交
        const remote = structuredClone(MOCK_HOUSEHOLDS[0]);
        remote.snapshotVersion = 13;
        mockApiClient.getSnapshot.mockResolvedValue(remote);
        store.backendMode = 'online';
        await store.reconcileAfterReconnect();
        await flushPromises();

        expect(wrapper.find('[data-testid="photo-scan-offline-hint"]').exists()).toBe(false);
        expect((wrapper.find('[data-testid="item-name-input"]').element as HTMLInputElement).value).toBe(
          '断网暂存退烧贴'
        );
        expect((wrapper.find('[data-testid="quantity-input"]').element as HTMLInputElement).value).toBe('2');
        expect(wrapper.find('[data-testid="submit-item-btn"]').attributes('disabled')).toBeUndefined();

        await wrapper.find('form').trigger('submit');
        await flushPromises();
        await vi.waitFor(() => {
          expect(mockApiClient.createItem).toHaveBeenCalledTimes(1);
        });
        expect(store.addModalOpen).toBe(false);
        wrapper.unmount();
      }
    );
  });
});
