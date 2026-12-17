<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { Check, ChevronDown, ChevronUp, MoveRight, PackageSearch, Trash2, X } from 'lucide-vue-next';
import KeyboardBar from '@/components/KeyboardBar.vue';
import { ITEM_ICON_LABELS, RENDERABLE_ICON_KEYS } from '@/constants/itemIconRegistry';
import { clearEditSession, registerEditSession } from '@/services/editSession';
import { keyboardInset } from '@/services/keyboardInset';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { getDaysUntilExpiry, type StorageItem } from '@/types/spatial';

/**
 * P0-3 PKG-04 物品生命周期面板：编辑（名称/图标/数量/过期天数/归类）+ 跨格移动 + 删除（二步确认）。
 *
 * <p>入口只在「全屋物品清单」标签页的每行「编辑」按钮上（`store.openItemLifecycle(itemId)`）。
 * 这样默认首屏（3D 视口 + 空间页 + 抽屉物品行）的可见控件一个没变，
 * 冻结的 golden 基线（01~09）不受影响——新增控件不得导致 golden 变化是本次任务的硬约束。
 *
 * <p>保存/移动/删除全部走 store 的真实接口路径（在线态），提交后由 store 刷新快照，
 * 因此 `GET /items` 回读与列表行显示必然一致；离线态由 store 统一拒绝写操作。
 */
const store = useSpaceStore();

const form = reactive({
  name: '',
  category: '',
  iconKey: 'package',
  quantity: 1,
  expireDays: '',
  seasonal: false
});
const moveTarget = ref<string>('');
const deleteArmed = ref(false);
const busy = ref(false);
const writeDisabled = computed(() => busy.value || store.isNetworkReadOnly);

const target = computed<StorageItem | null>(
  () => store.activeItems.find((it) => it.id === store.itemLifecycleTargetId) ?? null
);

const compartmentOptions = computed(() =>
  store.activeHousehold.rooms.flatMap((room) =>
    room.furnitures.flatMap((fur) =>
      fur.compartments.map((comp) => ({
        id: comp.id,
        label: `${room.name} · ${fur.shortName} · ${comp.name}`
      }))
    )
  )
);

const currentLocationLabel = computed(() => {
  if (!target.value) return '';
  const path = store.locatePathForCompartment(target.value.compartmentId);
  return path ? `${path.room.name} · ${path.furniture.shortName} · ${path.compartment.name}` : '';
});

const iconOptions = computed(() =>
  RENDERABLE_ICON_KEYS.map((key) => ({ key, label: ITEM_ICON_LABELS[key] ?? key }))
);

function resetForm(): void {
  const it = target.value;
  if (!it) return;
  form.name = it.name;
  form.category = it.category;
  form.iconKey = it.icon;
  form.quantity = it.quantity;
  const days = getDaysUntilExpiry(it.expireAt);
  form.expireDays = days === null ? '' : String(Math.max(0, days));
  form.seasonal = it.seasonal;
  moveTarget.value = '';
  deleteArmed.value = false;
}

watch(
  () => [store.itemLifecycleOpen, store.itemLifecycleTargetId] as const,
  ([open]) => {
    if (open) resetForm();
    else deleteArmed.value = false;
  },
  { immediate: true }
);

watch(target, (next) => {
  if (store.itemLifecycleOpen && !busy.value && !next) {
    store.closeItemLifecycle();
    store.showToast('该物品已被家人删除');
  }
});

async function save(): Promise<void> {
  if (busy.value || store.rejectWhileDisconnected()) return;
  const it = target.value;
  if (!it) return;
  const name = form.name.trim();
  if (!name) {
    store.showToast('物品名称不能为空');
    return;
  }
  const rawDays = String(form.expireDays).trim();
  const expireDays = rawDays === '' ? null : Number.parseInt(rawDays, 10);
  if (expireDays !== null && (!Number.isFinite(expireDays) || expireDays < 0)) {
    store.showToast('过期天数需为不小于 0 的整数');
    return;
  }
  const quantity = Number.isFinite(form.quantity) ? Math.trunc(form.quantity) : it.quantity;
  if (quantity < 1 || quantity > 999) {
    store.showToast('数量需为 1~999 的整数');
    return;
  }
  busy.value = true;
  try {
    const ok = await store.editItem(it.id, {
      name,
      category: form.category.trim() || it.category,
      iconKey: form.iconKey,
      quantity,
      expireDays,
      seasonal: form.seasonal
    });
    if (ok) store.closeItemLifecycle();
  } finally {
    busy.value = false;
  }
}

