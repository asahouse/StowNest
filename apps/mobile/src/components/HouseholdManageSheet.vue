<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowLeft, Check, Copy, Crown, LogOut, ShieldAlert, Trash2, UserMinus, UserPlus, X } from 'lucide-vue-next';
import { apiClient, ApiError } from '@/services/apiClient';
import type { HouseholdInviteDto, HouseholdMemberDto } from '@/services/apiClient';
import { useSpaceStore } from '@/stores/useSpaceStore';
import type { HouseholdRole } from '@/types/spatial';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'changed'): void }>();

const store = useSpaceStore();

/** 家庭管理面板的中文角色徽章（屋主 / 管理员 / 成员 / 只读） */
const ROLE_BADGE: Record<HouseholdRole, { label: string; cls: string }> = {
  OWNER: { label: '屋主', cls: 'bg-[#FBF0EB] text-[#AE4722] ring-1 ring-[#D46B43]/25' },
  ADMIN: { label: '管理员', cls: 'bg-[#EEF5EE] text-[#3F6B42]' },
  MEMBER: { label: '成员', cls: 'bg-[#EEF2F6] text-[#4A6178]' },
  VIEWER: { label: '只读', cls: 'bg-[#EAE6DE] text-[#5E5850]' }
};

const members = ref<HouseholdMemberDto[]>([]);
const invites = ref<HouseholdInviteDto[]>([]);
const loading = ref(false);
const busy = ref(false);
const errorText = ref('');
const newInviteRole = ref<HouseholdRole>('MEMBER');
const pendingRemovalId = ref<number | null>(null);
const leaveConfirming = ref(false);
const transferTarget = ref<number | null>(null);
const transferConfirming = ref(false);
const dissolveName = ref('');
const dissolveConfirming = ref(false);
/**
 * 面板内二级页（A6 / §3.2）：同一 surface 内换内容，**不是新开浮层、不新增 z 层**。
 * 主页面 → 邀请码管理（`data-page-push`）；返回箭头 `data-page-back` 逐层退回。
 */
const subPage = ref<'main' | 'invites'>('main');

const householdId = computed(() => store.activeHouseholdId);
const householdName = computed(() => store.activeHousehold.name);
const myRole = computed<HouseholdRole>(() => store.activeHousehold.myRole);
const isOwner = computed(() => myRole.value === 'OWNER');
const canManageInvites = computed(() => myRole.value === 'ADMIN' || myRole.value === 'OWNER');
const canRemoveMembers = computed(() => myRole.value === 'ADMIN' || myRole.value === 'OWNER');
const ownerCount = computed(() => members.value.filter((m) => m.role === 'OWNER').length);
const soleOwner = computed(() => isOwner.value && ownerCount.value <= 1);
const transferCandidates = computed(() =>
  members.value.filter((m) => m.userId !== store.currentUser.userId)
);
const dissolveNameMatches = computed(
  () => dissolveName.value.trim().length > 0 && dissolveName.value.trim() === householdName.value
);
const activeInvites = computed(() => invites.value.filter((i) => !i.revoked && !i.expired));
const writeDisabled = computed(() => busy.value || store.backendMode !== 'online');

function guardHouseholdWrite(): boolean {
  if (store.isNetworkReadOnly) {
    errorText.value = store.offlineWriteHint;
    store.rejectWhileDisconnected();
    return false;
  }
  if (store.backendMode !== 'online') {
    errorText.value = '离线预览模式不支持家庭管理，请连接服务端后再试';
    return false;
  }
  return true;
}

function roleBadge(role: HouseholdRole | string) {
  return ROLE_BADGE[(role as HouseholdRole) in ROLE_BADGE ? (role as HouseholdRole) : 'VIEWER'];
}

/** 403 / 409 / 429 分别给出可读文案，其余原样透出后端 message。 */
function describeError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return '当前身份无权执行该操作（可能需要屋主或管理员）';
    if (err.status === 404) return err.message || '目标已不存在，请刷新';
    if (err.status === 409) return err.message || '操作冲突，请刷新后重试';
    if (err.status === 429) {
      return `操作过于频繁，请 ${err.retryAfterSec ?? 60} 秒后再试`;
    }
    return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function formatJoinedAt(raw: string | null | undefined): string {
  if (!raw) return '刚加入';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '刚加入';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} 加入`;
}

function formatExpiry(raw: string | null | undefined): string {
  if (!raw) return '长期有效';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '长期有效';
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 到期`;
}

