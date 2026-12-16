<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Check, Layers, Plus, Trash2, X } from 'lucide-vue-next';
import type { BatchItemResultDto } from '@/services/apiClient';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * P0-3 PKG-04 批量入库面板（功能面 4）。
 *
 * <p>一次提交多件（同一次「扫描/表单多行」），**部分失败逐条可见**：
 * 服务端 `POST /items/batch` 返回每行 `success / errorCode / errorMessage`，
 * 这里按行渲染「成功 · 已入库」或「失败 · 原因」，整批的 `batchId` 也显示在结果头
 * （该批次号同时落库在 `items.batch_id`，可从 `GET /items` 回读，见清单行的「批次」标记）。
 *
 * <p>入口在「全屋物品清单」页顶部按钮，默认首屏可见控件不变（golden 基线零变动）。
 */
const store = useSpaceStore();

interface RowDraft {
  key: number;
  name: string;
  category: string;
  expireDays: string;
  quantity: string;
  compartmentId: string;
}

let rowSeq = 0;
const rows = ref<RowDraft[]>([]);
const result = ref<BatchItemResultDto | null>(null);
const busy = ref(false);
const writeDisabled = computed(() => busy.value || store.isNetworkReadOnly);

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

function defaultCompartmentId(): string {
  return (
    store.selectedCompartmentId ??
    store.activeRoom.furnitures[0]?.compartments[0]?.id ??
    compartmentOptions.value[0]?.id ??
    ''
  );
}

function newRow(prefillName = ''): RowDraft {
  rowSeq += 1;
  return {
    key: rowSeq,
    name: prefillName,
    category: '日用',
    expireDays: '',
    quantity: '1',
    compartmentId: defaultCompartmentId()
  };
}

function resetDraft(): void {
  rows.value = [newRow(), newRow()];
  result.value = null;
}

watch(
  () => store.batchIngestOpen,
  (open) => {
    if (open) resetDraft();
  },
  { immediate: true }
);

function addRow(): void {
  rows.value = [...rows.value, newRow()];
}

function removeRow(key: number): void {
  if (rows.value.length <= 1) {
    store.showToast('至少保留一行');
    return;
  }
  rows.value = rows.value.filter((row) => row.key !== key);
}

async function submit(): Promise<void> {
  if (busy.value || store.rejectWhileDisconnected()) return;
  const payload = rows.value.map((row) => {
    // `type=number` 的 v-model 会直接给出 number（Vue 对 number 输入自动 .number），两种形态都要接受。
    const rawDays = String(row.expireDays ?? '').trim();
    const days = rawDays === '' ? null : Number.parseInt(rawDays, 10);
    const rawQty = String(row.quantity ?? '').trim();
    const qty = rawQty === '' ? null : Number.parseInt(rawQty, 10);
    return {
      compartmentId: Number.parseInt(row.compartmentId, 10),
      name: row.name,
      category: row.category.trim(),
      expireDays: days !== null && Number.isFinite(days) ? days : null,
      quantity: qty !== null && Number.isFinite(qty) ? qty : null
    };
  });
  busy.value = true;
  try {
    result.value = await store.batchAddItems(payload);
  } finally {
    busy.value = false;
  }
}

function rowOutcome(index: number): { success: boolean; message: string } | null {
  const hit = result.value?.rows.find((row) => row.index === index);
  if (!hit) return null;
  return hit.success
    ? { success: true, message: '已入库' }
    : { success: false, message: hit.errorMessage ?? '入库失败' };
}
</script>

