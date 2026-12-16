<script setup lang="ts">
import { computed, onUnmounted, ref, watch, type CSSProperties } from 'vue';
import { AlertTriangle, Camera, Clock, Sparkles, X } from 'lucide-vue-next';
import illuPhotoFallback from '@/assets/illustrations/illu-photo-fallback.svg';
import {
  ITEM_ICON_LABELS,
  ITEM_ICON_REGISTRY,
  RENDERABLE_ICON_KEYS,
  isAcceptedItemIconKey,
  type ItemIconKey
} from '@/constants/itemIconRegistry';
import type { ScannedItemCandidateDto } from '@/services/apiClient';
import { nativeBridge } from '@/services/nativeBridge';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();

/** 数量业务上限（与后端 `CreateItemRequest.quantity @Max` / `items.quantity` 口径一致）。 */
const MAX_ITEM_QUANTITY = 999;

const itemName = ref('');
const itemCategory = ref('日用');
const compartmentId = ref('');
const expireDays = ref<string | number | null>('');
const seasonal = ref(false);
/** 扫描候选数量：缺省（空串）时不传后端，由后端落 1。 */
const quantity = ref<string | number>('');
/** 扫描候选图标：null = 跟随后端既有派生（`expireAt ? sparkles : package`），不传后端。 */
const iconKey = ref<ItemIconKey | null>(null);
/** 真 photo-scan 候选（含 bbox），空数组 = 未识别，回退下面的静态预设。 */
const scanCandidates = ref<ScannedItemCandidateDto[]>([]);
const activeCandidateIndex = ref<number | null>(null);
/** 预览图原始像素尺寸：bbox 是归一化坐标，缩略图按原图比例约束后才能如实映射。 */
const photoNaturalSize = ref<{ width: number; height: number } | null>(null);
const previewPhotoUrl = ref<string | null>(null);
const photoLoadFailed = ref(false);
const cooldownSec = ref(0);
const submitting = ref(false);
let cooldownTimer: number | null = null;
const offlineBlocked = computed(() => store.isNetworkReadOnly);

const presets = [
  {
    name: '日式退烧贴 (6片)',
    category: '药品',
    expireDays: '28',
    seasonal: false,
    title: '🩹 日式退烧贴',
    subtitle: 'AI 识别有效期 · 28天',
    subtitleClass: 'text-[#8E5D09]'
  },
  {
    name: '羊绒围巾 (燕麦色)',
    category: '衣物',
    expireDays: '',
    seasonal: true,
    title: '🧣 羊绒围巾',
    subtitle: 'AI 标记 · 换季衣物',
    subtitleClass: 'text-[#AE4722]'
  }
] as const;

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

const currentTargetLabel = computed(() => {
  const opt = compartmentOptions.value.find((o) => o.id === compartmentId.value);
  return opt ? `目标位置：${opt.label}` : '请选择收纳抽屉';
});

const aiCaptureDisabled = computed(
  () =>
    offlineBlocked.value ||
    cooldownSec.value > 0 ||
    store.lastAiScanError?.kind === 'quota_daily'
);

function stopCooldownTimer(): void {
  if (cooldownTimer !== null) {
    window.clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
}

function startCooldown(seconds: number): void {
  stopCooldownTimer();
  cooldownSec.value = Math.max(1, seconds);
  cooldownTimer = window.setInterval(() => {
    cooldownSec.value -= 1;
    if (cooldownSec.value <= 0) {
      cooldownSec.value = 0;
      stopCooldownTimer();
    }
  }, 1000);
}

watch(
  () => store.addModalOpen,
  (open) => {
    if (open) {
      store.clearAiScanError();
      compartmentId.value =
        store.selectedCompartmentId ??
        store.activeRoom.furnitures[0]?.compartments[0]?.id ??
        compartmentOptions.value[0]?.id ??
        '';
      resetCandidateState();
    } else {
      stopCooldownTimer();
      cooldownSec.value = 0;
      resetCandidateState();
    }
  }
);

onUnmounted(() => {
  stopCooldownTimer();
});

/** 清空扫描候选与相关选择态（不开弹窗/关闭弹窗/提交成功后均调用，避免上一轮候选残留）。 */
function resetCandidateState(): void {
  scanCandidates.value = [];
  activeCandidateIndex.value = null;
  iconKey.value = null;
  quantity.value = '';
  photoNaturalSize.value = null;
}

/** 候选缩略图盒子：按原图像素比例约束，归一化 bbox 才能如实对应到可见图像上。 */
const candidateThumbAspect = computed(() =>
  photoNaturalSize.value
    ? `${photoNaturalSize.value.width} / ${photoNaturalSize.value.height}`
    : '4 / 3'
);

function onPreviewLoad(event: Event): void {
  const img = event.target as HTMLImageElement | null;
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    photoNaturalSize.value = { width: img.naturalWidth, height: img.naturalHeight };
  }
}

