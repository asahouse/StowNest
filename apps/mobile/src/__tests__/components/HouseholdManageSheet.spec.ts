import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HouseholdManageSheet from '@/components/HouseholdManageSheet.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import type { HouseholdRole } from '@/types/spatial';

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
  subscribeHouseholdEvents: vi.fn(),
  listHouseholdMembers: vi.fn(),
  removeHouseholdMember: vi.fn(),
  listHouseholdInvites: vi.fn(),
  revokeHouseholdInvite: vi.fn(),
  leaveHousehold: vi.fn(),
  transferHouseholdOwner: vi.fn(),
  dissolveHousehold: vi.fn()
}));

vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return { ...actual, apiClient: mockApiClient };
});

const { ApiError } = await import('@/services/apiClient');

const HOUSEHOLD_ID = 1001;
const HOUSEHOLD_NAME = '我的屋企';

function membersFixture() {
  return [
    {
      userId: 1,
      displayName: '我',
      initials: '我',
      avatarBg: '#D46B43',
      role: 'OWNER' as HouseholdRole,
      joinedAt: '2025-01-02T03:04:05Z'
    },
    {
      userId: 2,
      displayName: '妈妈',
      initials: '妈',
      avatarBg: '#8FA38B',
      role: 'ADMIN' as HouseholdRole,
      joinedAt: '2025-02-03T03:04:05Z'
    },
    {
      userId: 3,
      displayName: '爸爸',
      initials: '爸',
      avatarBg: '#6C849C',
      role: 'MEMBER' as HouseholdRole,
      joinedAt: '2025-03-04T03:04:05Z'
    }
  ];
}

function invitesFixture() {
  return [
    {
      inviteId: 71,
      inviteCode: 'ABC123',
      defaultRole: 'MEMBER' as HouseholdRole,
      expiresAt: '2030-01-01T00:00:00Z',
      maxUses: 10,
      usedCount: 3,
      revoked: false,
      expired: false,
      createdBy: 1,
      createdAt: '2025-03-01T00:00:00Z'
    },
    {
      inviteId: 72,
      inviteCode: 'ZZZ999',
      defaultRole: 'VIEWER' as HouseholdRole,
      expiresAt: '2020-01-01T00:00:00Z',
      maxUses: 2,
      usedCount: 2,
      revoked: true,
      expired: true,
      createdBy: 1,
      createdAt: '2025-02-01T00:00:00Z'
    }
  ];
}