async function refresh(): Promise<void> {
  if (store.backendMode !== 'online') {
    // 断网/重连中与本地演示模式要分开说：前者是网络故障，后者是用户显式选的离线预览
    errorText.value = store.isNetworkReadOnly
      ? store.offlineWriteHint
      : '离线预览模式不支持家庭管理，请连接服务端后再试';
    if (members.value.length === 0) {
      members.value = store.activeHousehold.members.map((m) => ({
        userId: m.userId,
        displayName: m.name,
        initials: m.initials,
        avatarBg: m.avatarBg,
        role: m.role,
        joinedAt: null
      }));
      invites.value = [];
    }
    return;
  }
  loading.value = true;
  errorText.value = '';
  try {
    const [memberList, inviteList] = await Promise.all([
      apiClient.listHouseholdMembers(householdId.value),
      canManageInvites.value ? apiClient.listHouseholdInvites(householdId.value) : Promise.resolve([])
    ]);
    members.value = memberList;
    invites.value = inviteList;
  } catch (err) {
    errorText.value = describeError(err, '家庭成员加载失败，请稍后重试');
  } finally {
    loading.value = false;
  }
}

function resetTransientState(): void {
  pendingRemovalId.value = null;
  leaveConfirming.value = false;
  transferTarget.value = null;
  transferConfirming.value = false;
  dissolveName.value = '';
  dissolveConfirming.value = false;
}

watch(
  () => props.open,
  (open) => {
    // 每次开/关都把二级页退回主页面：不允许带着上一轮的 push 深度重开（A6）
    subPage.value = 'main';
    if (open) {
      resetTransientState();
      void refresh();
    }
  },
  { immediate: true }
);

watch(
  () => store.backendMode,
  (next, prev) => {
    if (!props.open) return;
    if (next === 'offline' || next === 'reconnecting') {
      errorText.value = store.offlineWriteHint;
      return;
    }
    if (next === 'online' && prev && prev !== 'online') {
      errorText.value = '';
      void refresh();
    }
  }
);

function notifyChanged(): void {
  emit('changed');
}

async function generateInvite(): Promise<void> {
  if (busy.value || !canManageInvites.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    const res = await apiClient.createInvite(householdId.value, newInviteRole.value);
    store.showToast(
      `已生成邀请码「${res.inviteCode}」，默认身份：${roleBadge(res.defaultRole).label}`
    );
    await refresh();
    notifyChanged();
  } catch (err) {
    errorText.value = describeError(err, '生成邀请码失败');
  } finally {
    busy.value = false;
  }
}

async function copyInvite(code: string): Promise<void> {
  try {
    const clipboard = (globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } })
      .navigator?.clipboard;
    if (clipboard?.writeText) {
      await clipboard.writeText(code);
    }
    store.showToast(`邀请码「${code}」已复制`);
  } catch {
    store.showToast(`复制失败，请手动记录邀请码「${code}」`);
  }
}

async function revokeInvite(invite: HouseholdInviteDto): Promise<void> {
  if (busy.value || !canManageInvites.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    await apiClient.revokeHouseholdInvite(householdId.value, invite.inviteId);
    store.showToast(`邀请码「${invite.inviteCode}」已撤销`);
    await refresh();
  } catch (err) {
    errorText.value = describeError(err, '撤销邀请码失败');
  } finally {
    busy.value = false;
  }
}

async function confirmRemove(): Promise<void> {
  const target = pendingRemovalId.value;
  if (target === null || busy.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    await apiClient.removeHouseholdMember(householdId.value, target);
    store.showToast('已移除该成员');
    pendingRemovalId.value = null;
    await refresh();
    notifyChanged();
  } catch (err) {
    errorText.value = describeError(err, '移除成员失败');
  } finally {
    busy.value = false;
  }
}

async function confirmLeave(): Promise<void> {
  if (busy.value || soleOwner.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    await apiClient.leaveHousehold(householdId.value);
    store.showToast('已退出该屋企');
    leaveConfirming.value = false;
    emit('close');
    notifyChanged();
  } catch (err) {
    errorText.value = describeError(err, '退出屋企失败');
  } finally {
    busy.value = false;
  }
}

async function confirmTransfer(): Promise<void> {
  const target = transferTarget.value;
  if (target === null || busy.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    await apiClient.transferHouseholdOwner(householdId.value, target);
    store.showToast('屋主已转让');
    transferConfirming.value = false;
    transferTarget.value = null;
    await refresh();
    notifyChanged();
  } catch (err) {
    errorText.value = describeError(err, '转让屋主失败');
  } finally {
    busy.value = false;
  }
}