interface BboxBoxStyle extends CSSProperties {
  left: string;
  top: string;
  width: string;
  height: string;
}

/**
 * 候选 bbox → DOM 绝对定位样式（DOM 层叠加，无 WebGL）。
 *
 * 入参为 SPI 契约的归一化四元组 `[x1, y1, x2, y2]`（0~1）。任何非法形态（缺字段/长度不足/超界/零面积）
 * 一律返回 `null`，模板据此 **不渲染** 任何框——不允许留一个空白框表示「识别失败」。
 */
function bboxStyle(bbox?: readonly number[] | null): BboxBoxStyle | null {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const [x1, y1, x2, y2] = bbox;
  if (![x1, y1, x2, y2].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
    return null;
  }
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (width <= 0 || height <= 0) return null;
  return {
    left: percent(left),
    top: percent(top),
    width: percent(width),
    height: percent(height)
  };
}

/** 归一化坐标 → 百分比字符串（保留一位小数，避免 0.44-0.18 的浮点尾巴污染样式字符串）。 */
function percent(value: number): string {
  return `${Math.round(value * 1000) / 10}%`;
}

function applyPreset(preset: {
  name: string;
  category: string;
  expireDays: string;
  seasonal: boolean;
  iconKey?: string | null;
  quantity?: number | null;
}): void {
  itemName.value = preset.name;
  itemCategory.value = preset.category;
  expireDays.value = preset.expireDays;
  seasonal.value = preset.seasonal;
  iconKey.value = toAcceptedIconKey(preset.iconKey);
  quantity.value = preset.quantity && preset.quantity > 0 ? String(preset.quantity) : '';
  store.showToast('已填入 AI 识别结果，确认即可入库');
}

/** 候选图标键 → 可入库的图标键；未收录键返回 null（保持后端既有派生，不污染 icon）。 */
function toAcceptedIconKey(raw?: string | null): ItemIconKey | null {
  return isAcceptedItemIconKey(raw) ? (raw!.trim() as ItemIconKey) : null;
}

/** 点选第 idx 条扫描候选（名称/分类/过期/换季/图标/数量 一并回填，用户后续可手动改）。 */
function applyCandidate(index: number): void {
  const candidate = scanCandidates.value[index];
  if (!candidate) return;
  activeCandidateIndex.value = index;
  applyPreset({
    name: candidate.name,
    category: candidate.category,
    expireDays: candidate.suggestedExpireDays ? String(candidate.suggestedExpireDays) : '',
    seasonal: candidate.seasonal,
    iconKey: candidate.icon,
    quantity: candidate.quantity
  });
}

async function takeRealPhoto(): Promise<void> {
  if (aiCaptureDisabled.value || store.rejectWhileDisconnected()) return;
  const dataUrl = await nativeBridge.captureCompartmentPhoto();
  if (dataUrl) {
    previewPhotoUrl.value = dataUrl;
    photoLoadFailed.value = false;
    photoNaturalSize.value = null;
  }
  const aiRes = await store.scanPhotoWithAi(compartmentId.value, itemName.value || '药箱抽屉');
  if (store.isNetworkReadOnly) return;
  const candidates = aiRes?.candidates ?? [];
  const first = candidates[0];
  if (first) {
    // 真候选入列表（含 bbox）→ 缩略图上渲染框选高亮，同时回填表单
    scanCandidates.value = candidates;
    activeCandidateIndex.value = 0;
    applyCandidate(0);
    store.showToast(`AI (${aiRes!.provider}) 识别到「${first.name}」`);
    return;
  }

  if (store.lastAiScanError) {
    if (store.lastAiScanError.kind === 'rate_limit_minute') {
      startCooldown(store.lastAiScanError.retryAfterSec ?? 15);
    }
    return;
  }

  store.showToast(dataUrl ? '已捕获抽屉照片，填入识别示例' : '已使用预设 AI 识物示例');
  applyPreset({
    name: '日式退烧贴 (6片)',
    category: '药品',
    expireDays: '28',
    seasonal: false
  });
}

function parseExpireDays(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const normalized = String(raw).trim();
  if (!normalized) return null;
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) return null;
  const days = Math.trunc(numeric);
  return days >= 1 ? days : null;
}