<template>
  <div
    v-if="store.batchIngestOpen"
    data-testid="batch-ingest-sheet"
    data-overlay-task="bulkImport"
    class="fixed inset-0 z-[var(--z-task)] bg-[#2B2825]/35 flex items-end sm:items-center justify-center p-3"
    @click.self="store.closeBatchIngest()"
  >
    <div class="w-full max-w-md rounded-3xl bg-white border border-[#EAE5DC] shadow-xl overflow-hidden">
      <div class="flex items-center justify-between px-4 py-3 border-b border-[#F2EFE8]">
        <div class="flex items-center gap-2">
          <Layers class="w-4 h-4 text-[#D46B43]" />
          <div>
            <div class="text-body font-semibold text-[#2B2825]">批量入库</div>
            <div class="text-micro text-[#756F67]">一次提交多件 · 失败逐条显示原因</div>
          </div>
        </div>
        <button
          type="button"
          data-testid="batch-ingest-close"
          data-close-task="bulkImport"
          class="p-1.5 rounded-full text-[#756F67] hover:bg-[#F3F1EC] transition"
          title="关闭"
          @click="store.closeBatchIngest()"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="px-4 py-3 max-h-[62vh] overflow-y-auto custom-scroll flex flex-col gap-2.5">
        <div
          v-if="store.isNetworkReadOnly"
          role="status"
          data-testid="batch-ingest-offline-hint"
          class="rounded-xl bg-[#EFECE6] border border-[#E6E1D8] px-3 py-2 text-caption text-[#5E5850]"
        >
          {{ store.backendMode === 'reconnecting' ? '重连中，暂不可提交批量入库；已填写的清单会保留' : '当前离线，暂不可提交批量入库；已填写的清单会保留' }}
        </div>
        <div
          v-for="(row, index) in rows"
          :key="row.key"
          :data-testid="`batch-row-${index}`"
          class="rounded-2xl border border-[#F2EFE8] bg-[#FBFAF7] p-2.5 flex flex-col gap-1.5"
        >
          <div class="flex items-center justify-between">
            <span class="text-caption font-semibold text-[#5E5850]">第 {{ index + 1 }} 行</span>
            <button
              type="button"
              :data-testid="`batch-row-remove-${index}`"
              class="p-1 rounded-lg text-[#B03720] hover:bg-[#FDECE8] transition"
              title="删除这一行"
              @click="removeRow(row.key)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            v-model="row.name"
            :data-testid="`batch-row-name-${index}`"
            type="text"
            placeholder="物品名称（必填）"
            class="w-full px-3 py-2 rounded-xl border border-[#E6E1D8] bg-white text-body text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
          />
          <div class="grid grid-cols-3 gap-1.5">
            <input
              v-model="row.category"
              :data-testid="`batch-row-category-${index}`"
              type="text"
              placeholder="归类"
              class="w-full px-2 py-1.5 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
            />
            <input
              v-model="row.quantity"
              :data-testid="`batch-row-quantity-${index}`"
              type="number"
              min="1"
              max="999"
              placeholder="数量"
              class="w-full px-2 py-1.5 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
            <input
              v-model="row.expireDays"
              :data-testid="`batch-row-expire-days-${index}`"
              type="number"
              min="0"
              placeholder="过期天数"
              class="w-full px-2 py-1.5 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] tabular-nums-strict focus:outline-none focus:border-[#D46B43]"
            />
          </div>
          <select
            v-model="row.compartmentId"
            :data-testid="`batch-row-compartment-${index}`"
            class="w-full px-2 py-1.5 rounded-xl border border-[#E6E1D8] bg-white text-caption text-[#2B2825] focus:outline-none focus:border-[#D46B43]"
          >
            <option v-for="opt in compartmentOptions" :key="opt.id" :value="opt.id">
              {{ opt.label }}
            </option>
          </select>

          <div
            v-if="rowOutcome(index)"
            :data-testid="`batch-row-result-${index}`"
            class="text-caption font-medium flex items-center gap-1"
            :class="rowOutcome(index)!.success ? 'text-[#3F6B42]' : 'text-[#B03720]'"
          >
            <Check v-if="rowOutcome(index)!.success" class="w-3.5 h-3.5" />
            <X v-else class="w-3.5 h-3.5" />
            <span>{{ rowOutcome(index)!.success ? '成功' : '失败' }} · {{ rowOutcome(index)!.message }}</span>
          </div>
        </div>

        <button
          type="button"
          data-testid="batch-row-add"
          class="w-full min-h-[44px] rounded-2xl border border-dashed border-[#D46B43]/60 text-[#AE4722] text-caption font-medium flex items-center justify-center gap-1.5"
          @click="addRow()"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>再加一行</span>
        </button>

        <button
          type="button"
          data-testid="batch-submit"
          :disabled="writeDisabled"
          :aria-disabled="writeDisabled ? 'true' : undefined"
          class="w-full min-h-[44px] rounded-2xl bg-[#2B2825] text-white text-body font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
          @click="submit()"
        >
          {{ busy ? '提交中…' : '提交批量入库' }}
        </button>

        <div
          v-if="result"
          data-testid="batch-result-summary"
          class="rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] p-3 flex flex-col gap-1"
        >
          <div class="text-caption font-semibold text-[#2B2825]">
            成功 {{ result.succeeded }} 件 / 失败 {{ result.failed }} 件（共 {{ result.total }} 件）
          </div>
          <div data-testid="batch-id-badge" class="text-caption text-[#756F67]">
            批量批次：{{ result.batchId }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