async function submitMove(): Promise<void> {
  if (busy.value || store.rejectWhileDisconnected()) return;
  const it = target.value;
  if (!it || !moveTarget.value) {
    store.showToast('请先选择目标储物格');
    return;
  }
  busy.value = true;
  try {
    const ok = await store.moveItem(it.id, moveTarget.value);
    if (ok) store.closeItemLifecycle();
  } finally {
    busy.value = false;
  }
}

async function removeItem(): Promise<void> {
  if (busy.value || store.rejectWhileDisconnected()) return;
  const it = target.value;
  if (!it) return;
  if (!deleteArmed.value) {
    deleteArmed.value = true;
    return;
  }
  busy.value = true;
  try {
    const ok = await store.deleteItem(it.id);
    if (ok) store.closeItemLifecycle();
  } finally {
    busy.value = false;
    deleteArmed.value = false;
  }
}

/* ==========================================================================
 * 键盘态（issue #41 §1.6 / §6.2 R4 · B 组 B5–B7）
 * ========================================================================== */

const SESSION_ID = 'item-lifecycle';
/** 键盘是否真的弹着（`html[data-kb="open"]`，由原生事件驱动，见 services/keyboardInset.ts） */
const kbOpen = computed(() => keyboardInset.open);
/** 视口高（px）：紧凑模式的「短屏」判据用（R4 的原始场景是 360×640） */
const viewportHeight = ref(typeof window === 'undefined' ? 800 : window.innerHeight);
function onViewportResize(): void {
  viewportHeight.value = window.innerHeight;
}
onMounted(() => window.addEventListener('resize', onViewportResize));
onUnmounted(() => window.removeEventListener('resize', onViewportResize));

/**
 * 紧凑编辑模式（R4）：
 *  - **字段不并排**：只要键盘弹着，归类/数量、过期天数/换季 一律单列，
 *    130% 下双列会互相压字（R4 截图问题 4）；
 *  - **短屏收起低频字段**：键盘 + 顶栏 + 状态条 + 保存条 占完之后只剩 ~236px，
 *    `360×640` 这类短屏把图标/换季/跨格移动/删除沉到「更多字段」折叠区，
 *    主界面只留 名称 + 数量 + 位置（R4 改层级）。高屏（>700）不收起，避免凭白多一次点击。
 */
const tightKeyboardLayout = computed(() => kbOpen.value && viewportHeight.value <= 700);
/** 紧凑模式下是否已展开「更多字段」 */
const compactMore = ref(false);
watch(tightKeyboardLayout, (tight) => {
  if (tight) compactMore.value = false;
});
const compactSectionsHidden = computed(() => tightKeyboardLayout.value && !compactMore.value);

/** 当前焦点字段（保存条中间写「具体字段名」，不是笼统的「保存」） */
const focusedField = ref('');
const FIELD_LABELS: Record<string, string> = {
  name: '保存物品名称',
  category: '保存物品归类',
  quantity: '保存物品数量',
  icon: '保存物品图标',
  expireDays: '保存物品日期'
};
const fieldLabel = computed(() => FIELD_LABELS[focusedField.value] ?? '保存物品');
function onFieldFocusIn(event: FocusEvent): void {
  const el = event.target as HTMLElement | null;
  focusedField.value = el?.dataset?.field ?? '';
}

/** 服务端的「原始值」，用于判脏（与 `form` 逐字段对比，不做深比较） */
const baseline = computed(() => {
  const it = target.value;
  if (!it) return null;
  const days = getDaysUntilExpiry(it.expireAt);
  return {
    name: it.name,
    category: it.category,
    iconKey: it.icon,
    quantity: it.quantity,
    expireDays: days === null ? '' : String(Math.max(0, days)),
    seasonal: it.seasonal
  };
});