/**
 * 数量解析：空值→ undefined（不传后端，落缺省 1）；非数字/小于 1 → undefined；超上限 → 夹到 999。
 * 不传时不带字段，旧路径请求体与历史版本逐字节一致。
 */
function parseQuantity(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const normalized = String(raw).trim();
  if (!normalized) return undefined;
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) return undefined;
  const qty = Math.trunc(numeric);
  if (qty < 1) return undefined;
  return Math.min(qty, MAX_ITEM_QUANTITY);
}

async function submitForm(): Promise<void> {
  if (submitting.value || store.rejectWhileDisconnected()) return;
  const name = itemName.value.trim();
  if (!name || !compartmentId.value) return;
  const parsedDays = parseExpireDays(expireDays.value);
  submitting.value = true;
  try {
    const ok = await store.addItem({
      compartmentId: compartmentId.value,
      name,
      category: itemCategory.value,
      expireDays: parsedDays,
      seasonal: seasonal.value,
      // 用户在表单里改过的值以输入为准；未选图标/数量就不传，由后端沿用既有派生（零回归）
      iconKey: iconKey.value ?? undefined,
      quantity: parseQuantity(quantity.value)
    });
    if (!ok) return;

    itemName.value = '';
    itemCategory.value = '日用';
    expireDays.value = '';
    seasonal.value = false;
    resetCandidateState();
    previewPhotoUrl.value = null;
    photoLoadFailed.value = false;
    store.clearAiScanError();
    store.addModalOpen = false;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div
    v-if="store.addModalOpen"
    data-testid="photo-scan-modal"
    data-overlay-task="scan"
    class="fixed inset-0 z-[var(--z-task)] bg-[#2B2825]/35 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    @click.self="store.addModalOpen = false"
  >
    <div class="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E6E1D8] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
      <div class="px-5 py-4 border-b border-[#F0ECE4] flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span class="w-7 h-7 rounded-xl bg-[#FBF0EB] text-[#AE4722] flex items-center justify-center">
            <Sparkles class="w-4 h-4" />
          </span>
          <div>
            <h3 class="text-body font-semibold text-[#2B2825]">AI 拍照识物入库</h3>
            <p class="text-caption text-[#756F67]">{{ currentTargetLabel }}</p>
          </div>
        </div>
        <button
          type="button"
          data-close-task="scan"
          class="p-1.5 rounded-full hover:bg-[#F3F1EC] text-[#756F67]"
          title="关闭拍照入库"
          @click="store.addModalOpen = false"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto custom-scroll flex flex-col gap-4">
        <div
          v-if="offlineBlocked"
          role="status"
          data-testid="photo-scan-offline-hint"
          class="rounded-xl bg-[#EFECE6] border border-[#E6E1D8] px-3 py-2 text-caption text-[#5E5850]"
        >
          {{ store.backendMode === 'reconnecting' ? '重连中，暂不可拍照识物或入库；已填写的内容会保留' : '当前离线，暂不可拍照识物或入库；已填写的内容会保留' }}
        </div>
        <button
          type="button"
          data-testid="ai-capture-btn"
          :disabled="aiCaptureDisabled"
          :aria-disabled="aiCaptureDisabled ? 'true' : undefined"
          class="w-full py-2.5 px-4 rounded-xl border border-dashed text-caption font-medium flex items-center justify-center gap-2 transition"
          :class="
            aiCaptureDisabled
              ? 'border-[#E6E1D8] bg-[#F3F1EC] text-[#827B72] opacity-75 cursor-not-allowed'
              : 'border-[#D46B43]/60 bg-[#FBF0EB]/50 hover:bg-[#FBF0EB] text-[#AE4722]'
          "
          @click="takeRealPhoto"
        >
          <Camera class="w-4 h-4" />
          <span>{{
            offlineBlocked
              ? store.backendMode === 'reconnecting'
                ? '重连中，暂不可拍照识物'
                : '当前离线，暂不可拍照识物'
              : cooldownSec > 0
                ? `识物冷却中 (${cooldownSec}s)，可直接手动填入`
                : store.lastAiScanError?.kind === 'quota_daily'
                  ? '今日智能识物次数已达上限，请手动填入'
                  : nativeBridge.isNative()
                    ? '打开相机拍摄抽屉照'
                    : '模拟拍照触发 AI 识物'
          }}</span>
        </button>

        <!-- 区分式 429 限流 / 503 降级温和提示条（保留照片与表单不丢失） -->
        <div
          v-if="store.lastAiScanError"
          class="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-caption"
          :class="
            store.lastAiScanError.kind === 'quota_daily'
              ? 'bg-[#FDECE8] border border-[#C84B31]/30 text-[#B03720]'
              : 'bg-[#FDF5E6] border border-[#D99B26]/40 text-[#8E5D09]'
          "
        >
          <AlertTriangle
            v-if="store.lastAiScanError.kind === 'quota_daily'"
            class="w-4 h-4 shrink-0 mt-0.5"
          />
          <Clock v-else class="w-4 h-4 shrink-0 mt-0.5" />
          <span>{{ store.lastAiScanError.message }}</span>
        </div>

        <div
          v-if="previewPhotoUrl && photoLoadFailed"
          class="w-full py-3 px-4 rounded-xl border border-[#E6E1D8] bg-[#FAF8F4] flex items-center gap-3"
        >
          <img
            :src="illuPhotoFallback"
            alt="照片暂未加载"
            class="w-16 h-12 object-contain shrink-0"
          />
          <span class="text-caption text-[#6E685F]">照片暂未加载，可直接手动补充名称保存</span>
        </div>
        <img
          v-else-if="previewPhotoUrl"
          :src="previewPhotoUrl"
          alt="抽屉拍照预览"
          class="w-full h-28 object-cover rounded-xl border border-[#E6E1D8]"
          @load="onPreviewLoad"
          @error="photoLoadFailed = true"
        />

        <div>
          <div class="text-caption font-medium text-[#756F67] mb-2">
            {{ scanCandidates.length ? 'AI 识别候选（框选处为识别位置，点选可切换）' : '点选 AI 自动识别候选结果' }}
          </div>

          <!--
            真 photo-scan 候选：缩略图 + bbox 框选高亮。
            框是 DOM 层绝对定位（百分比坐标，零 WebGL），只表达「识别到哪里」，不可点击/拖拽编辑；
            bbox 缺失或非法时 bboxStyle() 返回 null，模板不渲染任何框（不留空白框）。
          -->
          <div
            v-if="scanCandidates.length"
            data-testid="ai-candidate-list"
            class="grid grid-cols-2 gap-2"
          >
            <button
              v-for="(candidate, idx) in scanCandidates"
              :key="`${candidate.name}-${idx}`"
              :data-testid="`ai-candidate-${idx}`"
              type="button"
              class="text-left rounded-xl border overflow-hidden transition"
              :class="
                idx === activeCandidateIndex
                  ? 'border-[#D46B43] bg-[#FBF0EB]/60'
                  : 'border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/50'
              "
              @click="applyCandidate(idx)"
            >
              <div
                class="relative w-full overflow-hidden bg-[#F3F1EC]"
                :data-testid="`ai-candidate-${idx}-thumb`"
                :style="{ aspectRatio: candidateThumbAspect }"
              >
                <img
                  v-if="previewPhotoUrl"
                  :src="previewPhotoUrl"
                  alt=""
                  class="absolute inset-0 w-full h-full object-cover"
                />
                <div
                  v-if="bboxStyle(candidate.bbox)"
                  :data-testid="`ai-candidate-${idx}-bbox`"
                  :style="bboxStyle(candidate.bbox)!"
                  class="absolute border-2 border-[#D46B43] rounded-[3px] shadow-[0_0_0_9999px_rgba(43,40,37,0.28)]"
                ></div>
              </div>
              <div class="p-2">
                <div class="text-caption font-medium text-[#2B2825] truncate">{{ candidate.name }}</div>
                <div class="text-micro mt-0.5 text-[#756F67] truncate">
                  {{ candidate.category }} · 置信 {{ Math.round(candidate.confidence * 100) }}%
                  <span v-if="candidate.quantity > 1"> · ×{{ candidate.quantity }}</span>
                </div>
              </div>
            </button>
          </div>

          <!-- 离线/识别降级时的人工参照预设（与既有行为一致） -->
          <div v-else class="grid grid-cols-2 gap-2">
            <button
              v-for="(preset, idx) in presets"
              :key="preset.name"
              :data-testid="`ai-preset-${idx}`"
              type="button"
              class="text-left p-2.5 rounded-xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/50 transition"
              @click="applyPreset(preset)"
            >
              <div class="text-caption font-medium text-[#2B2825]">{{ preset.title }}</div>
              <div class="text-micro mt-0.5" :class="preset.subtitleClass">
                {{ preset.subtitle }}
              </div>
            </button>
          </div>
        </div>

        <form class="flex flex-col gap-3" @submit.prevent="submitForm">
          <div>
            <label class="block text-caption font-medium text-[#756F67] mb-1">物品名称</label>
            <input
              v-model="itemName"
              data-testid="item-name-input"
              type="text"
              required
              placeholder="例如：护手霜、备用数据线..."
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-body focus:outline-none focus:border-[#D46B43]"
              :class="{ 'ring-2 ring-[#D46B43]/30': Boolean(store.lastAiScanError) }"
            />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-caption font-medium text-[#756F67] mb-1">放入储物格</label>
              <select
                v-model="compartmentId"
                class="w-full px-3 py-2.5 rounded-xl border border-[#E6E1D8] text-caption bg-white focus:outline-none focus:border-[#D46B43]"
              >
                <option v-for="opt in compartmentOptions" :key="opt.id" :value="opt.id">
                  {{ opt.label }}
                </option>
              </select>
            </div>

            <div>
              <label class="block text-caption font-medium text-[#756F67] mb-1">距过期天数（可选）</label>
              <input
                v-model="expireDays"
                type="number"
                min="1"
                max="1000"
                placeholder="如 15"
                class="w-full px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-caption focus:outline-none focus:border-[#D46B43]"
              />
            </div>

            <div>
              <label class="block text-caption font-medium text-[#756F67] mb-1" for="quantity-input">数量</label>
              <input
                id="quantity-input"
                v-model="quantity"
                data-testid="quantity-input"
                type="number"
                inputmode="numeric"
                min="1"
                :max="MAX_ITEM_QUANTITY"
                placeholder="1"
                aria-describedby="quantity-hint"
                class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-caption focus:outline-none focus:border-[#D46B43]"
              />
              <p id="quantity-hint" data-testid="quantity-hint" class="mt-1 text-micro text-[#827B72]">
                可填 1–999，留空按 1 件入库
              </p>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-caption font-medium text-[#756F67]">图标（可选，默认按到期自动选）</span>
              <button
                v-if="iconKey"
                type="button"
                data-testid="icon-reset"
                aria-label="恢复默认图标（按到期自动选）"
                class="text-micro min-h-[44px] px-2 text-[#AE4722] underline decoration-dotted"
                @click="iconKey = null"
              >
                恢复默认
              </button>
            </div>
            <div
              data-testid="icon-picker"
              role="group"
              aria-label="图标选择"
              class="grid grid-cols-5 gap-2"
            >
              <button
                v-for="key in RENDERABLE_ICON_KEYS"
                :key="key"
                :data-testid="`icon-option-${key}`"
                :title="ITEM_ICON_LABELS[key]"
                :aria-label="ITEM_ICON_LABELS[key]"
                :aria-pressed="iconKey === key"
                type="button"
                class="min-h-[44px] min-w-[44px] rounded-lg border flex items-center justify-center transition"
                :class="
                  iconKey === key
                    ? 'border-[#D46B43] bg-[#FBF0EB] ring-1 ring-[#D46B43]/40'
                    : 'border-[#EAE5DC] hover:border-[#D46B43]'
                "
                @click="iconKey = key"
              >
                <span
                  class="w-5 h-5 flex items-center justify-center"
                  :style="{ color: ITEM_ICON_REGISTRY[key].color }"
                  v-html="ITEM_ICON_REGISTRY[key].svg"
                ></span>
              </button>
            </div>
            <p
              data-testid="icon-selected-label"
              class="mt-1.5 text-caption text-[#2B2825]"
              aria-live="polite"
            >
              已选：{{ iconKey ? ITEM_ICON_LABELS[iconKey] : '默认（按到期自动选）' }}
            </p>
          </div>

          <label class="flex items-center gap-2 text-caption text-[#2B2825] cursor-pointer select-none pt-1">
            <input v-model="seasonal" type="checkbox" class="rounded accent-[#D46B43] w-4 h-4" />
            <span>标记为「换季物品」（换季滤镜下自动高亮）</span>
          </label>

          <button
            type="submit"
            data-testid="submit-item-btn"
            :disabled="offlineBlocked || submitting"
            :aria-disabled="offlineBlocked || submitting ? 'true' : undefined"
            class="mt-2 w-full bg-[#D46B43] hover:bg-[#BE5B35] text-white py-3 rounded-2xl text-body font-medium transition shadow-md shadow-[#D46B43]/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            确认入库并聚焦到 3D 柜体
          </button>
        </form>
      </div>
    </div>
  </div>
</template>
