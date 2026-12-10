import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthPanel from '@/components/AuthPanel.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';

const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  changePassword: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  getSnapshot: vi.fn(),
  createItem: vi.fn(),
  takeItem: vi.fn(),
  returnItem: vi.fn(),
  photoScan: vi.fn(),
  createInvite: vi.fn(),
  subscribeHouseholdEvents: vi.fn()
}));

vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return { ...actual, apiClient: mockApiClient };
});

const { ApiError } = await import('@/services/apiClient');

function authResponse() {
  return {
    token: 'tok-1',
    userId: 1,
    username: 'demo',
    nickname: '我',
    avatarBg: '#D46B43',
    deviceType: 'WEB',
    defaultHouseholdId: 1001,
    households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER' as const, snapshotVersion: 12 }]
  };
}

describe('AuthPanel (PKG-01)', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockApiClient.getToken.mockReturnValue(null);
    mockApiClient.getSnapshot.mockResolvedValue(structuredClone(MOCK_HOUSEHOLDS[0]));
    mockApiClient.subscribeHouseholdEvents.mockReturnValue(() => undefined);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  function mountPanel(): VueWrapper {
    wrapper = mount(AuthPanel, { attachTo: document.body });
    return wrapper;
  }

  async function fillLogin(account = 'demo', password = 'stownest123'): Promise<void> {
    await wrapper!.find('[data-testid="auth-account-input"]').setValue(account);
    await wrapper!.find('[data-testid="auth-password-input"]').setValue(password);
  }

  it('renders login mode by default and keeps submit disabled until account+password exist', async () => {
    mountPanel();
    const submit = wrapper!.find('[data-testid="auth-submit-btn"]');
    expect(wrapper!.find('[data-testid="auth-panel"]').exists()).toBe(true);
    expect(submit.attributes('disabled')).toBeDefined();

    await fillLogin();
    expect(wrapper!.find('[data-testid="auth-submit-btn"]').attributes('disabled')).toBeUndefined();
  });

  it('shows 401 as "账号或密码错误" and never leaks backend internals', async () => {
    mockApiClient.login.mockRejectedValue(new ApiError('未登录或会话已失效', 401, 'UNAUTHORIZED'));
    mountPanel();
    await fillLogin();
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper!.find('[data-testid="auth-error"]').text()).toBe('账号或密码错误');
  });

  it('shows 429 with the remaining wait seconds from Retry-After', async () => {
    mockApiClient.login.mockRejectedValue(
      new ApiError('登录尝试过于频繁，请稍后再试', 429, 'TOO_MANY_REQUESTS', 42)
    );
    mountPanel();
    await fillLogin();
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper!.find('[data-testid="auth-error"]').text()).toContain('42 秒后再试');
  });

  it('[PKG-01] shows "短信通道未开通，请联系管理员" verbatim for 501/503 SMS_CHANNEL_UNAVAILABLE', async () => {
    mountPanel();
    await wrapper!.find('[data-testid="auth-tab-forgot"]').trigger('click');
    await wrapper!.find('[data-testid="auth-account-input"]').setValue('demo');
    mockApiClient.forgotPassword.mockRejectedValue(
      new ApiError('短信通道未开通，请联系管理员', 503, 'SMS_CHANNEL_UNAVAILABLE')
    );

    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper!.find('[data-testid="auth-error"]').text()).toBe('短信通道未开通，请联系管理员');
    // 通道不可用时不得假装进入验证码步骤
    expect(wrapper!.find('[data-testid="auth-reset-code-input"]').exists()).toBe(false);
  });

  it('[PKG-01] guards double submit with the submitting gate', async () => {
    let resolveLogin: ((value: unknown) => void) | undefined;
    mockApiClient.login.mockImplementation(
      () => new Promise((resolve) => {
        resolveLogin = resolve;
      })
    );
    mountPanel();
    await fillLogin();

    await wrapper!.find('form').trigger('submit');
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.login).toHaveBeenCalledTimes(1);

    resolveLogin?.(authResponse());
    await flushPromises();
    expect(useSpaceStore().authState).toBe('authenticated');
  });

  it('[PKG-01] forgot → reset two-step flow shows the neutral message and resets the password', async () => {
    mockApiClient.forgotPassword.mockResolvedValue({
      message: '如果账号存在，重置验证码已发送',
      sessionsRevoked: false
    });
    mockApiClient.resetPassword.mockResolvedValue({
      message: '密码已重置，请使用新密码登录',
      sessionsRevoked: true
    });

    mountPanel();
    await wrapper!.find('[data-testid="auth-tab-forgot"]').trigger('click');
    await wrapper!.find('[data-testid="auth-account-input"]').setValue('13800000001');
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.forgotPassword).toHaveBeenCalledWith('13800000001');
    expect(wrapper!.find('[data-testid="auth-info"]').text()).toBe('如果账号存在，重置验证码已发送');
    expect(wrapper!.find('[data-testid="auth-reset-code-input"]').exists()).toBe(true);

    await wrapper!.find('[data-testid="auth-reset-code-input"]').setValue('123456');
    await wrapper!.find('[data-testid="auth-reset-new-password"]').setValue('Stownest456');
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.resetPassword).toHaveBeenCalledWith('13800000001', '123456', 'Stownest456');
    // 重置成功后回到登录态，并提示用新密码登录
    expect(wrapper!.find('[data-testid="auth-reset-code-input"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="auth-info"]').text()).toContain('请用新密码登录');
  });

  it('[PKG-01] register submits username/nickname/optional phone and enters the app on success', async () => {
    mockApiClient.register.mockResolvedValue(authResponse());
    mountPanel();

    await wrapper!.find('[data-testid="auth-tab-register"]').trigger('click');
    await wrapper!.find('[data-testid="auth-register-username"]').setValue('linlin');
    await wrapper!.find('[data-testid="auth-register-nickname"]').setValue('琳琳');
    await wrapper!.find('[data-testid="auth-register-phone"]').setValue('');
    await wrapper!.find('[data-testid="auth-password-input"]').setValue('Stownest123');
    await wrapper!.find('form').trigger('submit');
    await flushPromises();

    expect(mockApiClient.register).toHaveBeenCalledWith({
      username: 'linlin',
      password: 'Stownest123',
      nickname: '琳琳',
      phone: undefined,
      deviceType: 'WEB'
    });
    expect(useSpaceStore().authState).toBe('authenticated');
  });
});