/**
 * 有未保存内容（R4）：名称/归类/图标/数量/过期天数/换季 任一与原始值不同即算脏。
 * 「移动到该格」是独立动作（自己的提交按钮），不计入脏位。
 */
const isDirty = computed(() => {
  const base = baseline.value;
  if (!base) return false;
  return (
    base.name !== form.name ||
    base.category !== form.category ||
    base.iconKey !== form.iconKey ||
    base.quantity !== form.quantity ||
    base.expireDays !== String(form.expireDays).trim() ||
    base.seasonal !== form.seasonal
  );
});

/** 「放弃修改？」二次确认（R4 追加项 ⓶） */
const showUnsavedConfirm = ref(false);

/** 有脏位才弹确认；没脏位直接关（R4：「无未保存则直接关」） */
function requestClose(): void {
  if (busy.value) return;
  if (isDirty.value) {
    showUnsavedConfirm.value = true;
    return;
  }
  closeNow();
}

function closeNow(): void {
  showUnsavedConfirm.value = false;
  store.closeItemLifecycle();
}

/** 「放弃修改」：关掉且不写回（数据仍保留在 store 快照里，下次打开重新 resetForm） */
function discardAndClose(): void {
  closeNow();
}

/** 「继续编辑」：留在输入态，什么都不丢 */
function keepEditing(): void {
  showUnsavedConfirm.value = false;
}

/**
 * Android 返回键 / 手势 / 上滑关闭（R4）：WebView 里的硬件返回 = 浏览器后退，
 * 所以卡片打开时压一条哨兵历史记录，按返回时先吃掉这一次后退再决定「确认还是直接关」。
 * 这样「无未保存」时返回键能真的关卡片，而不是把用户弹出应用。
 */
const GUARD_STATE_KEY = 'stownestUnsavedGuard';
let guardPushed = false;
let suppressNextPop = false;

function pushGuard(): void {
  if (guardPushed || typeof history === 'undefined') return;
  guardPushed = true;
  history.pushState({ ...(history.state ?? {}), [GUARD_STATE_KEY]: true }, '');
}

function popGuard(): void {
  if (!guardPushed) return;
  guardPushed = false;
  suppressNextPop = true;
  history.back();
}

function onPopState(): void {
  if (suppressNextPop) {
    suppressNextPop = false;
    return;
  }
  if (!store.itemLifecycleOpen) return;
  // 用户真的按了返回：先把哨兵补回去（否则再按一次就离开页面），再走统一的关闭路径
  guardPushed = false;
  pushGuard();
  requestClose();
}

onMounted(() => window.addEventListener('popstate', onPopState));
onUnmounted(() => window.removeEventListener('popstate', onPopState));

/** 会话登记：全局保存条 / Escape / 返回键都只认这一个入口 */
watch(
  () => store.itemLifecycleOpen,
  (open) => {
    if (open) {
      focusedField.value = 'name';
      pushGuard();
      registerEditSession({
        id: SESSION_ID,
        label: () => fieldLabel.value,
        mode: () => '编辑模式',
        dirty: () => isDirty.value,
        busy: () => busy.value,
        disabled: () => store.isNetworkReadOnly,
        save: () => save(),
        requestClose: () => requestClose()
      });
      return;
    }
    clearEditSession(SESSION_ID);
    showUnsavedConfirm.value = false;
    popGuard();
  },
  { immediate: true }
);
</script>