async function confirmDissolve(): Promise<void> {
  if (!dissolveNameMatches.value || busy.value || !guardHouseholdWrite()) return;
  busy.value = true;
  errorText.value = '';
  try {
    await apiClient.dissolveHousehold(householdId.value, dissolveName.value.trim());
    store.showToast('屋企已解散');
    dissolveConfirming.value = false;
    emit('close');
    notifyChanged();
  } catch (err) {
    errorText.value = describeError(err, '解散屋企失败');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    data-testid="household-manage-sheet"
    data-overlay-task="household"
    class="fixed inset-0 z-[var(--z-task)] flex flex-col justify-end bg-[#2B2825]/35"
    @click.self="emit('close')"
  >
    <section
      class="w-full max-h-[88vh] overflow-y-auto custom-scroll rounded-t-3xl bg-white shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <header class="sticky top-0 z-[var(--z-pin)] bg-white/95 backdrop-blur px-4 pt-3 pb-2.5 border-b border-[#F2EFE8]">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-h2 font-semibold text-[#2B2825] truncate">家庭管理 · {{ householdName }}</h2>
            <p class="text-caption text-[#756F67] mt-0.5">
              你的身份
              <span
                data-testid="hm-my-role"
                class="ml-1 px-1.5 py-0.5 rounded-md text-micro font-medium"
                :class="roleBadge(myRole).cls"
              >{{ roleBadge(myRole).label }}</span>
            </p>
          </div>
          <button
            type="button"
            data-testid="hm-close-btn"
            data-close-task="household"
            class="w-11 h-11 shrink-0 flex items-center justify-center rounded-2xl text-[#756F67] hover:bg-[#F3F1EC]"
            title="关闭家庭管理"
            @click="emit('close')"
          >
            <X class="w-5 h-5" />
          </button>
        </div>
      </header>

      <p
        v-if="errorText"
        data-testid="hm-error"
        class="mx-4 mt-3 px-3 py-2 rounded-xl bg-[#FDECE8] text-label leading-relaxed text-[#B03720]"
      >
        {{ errorText }}
      </p>

      <!-- 成员列表 -->
      <div class="px-4 mt-3">
        <h3 class="text-caption font-semibold text-[#2B2825] mb-2">家庭成员 · {{ members.length }} 人</h3>
        <div v-if="loading" class="py-6 text-center text-label text-[#756F67]">成员加载中…</div>
        <div v-else class="flex flex-col gap-2">
          <div
            v-for="m in members"
            :key="m.userId"
            :data-testid="`hm-member-row-${m.userId}`"
            class="flex items-center gap-2.5 p-2.5 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC]"
          >
            <div
              class="w-9 h-9 rounded-full text-caption font-semibold text-white flex items-center justify-center shrink-0"
              :style="{ background: m.avatarBg }"
            >
              {{ m.initials }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-caption font-medium text-[#2B2825] truncate">{{ m.displayName }}</span>
                <Crown v-if="m.role === 'OWNER'" class="w-3 h-3 text-[#D46B43] shrink-0" />
              </div>
              <div class="text-micro text-[#756F67] mt-0.5">{{ formatJoinedAt(m.joinedAt) }}</div>
            </div>
            <span
              :data-testid="`hm-role-badge-${m.userId}`"
              class="px-1.5 py-0.5 rounded-md text-micro font-medium shrink-0"
              :class="roleBadge(m.role).cls"
            >{{ roleBadge(m.role).label }}</span>

            <template v-if="canRemoveMembers && m.role !== 'OWNER' && m.userId !== store.currentUser.userId">
              <button
                v-if="pendingRemovalId !== m.userId"
                type="button"
                :data-testid="`hm-remove-btn-${m.userId}`"
                :disabled="writeDisabled"
                :aria-disabled="writeDisabled ? 'true' : undefined"
                class="min-h-[44px] px-2.5 rounded-xl text-caption font-medium text-[#B03720] bg-white border border-[#EAE5DC] flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                @click="pendingRemovalId = m.userId"
              >
                <UserMinus class="w-3 h-3" />移除
              </button>
              <button
                v-else
                type="button"
                :data-testid="`hm-remove-confirm-${m.userId}`"
                :disabled="writeDisabled"
                :aria-disabled="writeDisabled ? 'true' : undefined"
                class="min-h-[44px] px-2.5 rounded-xl text-caption font-semibold text-white bg-[#B03720] disabled:opacity-50 disabled:cursor-not-allowed"
                @click="confirmRemove"
              >确认移除</button>
            </template>
            <span
              v-else-if="m.role === 'OWNER'"
              :data-testid="`hm-owner-protected-${m.userId}`"
              class="text-micro text-[#A49E95] shrink-0"
            >屋主不可移除</span>
          </div>
        </div>
      </div>

      <!-- 邀请码入口 → 面板内二级页（push，不新增 z 层；A6） -->
      <div v-if="canManageInvites && subPage === 'main'" class="px-4 mt-5">
        <button
          type="button"
          data-page-push="invites"
          data-testid="hm-invite-page-entry"
          class="min-h-[44px] w-full px-3.5 rounded-2xl bg-white border border-[#E6E1D8] hover:border-[#D46B43] text-caption font-medium text-[#2B2825] flex items-center justify-between transition"
          @click="subPage = 'invites'"
        >
          <span class="flex items-center gap-1.5">
            <UserPlus class="w-3.5 h-3.5 text-[#AE4722]" />邀请码管理
          </span>
          <span class="text-micro text-[#756F67]">{{ activeInvites.length }} 个待用 →</span>
        </button>
      </div>

      <!-- 邀请码（ADMIN / OWNER，同一个面板内的二级页） -->
      <div v-if="canManageInvites && subPage === 'invites'" class="px-4 mt-5" data-page="invites">
        <div class="flex items-center gap-2 mb-2">
          <button
            type="button"
            data-page-back="main"
            data-testid="hm-invite-page-back"
            class="w-11 h-11 shrink-0 flex items-center justify-center rounded-2xl text-[#756F67] hover:bg-[#F3F1EC]"
            title="返回家庭管理"
            @click="subPage = 'main'"
          >
            <ArrowLeft class="w-4 h-4" />
          </button>
          <h3 class="text-caption font-semibold text-[#2B2825]">邀请码</h3>
        </div>
        <div class="flex items-center gap-2">
          <select
            v-model="newInviteRole"
            data-testid="hm-invite-role-select"
            class="min-h-[44px] flex-1 rounded-2xl border border-[#E6E1D8] bg-white px-3 text-caption text-[#2B2825]"
          >
            <option value="MEMBER">成员（可入库/拿取）</option>
            <option value="VIEWER">只读（仅查看）</option>
            <option v-if="isOwner" value="ADMIN">管理员</option>
          </select>
          <button
            type="button"
            data-testid="hm-invite-generate-btn"
            class="min-h-[44px] px-3.5 rounded-2xl bg-[#2B2825] text-white text-caption font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="writeDisabled"
            :aria-disabled="writeDisabled ? 'true' : undefined"
            @click="generateInvite"
          >
            <UserPlus class="w-3.5 h-3.5" />生成邀请码
          </button>
        </div>

        <div v-if="activeInvites.length === 0" class="mt-2.5 text-caption text-[#756F67]">
          暂无待用邀请码，生成后可分享给家人。
        </div>
        <div v-else class="mt-2.5 flex flex-col gap-2">
          <div
            v-for="inv in activeInvites"
            :key="inv.inviteId"
            :data-testid="`hm-invite-row-${inv.inviteId}`"
            class="p-2.5 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC]"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-body font-semibold tracking-wider text-[#2B2825]">{{ inv.inviteCode }}</span>
              <span class="px-1.5 py-0.5 rounded-md text-micro font-medium" :class="roleBadge(inv.defaultRole).cls">
                {{ roleBadge(inv.defaultRole).label }}
              </span>
            </div>
            <div class="text-micro text-[#756F67] mt-1">
              剩余 {{ Math.max(0, inv.maxUses - inv.usedCount) }} 次 · {{ formatExpiry(inv.expiresAt) }}
            </div>
            <div class="flex items-center gap-2 mt-2">
              <button
                type="button"
                :data-testid="`hm-invite-copy-${inv.inviteId}`"
                class="min-h-[44px] px-3 rounded-xl bg-white border border-[#E6E1D8] text-caption font-medium text-[#2B2825] flex items-center gap-1"
                @click="copyInvite(inv.inviteCode)"
              >
                <Copy class="w-3 h-3" />复制
              </button>
              <button
                type="button"
                :data-testid="`hm-invite-revoke-${inv.inviteId}`"
                :disabled="writeDisabled"
                :aria-disabled="writeDisabled ? 'true' : undefined"
                class="min-h-[44px] px-3 rounded-xl bg-white border border-[#E6E1D8] text-caption font-medium text-[#B03720] flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                @click="revokeInvite(inv)"
              >
                <X class="w-3 h-3" />撤销
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 危险区：退出 / 转让 / 解散 -->
      <div class="px-4 mt-5">
        <h3 class="text-caption font-semibold text-[#2B2825] mb-2">屋企设置</h3>

        <div class="p-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] flex flex-col gap-2.5">
          <button
            type="button"
            data-testid="hm-leave-btn"
            class="min-h-[44px] w-full rounded-xl bg-white border border-[#E6E1D8] text-caption font-medium text-[#2B2825] flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="soleOwner || writeDisabled"
            :aria-disabled="soleOwner || writeDisabled ? 'true' : undefined"
            @click="leaveConfirming = true"
          >
            <LogOut class="w-3.5 h-3.5 text-[#AE4722]" />退出屋企
          </button>
          <p v-if="soleOwner" data-testid="hm-sole-owner-hint" class="text-micro text-[#8E5D09] leading-relaxed">
            你是唯一屋主，请先转让屋企或解散，再退出。
          </p>
          <div v-if="leaveConfirming && !soleOwner" class="flex items-center gap-2">
            <span class="text-micro text-[#756F67] flex-1">退出后将失去本屋企访问权限，确定？</span>
            <button
              type="button"
              data-testid="hm-leave-confirm"
              :disabled="writeDisabled"
              :aria-disabled="writeDisabled ? 'true' : undefined"
              class="min-h-[44px] px-3 rounded-xl bg-[#B03720] text-white text-caption font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              @click="confirmLeave"
            >确认退出</button>
          </div>

          <template v-if="isOwner">
            <div class="h-px bg-[#EAE5DC]" />
            <select
              v-model="transferTarget"
              data-testid="hm-transfer-target"
              class="min-h-[44px] w-full rounded-xl border border-[#E6E1D8] bg-white px-3 text-caption text-[#2B2825]"
            >
              <option :value="null">选择接手屋主的成员…</option>
              <option v-for="m in transferCandidates" :key="m.userId" :value="m.userId">
                {{ m.displayName }}（{{ roleBadge(m.role).label }}）
              </option>
            </select>
            <button
              type="button"
              data-testid="hm-transfer-btn"
              class="min-h-[44px] w-full rounded-xl bg-white border border-[#E6E1D8] text-caption font-medium text-[#2B2825] disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="transferTarget === null || writeDisabled"
              :aria-disabled="transferTarget === null || writeDisabled ? 'true' : undefined"
              @click="transferConfirming = true"
            >转让屋主</button>
            <div v-if="transferConfirming && transferTarget !== null" class="flex items-center gap-2">
              <span class="text-micro text-[#756F67] flex-1">转让后自己将降为管理员，确定？</span>
              <button
                type="button"
                data-testid="hm-transfer-confirm"
                :disabled="writeDisabled"
                :aria-disabled="writeDisabled ? 'true' : undefined"
                class="min-h-[44px] px-3 rounded-xl bg-[#2B2825] text-white text-caption font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                @click="confirmTransfer"
              >确认转让</button>
            </div>

            <div class="h-px bg-[#EAE5DC]" />
            <label class="text-micro text-[#756F67] flex items-center gap-1.5">
              <ShieldAlert class="w-3.5 h-3.5 text-[#B03720]" />
              解散屋企：输入屋企名「{{ householdName }}」确认
            </label>
            <input
              v-model="dissolveName"
              data-testid="hm-dissolve-input"
              type="text"
              :placeholder="householdName"
              class="min-h-[44px] w-full rounded-xl border border-[#E6E1D8] bg-white px-3 text-caption text-[#2B2825]"
            />
            <button
              type="button"
              data-testid="hm-dissolve-btn"
              class="min-h-[44px] w-full rounded-xl bg-[#B03720] text-white text-caption font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
              :disabled="!dissolveNameMatches || writeDisabled"
              :aria-disabled="!dissolveNameMatches || writeDisabled ? 'true' : undefined"
              @click="dissolveConfirming = true"
            >
              <Trash2 class="w-3.5 h-3.5" />解散屋企
            </button>
            <div v-if="dissolveConfirming && dissolveNameMatches" class="flex items-center gap-2">
              <span class="text-micro text-[#B03720] flex-1">房间、家具、物品与成员将被全部删除，不可恢复。</span>
              <button
                type="button"
                data-testid="hm-dissolve-confirm"
                :disabled="writeDisabled"
                :aria-disabled="writeDisabled ? 'true' : undefined"
                class="min-h-[44px] px-3 rounded-xl bg-[#B03720] text-white text-caption font-semibold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                @click="confirmDissolve"
              >
                <Check class="w-3 h-3" />确认解散
              </button>
            </div>
          </template>
        </div>

        <p class="mt-2 text-micro text-[#A49E95] leading-relaxed">
          只读身份仅可查看成员与退出；管理员可管理邀请码与移除成员；屋主额外可转让与解散。
        </p>
      </div>
    </section>
  </div>
</template>