describe('HouseholdManageSheet (PKG-02)', () => {
  let wrapper: VueWrapper | null = null;

  function seedStore(role: HouseholdRole): void {
    const store = useSpaceStore();
    store.backendMode = 'online';
    store.households = [structuredClone(MOCK_HOUSEHOLDS[0])];
    store.activeHouseholdId = HOUSEHOLD_ID;
    store.households[0].myRole = role;
    store.households[0].name = HOUSEHOLD_NAME;
    store.currentUser = { userId: 1, username: 'demo', nickname: '我' };
  }

  async function mountSheet(): Promise<VueWrapper> {
    wrapper = mount(HouseholdManageSheet, {
      props: { open: true },
      attachTo: document.body
    });
    await flushPromises();
    return wrapper;
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApiClient.listHouseholdMembers.mockResolvedValue(membersFixture());
    mockApiClient.listHouseholdInvites.mockResolvedValue(invitesFixture());
    mockApiClient.createInvite.mockResolvedValue({
      householdId: HOUSEHOLD_ID,
      inviteId: 80,
      inviteCode: 'NEW777',
      defaultRole: 'MEMBER',
      expiresAt: '2030-01-01T00:00:00Z',
      maxUses: 10,
      usedCount: 0
    });
    mockApiClient.revokeHouseholdInvite.mockResolvedValue({
      ...invitesFixture()[0],
      revoked: true
    });
    mockApiClient.removeHouseholdMember.mockResolvedValue({
      householdId: HOUSEHOLD_ID,
      removedUserId: 3,
      snapshotVersion: 13
    });
    mockApiClient.leaveHousehold.mockResolvedValue({
      householdId: HOUSEHOLD_ID,
      userId: 1,
      snapshotVersion: 13
    });
    mockApiClient.transferHouseholdOwner.mockResolvedValue({
      householdId: HOUSEHOLD_ID,
      previousOwnerUserId: 1,
      newOwnerUserId: 2
    });
    mockApiClient.dissolveHousehold.mockResolvedValue({ householdId: HOUSEHOLD_ID, dissolved: true });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  it('renders members with Chinese role badges and joinedAt for every role', async () => {
    seedStore('OWNER');
    await mountSheet();

    expect(wrapper!.find('[data-testid="hm-member-row-1"]').exists()).toBe(true);
    expect(wrapper!.find('[data-testid="hm-role-badge-1"]').text()).toBe('屋主');
    expect(wrapper!.find('[data-testid="hm-role-badge-2"]').text()).toBe('管理员');
    expect(wrapper!.find('[data-testid="hm-role-badge-3"]').text()).toBe('成员');
    expect(wrapper!.find('[data-testid="hm-member-row-2"]').text()).toContain('2025-02-03 加入');
    // OWNER 行永不提供移除按钮
    expect(wrapper!.find('[data-testid="hm-remove-btn-1"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-owner-protected-1"]').exists()).toBe(true);
    // OWNER 才有转让 / 解散
    expect(wrapper!.find('[data-testid="hm-transfer-btn"]').exists()).toBe(true);
    expect(wrapper!.find('[data-testid="hm-dissolve-btn"]').exists()).toBe(true);
  });

  it('VIEWER/只读 only sees the member list and leave — no invite generation, removal, transfer or dissolve', async () => {
    seedStore('VIEWER');
    await mountSheet();

    expect(wrapper!.find('[data-testid="hm-role-badge-3"]').text()).toBe('成员');
    expect(wrapper!.find('[data-testid="hm-invite-generate-btn"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-invite-row-71"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-remove-btn-3"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-transfer-btn"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-dissolve-btn"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-leave-btn"]').exists()).toBe(true);
    expect(mockApiClient.listHouseholdInvites).not.toHaveBeenCalled();
  });

  /**
   * 邀请码管理现在是「面板内二级页」（issue #41 §3.2 / A6）：主页面 → `data-page-push`，
   * 返回箭头 `data-page-back`。同一个 surface 内换内容，不新增 z 层。
   * 因此断言邀请码 UI 前必须先 push 进二级页——这不是放宽断言，是要测的那条路径变了。
   */
  async function openInvitesPage(): Promise<void> {
    const entry = wrapper!.find('[data-testid="hm-invite-page-entry"]');
    expect(entry.exists()).toBe(true);
    await entry.trigger('click');
    await flushPromises();
  }

  it('MEMBER sees no management actions but can still leave', async () => {
    seedStore('MEMBER');
    await mountSheet();

    expect(wrapper!.find('[data-testid="hm-invite-generate-btn"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-remove-btn-3"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-leave-btn"]').exists()).toBe(true);
  });

  it('ADMIN can manage invites and remove non-OWNER members, but has no OWNER-only actions', async () => {
    seedStore('ADMIN');
    await mountSheet();
    // 成员移除在主页面；邀请码管理在面板内二级页
    expect(wrapper!.find('[data-testid="hm-remove-btn-3"]').exists()).toBe(true);
    await openInvitesPage();

    expect(wrapper!.find('[data-testid="hm-invite-generate-btn"]').exists()).toBe(true);
    expect(wrapper!.find('[data-testid="hm-remove-btn-3"]').exists()).toBe(true);
    expect(wrapper!.find('[data-testid="hm-remove-btn-1"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-transfer-btn"]').exists()).toBe(false);
    expect(wrapper!.find('[data-testid="hm-dissolve-btn"]').exists()).toBe(false);
  });

  it('generates an invite with the selected role and refreshes the list', async () => {
    seedStore('OWNER');
    await mountSheet();
    await openInvitesPage();

    await wrapper!.find('[data-testid="hm-invite-role-select"]').setValue('VIEWER');
    await wrapper!.find('[data-testid="hm-invite-generate-btn"]').trigger('click');
    await flushPromises();

    expect(mockApiClient.createInvite).toHaveBeenCalledWith(HOUSEHOLD_ID, 'VIEWER');
    expect(useSpaceStore().toastMessage).toContain('NEW777');
    expect(mockApiClient.listHouseholdInvites).toHaveBeenCalledTimes(2);
  });

  it('shows remaining uses and expiry for active invites, and revokes idempotently', async () => {
    seedStore('ADMIN');
    await mountSheet();
    await openInvitesPage();

    const row = wrapper!.find('[data-testid="hm-invite-row-71"]');
    expect(row.text()).toContain('ABC123');
    expect(row.text()).toContain('剩余 7 次');
    // 已撤销/已过期条目不在待用列表里
    expect(wrapper!.find('[data-testid="hm-invite-row-72"]').exists()).toBe(false);

    await wrapper!.find('[data-testid="hm-invite-revoke-71"]').trigger('click');
    await flushPromises();
    expect(mockApiClient.revokeHouseholdInvite).toHaveBeenCalledWith(HOUSEHOLD_ID, 71);
    expect(useSpaceStore().toastMessage).toContain('已撤销');
  });

  it('removes a member only after inline confirmation', async () => {
    seedStore('ADMIN');
    await mountSheet();

    await wrapper!.find('[data-testid="hm-remove-btn-3"]').trigger('click');
    expect(mockApiClient.removeHouseholdMember).not.toHaveBeenCalled();
    await wrapper!.find('[data-testid="hm-remove-confirm-3"]').trigger('click');
    await flushPromises();

    expect(mockApiClient.removeHouseholdMember).toHaveBeenCalledWith(HOUSEHOLD_ID, 3);
    expect(wrapper!.emitted('changed')).toBeTruthy();
  });

  it('disables leave for a sole OWNER and explains why', async () => {
    seedStore('OWNER');
    await mountSheet();

    const leave = wrapper!.find('[data-testid="hm-leave-btn"]');
    expect(leave.attributes('disabled')).toBeDefined();
    expect(wrapper!.find('[data-testid="hm-sole-owner-hint"]').text()).toContain('请先转让屋企或解散');
    expect(wrapper!.find('[data-testid="hm-leave-confirm"]').exists()).toBe(false);
  });

  it('lets a non-sole OWNER leave after confirmation and closes the sheet', async () => {
    seedStore('OWNER');
    mockApiClient.listHouseholdMembers.mockResolvedValue([
      ...membersFixture(),
      {
        userId: 9,
        displayName: '妈妈家',
        initials: '妈',
        avatarBg: '#8FA38B',
        role: 'OWNER' as HouseholdRole,
        joinedAt: '2025-04-01T00:00:00Z'
      }
    ]);
    await mountSheet();

    await wrapper!.find('[data-testid="hm-leave-btn"]').trigger('click');
    await wrapper!.find('[data-testid="hm-leave-confirm"]').trigger('click');
    await flushPromises();

    expect(mockApiClient.leaveHousehold).toHaveBeenCalledWith(HOUSEHOLD_ID);
    expect(wrapper!.emitted('close')).toBeTruthy();
  });

  it('requires the exact household name before dissolving', async () => {
    seedStore('OWNER');
    await mountSheet();

    const btn = () => wrapper!.find('[data-testid="hm-dissolve-btn"]');
    expect(btn().attributes('disabled')).toBeDefined();

    await wrapper!.find('[data-testid="hm-dissolve-input"]').setValue('我的家');
    expect(btn().attributes('disabled')).toBeDefined();

    await wrapper!.find('[data-testid="hm-dissolve-input"]').setValue(HOUSEHOLD_NAME);
    expect(btn().attributes('disabled')).toBeUndefined();

    await btn().trigger('click');
    await wrapper!.find('[data-testid="hm-dissolve-confirm"]').trigger('click');
    await flushPromises();

    expect(mockApiClient.dissolveHousehold).toHaveBeenCalledWith(HOUSEHOLD_ID, HOUSEHOLD_NAME);
  });

  it('transfers ownership to a selected member after confirmation', async () => {
    seedStore('OWNER');
    await mountSheet();

    await wrapper!.find('[data-testid="hm-transfer-target"]').setValue('2');
    await wrapper!.find('[data-testid="hm-transfer-btn"]').trigger('click');
    await wrapper!.find('[data-testid="hm-transfer-confirm"]').trigger('click');
    await flushPromises();

    expect(mockApiClient.transferHouseholdOwner).toHaveBeenCalledWith(HOUSEHOLD_ID, 2);
  });

  it('maps 403 / 409 / 429 failures to readable Chinese copy', async () => {
    seedStore('ADMIN');
    mockApiClient.removeHouseholdMember.mockRejectedValue(
      new ApiError('需要屋企角色 ADMIN 及以上', 403, 'HOUSEHOLD_ACCESS_DENIED')
    );
    await mountSheet();

    await wrapper!.find('[data-testid="hm-remove-btn-3"]').trigger('click');
    await wrapper!.find('[data-testid="hm-remove-confirm-3"]').trigger('click');
    await flushPromises();
    expect(wrapper!.find('[data-testid="hm-error"]').text()).toContain('无权执行该操作');

    mockApiClient.removeHouseholdMember.mockRejectedValue(
      new ApiError('你已是该屋企成员', 409, 'CONFLICT')
    );
    await wrapper!.find('[data-testid="hm-remove-confirm-3"]').trigger('click');
    await flushPromises();
    expect(wrapper!.find('[data-testid="hm-error"]').text()).toContain('你已是该屋企成员');

    mockApiClient.removeHouseholdMember.mockRejectedValue(
      new ApiError('请求过于频繁', 429, 'TOO_MANY_REQUESTS', 37)
    );
    await wrapper!.find('[data-testid="hm-remove-confirm-3"]').trigger('click');
    await flushPromises();
    expect(wrapper!.find('[data-testid="hm-error"]').text()).toContain('37 秒后再试');
  });

  it('offline/mock mode explains that household management needs the backend', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    await mountSheet();

    expect(wrapper!.find('[data-testid="hm-error"]').text()).toContain('离线预览模式');
    expect(mockApiClient.listHouseholdMembers).not.toHaveBeenCalled();
  });

  it.each(['offline', 'reconnecting'] as const)(
    'disables all write controls and makes zero write requests in %s mode, then reconciles and preserves drafts on online',
    async (mode) => {
      seedStore('OWNER');
      await mountSheet();

      const store = useSpaceStore();
      // 输入未提交草稿：转让目标与解散屋企确认名
      await wrapper!.find('[data-testid="hm-transfer-target"]').setValue('2');
      await wrapper!.find('[data-testid="hm-dissolve-input"]').setValue(HOUSEHOLD_NAME);

      store.backendMode = mode;
      await flushPromises();

      expect(wrapper!.find('[data-testid="hm-error"]').text()).toContain(
        mode === 'offline' ? '当前离线' : '重连中'
      );

      // 主页按钮禁用
      expect(wrapper!.find('[data-testid="hm-remove-btn-3"]').attributes('disabled')).toBeDefined();
      expect(wrapper!.find('[data-testid="hm-leave-btn"]').attributes('disabled')).toBeDefined();
      expect(wrapper!.find('[data-testid="hm-transfer-btn"]').attributes('disabled')).toBeDefined();
      expect(wrapper!.find('[data-testid="hm-dissolve-btn"]').attributes('disabled')).toBeDefined();

      // 二级页（邀请码管理）按钮禁用
      await openInvitesPage();
      expect(wrapper!.find('[data-testid="hm-invite-generate-btn"]').attributes('disabled')).toBeDefined();
      expect(wrapper!.find('[data-testid="hm-invite-revoke-71"]').attributes('disabled')).toBeDefined();

      await wrapper!.find('[data-testid="hm-invite-generate-btn"]').trigger('click');
      await wrapper!.find('[data-testid="hm-invite-revoke-71"]').trigger('click');
      await flushPromises();
      expect(mockApiClient.createInvite).not.toHaveBeenCalled();
      expect(mockApiClient.revokeHouseholdInvite).not.toHaveBeenCalled();
      expect(mockApiClient.removeHouseholdMember).not.toHaveBeenCalled();
      expect(mockApiClient.leaveHousehold).not.toHaveBeenCalled();
      expect(mockApiClient.transferHouseholdOwner).not.toHaveBeenCalled();
      expect(mockApiClient.dissolveHousehold).not.toHaveBeenCalled();

      // 返回主页，恢复在线 → 自动清掉离线错误、刷新成员与邀请码、保留未提交草稿并恢复按钮可用
      await wrapper!.find('[data-testid="hm-invite-page-back"]').trigger('click');
      mockApiClient.listHouseholdMembers.mockClear();
      mockApiClient.listHouseholdInvites.mockClear();

      store.backendMode = 'online';
      await flushPromises();
      await vi.waitFor(() => {
        expect(mockApiClient.listHouseholdMembers).toHaveBeenCalledWith(HOUSEHOLD_ID);
      });

      expect(wrapper!.find('[data-testid="hm-error"]').exists()).toBe(false);
      expect((wrapper!.find('[data-testid="hm-dissolve-input"]').element as HTMLInputElement).value).toBe(
        HOUSEHOLD_NAME
      );
      expect((wrapper!.find('[data-testid="hm-transfer-target"]').element as HTMLSelectElement).value).toBe('2');
      expect(wrapper!.find('[data-testid="hm-dissolve-btn"]').attributes('disabled')).toBeUndefined();
      expect(wrapper!.find('[data-testid="hm-transfer-btn"]').attributes('disabled')).toBeUndefined();
    }
  );
});
