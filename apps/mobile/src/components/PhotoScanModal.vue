<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { AlertTriangle, Camera, Clock, Sparkles, X } from 'lucide-vue-next';
import illuPhotoFallback from '@/assets/illustrations/illu-photo-fallback.svg';
import { nativeBridge } from '@/services/nativeBridge';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();

const itemName = ref('');
const itemCategory = ref('日用');
const compartmentId = ref('');
const expireDays = ref<string | number | null>('');
const seasonal = ref(false);
const previewPhotoUrl = ref<string | null>(null);
const photoLoadFailed = ref(false);
const cooldownSec = ref(0);
let cooldownTimer: number | null = null;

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
  () => cooldownSec.value > 0 || store.lastAiScanError?.kind === 'quota_daily'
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
    } else {
      stopCooldownTimer();
      cooldownSec.value = 0;
    }
  }
);

onUnmounted(() => {
  stopCooldownTimer();
});

function applyPreset(preset: {
  name: string;
  category: string;
  expireDays: string;
  seasonal: boolean;
}): void {
  itemName.value = preset.name;
  itemCategory.value = preset.category;
  expireDays.value = preset.expireDays;
  seasonal.value = preset.seasonal;
  store.showToast('已填入 AI 识别结果，确认即可入库');
}

async function takeRealPhoto(): Promise<void> {
  if (aiCaptureDisabled.value) return;
  const dataUrl = await nativeBridge.captureCompartmentPhoto();
  if (dataUrl) {
    previewPhotoUrl.value = dataUrl;
    photoLoadFailed.value = false;
  }
  const aiRes = await store.scanPhotoWithAi(compartmentId.value, itemName.value || '药箱抽屉');
  const first = aiRes?.candidates[0];
  if (first) {
    applyPreset({
      name: first.name,
      category: first.category,
      expireDays: first.suggestedExpireDays ? String(first.suggestedExpireDays) : '',
      seasonal: first.seasonal
    });
    store.showToast(`AI (${aiRes.provider}) 识别到「${first.name}」`);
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

function submitForm(): void {
  const name = itemName.value.trim();
  if (!name || !compartmentId.value) return;
  const parsedDays = parseExpireDays(expireDays.value);
  store.addItem({
    compartmentId: compartmentId.value,
    name,
    category: itemCategory.value,
    expireDays: parsedDays,
    seasonal: seasonal.value
  });

  itemName.value = '';
  itemCategory.value = '日用';
  expireDays.value = '';
  seasonal.value = false;
  previewPhotoUrl.value = null;
  photoLoadFailed.value = false;
  store.clearAiScanError();
  store.addModalOpen = false;
}
</script>

<template>
  <div
    v-if="store.addModalOpen"
    data-testid="photo-scan-modal"
    class="fixed inset-0 z-50 bg-[#2B2825]/35 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    @click.self="store.addModalOpen = false"
  >
    <div class="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E6E1D8] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
      <div class="px-5 py-4 border-b border-[#F0ECE4] flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span class="w-7 h-7 rounded-xl bg-[#FBF0EB] text-[#AE4722] flex items-center justify-center">
            <Sparkles class="w-4 h-4" />
          </span>
          <div>
            <h3 class="text-sm font-semibold text-[#2B2825]">AI 拍照识物入库</h3>
            <p class="text-[11px] text-[#756F67]">{{ currentTargetLabel }}</p>
          </div>
        </div>
        <button
          type="button"
          class="p-1.5 rounded-full hover:bg-[#F3F1EC] text-[#756F67]"
          @click="store.addModalOpen = false"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto custom-scroll flex flex-col gap-4">
        <button
          type="button"
          data-testid="ai-capture-btn"
          :disabled="aiCaptureDisabled"
          class="w-full py-2.5 px-4 rounded-xl border border-dashed text-xs font-medium flex items-center justify-center gap-2 transition"
          :class="
            aiCaptureDisabled
              ? 'border-[#E6E1D8] bg-[#F3F1EC] text-[#827B72] opacity-75 cursor-not-allowed'
              : 'border-[#D46B43]/60 bg-[#FBF0EB]/50 hover:bg-[#FBF0EB] text-[#AE4722]'
          "
          @click="takeRealPhoto"
        >
          <Camera class="w-4 h-4" />
          <span>{{
            cooldownSec > 0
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
          class="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-xs"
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
          <span class="text-xs text-[#6E685F]">照片暂未加载，可直接手动补充名称保存</span>
        </div>
        <img
          v-else-if="previewPhotoUrl"
          :src="previewPhotoUrl"
          alt="抽屉拍照预览"
          class="w-full h-28 object-cover rounded-xl border border-[#E6E1D8]"
          @error="photoLoadFailed = true"
        />

        <div>
          <div class="text-xs font-medium text-[#756F67] mb-2">点选 AI 自动识别候选结果</div>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="(preset, idx) in presets"
              :key="preset.name"
              :data-testid="`ai-preset-${idx}`"
              type="button"
              class="text-left p-2.5 rounded-xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/50 transition"
              @click="applyPreset(preset)"
            >
              <div class="text-xs font-medium text-[#2B2825]">{{ preset.title }}</div>
              <div class="text-[10px] mt-0.5" :class="preset.subtitleClass">
                {{ preset.subtitle }}
              </div>
            </button>
          </div>
        </div>

        <form class="flex flex-col gap-3" @submit.prevent="submitForm">
          <div>
            <label class="block text-xs font-medium text-[#756F67] mb-1">物品名称</label>
            <input
              v-model="itemName"
              data-testid="item-name-input"
              type="text"
              required
              placeholder="例如：护手霜、备用数据线..."
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-sm focus:outline-none focus:border-[#D46B43]"
              :class="{ 'ring-2 ring-[#D46B43]/30': Boolean(store.lastAiScanError) }"
            />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-medium text-[#756F67] mb-1">放入储物格</label>
              <select
                v-model="compartmentId"
                class="w-full px-3 py-2.5 rounded-xl border border-[#E6E1D8] text-xs bg-white focus:outline-none focus:border-[#D46B43]"
              >
                <option v-for="opt in compartmentOptions" :key="opt.id" :value="opt.id">
                  {{ opt.label }}
                </option>
              </select>
            </div>

            <div>
              <label class="block text-xs font-medium text-[#756F67] mb-1">距过期天数（可选）</label>
              <input
                v-model="expireDays"
                type="number"
                min="1"
                max="1000"
                placeholder="如 15"
                class="w-full px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-xs focus:outline-none focus:border-[#D46B43]"
              />
            </div>
          </div>

          <label class="flex items-center gap-2 text-xs text-[#2B2825] cursor-pointer select-none pt-1">
            <input v-model="seasonal" type="checkbox" class="rounded accent-[#D46B43] w-4 h-4" />
            <span>标记为「换季物品」（换季滤镜下自动高亮）</span>
          </label>

          <button
            type="submit"
            data-testid="submit-item-btn"
            class="mt-2 w-full bg-[#D46B43] hover:bg-[#BE5B35] text-white py-3 rounded-2xl text-sm font-medium transition shadow-md shadow-[#D46B43]/20"
          >
            确认入库并聚焦到 3D 柜体
          </button>
        </form>
      </div>
    </div>
  </div>
</template>