<template>
  <div
    v-if="store.itemLifecycleOpen && target"
    data-testid="item-lifecycle-sheet"
    data-overlay-task="itemEdit"
    class="fixed inset-0 z-[var(--z-task)] bg-[#2B2825]/35 flex items-end sm:items-center justify-center p-3"
    :style="kbOpen ? { paddingBottom: 'calc(var(--kb-h) + var(--kb-bar-h))' } : undefined"
    @click.self="requestClose()"
  >
    <div
      class="w-full max-w-md rounded-3xl bg-white border border-[#EAE5DC] shadow-xl overflow-hidden"
      :class="kbOpen ? 'max-h-[calc(100dvh_-_var(--kb-h)_-_var(--kb-bar-h)_-_12px)] flex flex-col' : ''"
    >
      <div class="flex items-center justify-between px-4 py-3 border-b border-[#F2EFE8] shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <PackageSearch class="w-4 h-4 text-[#D46B43] shrink-0" />
          <div class="min-w-0">
            <div data-testid="item-lifecycle-title" class="text-body font-semibold text-[#2B2825] truncate">编辑「{{ target.name }}」</div>
            <div data-testid="item-lifecycle-location" class="text-micro text-[#756F67] truncate">
              当前位置：{{ currentLocationLabel }}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="item-lifecycle-close"
          data-close-task="itemEdit"
          class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#756F67] hover:bg-[#F3F1EC] transition shrink-0"
          title="关闭"
          aria-label="关闭"
          @click="requestClose()"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div
        class="px-4 py-3 overflow-y-auto custom-scroll flex flex-col gap-2.5"
        :class="kbOpen ? 'flex-1 min-h-0 kb-scroll' : 'max-h-[62vh]'"
        data-kb-scroll
        @focusin="onFieldFocusIn"
      >
        <div
          v-if="store.isNetworkReadOnly"
          role="status"
          data-testid="item-lifecycle-offline-hint"
          class="rounded-xl bg-[#EFECE6] border border-[#E6E1D8] px-3 py-2 text-caption text-[#5E5850]"
        >
          {{ store.backendMode === 'reconnecting' ? '重连中，暂不可提交修改；已填写的内容会保留' : '当前离线，暂不可提交修改；已填写的内容会保留' }}
        </div>
        <label class="flex flex-col gap-1">
          <span class="text-caption font-medium text-[#5E5850]">名称</span>
          <input
            v-model="form.name"
            data-testid="item-edit-name"
            data-field="name"
            type="text"
            class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
          />
        </label>

        <div class="grid gap-2" :class="kbOpen ? 'grid-cols-1' : 'grid-cols-2'">
          <label v-if="!compactSectionsHidden" class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">归类</span>
            <input
              v-model="form.category"
              data-testid="item-edit-category"
              data-field="category"
              type="text"
              class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">数量</span>
            <input
              v-model.number="form.quantity"
              data-testid="item-edit-quantity"
              data-field="quantity"
              type="number"
              min="1"
              max="999"
              class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
          </label>
        </div>

        <label v-if="!compactSectionsHidden" class="flex flex-col gap-1">
          <span class="text-caption font-medium text-[#5E5850]">图标</span>
          <select
            v-model="form.iconKey"
            data-testid="item-edit-icon"
            data-field="icon"
            class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] bg-white focus:outline-none focus:border-[#D46B43]"
          >
            <option v-for="opt in iconOptions" :key="opt.key" :value="opt.key">
              {{ opt.label }}
            </option>
          </select>
        </label>

        <div v-if="!compactSectionsHidden" class="grid gap-2 items-end" :class="kbOpen ? 'grid-cols-1' : 'grid-cols-2'">
          <label class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">过期天数（留空=无期限）</span>
            <input
              v-model="form.expireDays"
              data-testid="item-edit-expire-days"
              data-field="expireDays"
              type="number"
              min="0"
              class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
          </label>
          <label
            v-if="!compactSectionsHidden"
            class="flex items-center gap-2 min-h-[44px] text-caption text-[#2B2825]"
          >
            <input v-model="form.seasonal" type="checkbox" data-testid="item-edit-seasonal" class="w-4 h-4" />
            换季物品
          </label>
        </div>

        <!-- 短屏键盘态：低频字段沉到「更多字段」（R4 改层级，不压字号、不并排） -->
        <button
          v-if="tightKeyboardLayout"
          type="button"
          data-testid="item-edit-more-fields"
          class="w-full min-h-[44px] rounded-xl border border-dashed border-[#DCD6CB] text-[#6E685F] text-caption font-medium flex items-center justify-center gap-1.5"
          @click="compactMore = !compactMore"
        >
          <ChevronUp v-if="compactMore" class="w-3.5 h-3.5" />
          <ChevronDown v-else class="w-3.5 h-3.5" />
          <span>{{ compactMore ? '收起更多字段' : '展开更多字段（归类·图标·换季·移动·删除）' }}</span>
        </button>

        <button
          v-if="!tightKeyboardLayout"
          type="button"
          data-testid="item-edit-save"
          :disabled="writeDisabled"
          :aria-disabled="writeDisabled ? 'true' : undefined"
          class="w-full min-h-[44px] rounded-2xl bg-[#2B2825] text-white text-body font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
          @click="save()"
        >
          <Check class="w-4 h-4" />
          <span>保存修改</span>
        </button>

        <div v-if="!compactSectionsHidden" class="mt-1 pt-2.5 border-t border-[#F2EFE8] flex flex-col gap-2">
          <div class="text-caption font-medium text-[#5E5850]">跨格移动（可跨家具、跨房间）</div>
          <select
            v-model="moveTarget"
            data-testid="item-move-target"
            class="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] bg-white focus:outline-none focus:border-[#D46B43]"
          >
            <option value="">选择目标储物格…</option>
            <option v-for="opt in compartmentOptions" :key="opt.id" :value="opt.id">
              {{ opt.label }}
            </option>
          </select>
          <button
            type="button"
            data-testid="item-move-submit"
            :disabled="writeDisabled"
            :aria-disabled="writeDisabled ? 'true' : undefined"
            class="w-full min-h-[44px] rounded-2xl bg-[#FBF0EB] border border-[#D46B43]/50 text-[#AE4722] text-caption font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
            @click="submitMove()"
          >
            <MoveRight class="w-4 h-4" />
            <span>移动到该格</span>
          </button>
        </div>

        <div v-if="!compactSectionsHidden" class="mt-1 pt-2.5 border-t border-[#F2EFE8] flex flex-col gap-1.5">
          <button
            type="button"
            data-testid="item-delete-btn"
            :disabled="writeDisabled"
            :aria-disabled="writeDisabled ? 'true' : undefined"
            class="w-full min-h-[44px] rounded-2xl border text-caption font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50 disabled:cursor-not-allowed"
            :class="
              deleteArmed
                ? 'bg-[#C84B31] border-[#C84B31] text-white'
                : 'bg-white border-[#E6E1D8] text-[#B03720]'
            "
            @click="removeItem()"
          >
            <Trash2 class="w-4 h-4" />
            <span>{{ deleteArmed ? '再点一次确认删除（不可恢复）' : '删除该物品' }}</span>
          </button>
          <div v-if="deleteArmed" data-testid="item-delete-confirm" class="text-micro text-[#B03720] text-center">
            删除后清单与搜索都不再命中，需要重新入库
          </div>
        </div>
      </div>
    </div>

    <!--
      键盘上方 sticky 保存条（R4）：底部 5-Tab 在键盘态被隐藏，“切换”没了但“离开”不能没——
      左「取消」（44 热区，关卡片并收键盘）、中间「具体字段名 · 模式」、右「保存」。
      键盘收起时不渲染，键盘高度由 --kb-h 控制（services/keyboardInset.ts）。
    -->
    <KeyboardBar />

    <!-- 未保存内容的二次确认（R4：返回 / 手势 / 取消 一律走这里） -->
    <div
      v-if="showUnsavedConfirm"
      data-unsaved-confirm
      role="dialog"
      aria-modal="true"
      aria-label="放弃修改？"
      class="fixed inset-0 z-[var(--z-task)] bg-[#2B2825]/45 flex items-center justify-center p-6"
      @click.self="keepEditing()"
    >
      <div class="w-full max-w-xs rounded-3xl bg-white border border-[#EAE5DC] shadow-xl p-4">
        <div class="text-body font-semibold text-[#2B2825]">放弃修改？</div>
        <div class="mt-1 text-caption text-[#756F67] leading-relaxed">
          「{{ target?.name }}」的改动还没保存，放弃后不会写回。
        </div>
        <div class="mt-3 flex items-center gap-2">
          <button
            type="button"
            data-unsaved-keep
            class="flex-1 min-h-[44px] rounded-2xl bg-[#F3F1EC] text-[#5E5850] text-caption font-semibold"
            @click="keepEditing()"
          >
            继续编辑
          </button>
          <button
            type="button"
            data-unsaved-discard
            class="flex-1 min-h-[44px] rounded-2xl bg-[#C84B31] text-white text-caption font-semibold"
            @click="discardAndClose()"
          >
            放弃修改
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
