<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Check, MoveRight, PackageSearch, Trash2, X } from 'lucide-vue-next';
import { ITEM_ICON_LABELS, RENDERABLE_ICON_KEYS } from '@/constants/itemIconRegistry';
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

async function save(): Promise<void> {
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
</script>

<template>
  <div
    v-if="store.itemLifecycleOpen && target"
    data-testid="item-lifecycle-sheet"
    data-overlay-task="itemEdit"
    class="fixed inset-0 z-[var(--z-task)] bg-[#2B2825]/35 flex items-end sm:items-center justify-center p-3"
    @click.self="store.closeItemLifecycle()"
  >
    <div class="w-full max-w-md rounded-3xl bg-white border border-[#EAE5DC] shadow-xl overflow-hidden">
      <div class="flex items-center justify-between px-4 py-3 border-b border-[#F2EFE8]">
        <div class="flex items-center gap-2 min-w-0">
          <PackageSearch class="w-4 h-4 text-[#D46B43] shrink-0" />
          <div class="min-w-0">
            <div class="text-body font-semibold text-[#2B2825] truncate">编辑「{{ target.name }}」</div>
            <div data-testid="item-lifecycle-location" class="text-micro text-[#756F67] truncate">
              当前位置：{{ currentLocationLabel }}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="item-lifecycle-close"
          data-close-task="itemEdit"
          class="p-1.5 rounded-full text-[#756F67] hover:bg-[#F3F1EC] transition shrink-0"
          title="关闭"
          @click="store.closeItemLifecycle()"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="px-4 py-3 max-h-[62vh] overflow-y-auto custom-scroll flex flex-col gap-2.5">
        <label class="flex flex-col gap-1">
          <span class="text-caption font-medium text-[#5E5850]">名称</span>
          <input
            v-model="form.name"
            data-testid="item-edit-name"
            type="text"
            class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
          />
        </label>

        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">归类</span>
            <input
              v-model="form.category"
              data-testid="item-edit-category"
              type="text"
              class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">数量</span>
            <input
              v-model.number="form.quantity"
              data-testid="item-edit-quantity"
              type="number"
              min="1"
              max="999"
              class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
          </label>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-caption font-medium text-[#5E5850]">图标</span>
          <select
            v-model="form.iconKey"
            data-testid="item-edit-icon"
            class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] bg-white focus:outline-none focus:border-[#D46B43]"
          >
            <option v-for="opt in iconOptions" :key="opt.key" :value="opt.key">
              {{ opt.label }}
            </option>
          </select>
        </label>

        <div class="grid grid-cols-2 gap-2 items-end">
          <label class="flex flex-col gap-1">
            <span class="text-caption font-medium text-[#5E5850]">过期天数（留空=无期限）</span>
            <input
              v-model="form.expireDays"
              data-testid="item-edit-expire-days"
              type="number"
              min="0"
              class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
          </label>
          <label class="flex items-center gap-2 min-h-[44px] text-caption text-[#2B2825]">
            <input v-model="form.seasonal" type="checkbox" data-testid="item-edit-seasonal" class="w-4 h-4" />
            换季物品
          </label>
        </div>

        <button
          type="button"
          data-testid="item-edit-save"
          :disabled="busy"
          class="w-full min-h-[44px] rounded-2xl bg-[#2B2825] text-white text-body font-semibold disabled:opacity-60 flex items-center justify-center gap-1.5"
          @click="save()"
        >
          <Check class="w-4 h-4" />
          <span>保存修改</span>
        </button>

        <div class="mt-1 pt-2.5 border-t border-[#F2EFE8] flex flex-col gap-2">
          <div class="text-caption font-medium text-[#5E5850]">跨格移动（可跨家具、跨房间）</div>
          <select
            v-model="moveTarget"
            data-testid="item-move-target"
            class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] text-body text-[#2B2825] bg-white focus:outline-none focus:border-[#D46B43]"
          >
            <option value="">选择目标储物格…</option>
            <option v-for="opt in compartmentOptions" :key="opt.id" :value="opt.id">
              {{ opt.label }}
            </option>
          </select>
          <button
            type="button"
            data-testid="item-move-submit"
            :disabled="busy"
            class="w-full min-h-[44px] rounded-2xl bg-[#FBF0EB] border border-[#D46B43]/50 text-[#AE4722] text-caption font-semibold disabled:opacity-60 flex items-center justify-center gap-1.5"
            @click="submitMove()"
          >
            <MoveRight class="w-4 h-4" />
            <span>移动到该格</span>
          </button>
        </div>

        <div class="mt-1 pt-2.5 border-t border-[#F2EFE8] flex flex-col gap-1.5">
          <button
            type="button"
            data-testid="item-delete-btn"
            :disabled="busy"
            class="w-full min-h-[44px] rounded-2xl border text-caption font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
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
  </div>
</template>
