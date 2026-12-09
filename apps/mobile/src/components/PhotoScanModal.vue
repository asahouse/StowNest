<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Camera, Sparkles, X } from 'lucide-vue-next';
import { nativeBridge } from '@/services/nativeBridge';
import { useSpaceStore } from '@/stores/useSpaceStore';

const store = useSpaceStore();

const itemName = ref('');
const itemCategory = ref('日用');
const compartmentId = ref('');
const expireDays = ref<string>('');
const seasonal = ref(false);
const previewPhotoUrl = ref<string | null>(null);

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

watch(
  () => store.addModalOpen,
  (open) => {
    if (open) {
      compartmentId.value =
        store.selectedCompartmentId ??
        store.activeRoom.furnitures[0]?.compartments[0]?.id ??
        compartmentOptions.value[0]?.id ??
        '';
    }
  }
);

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
  const dataUrl = await nativeBridge.captureCompartmentPhoto();
  if (dataUrl) {
    previewPhotoUrl.value = dataUrl;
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
  store.showToast(dataUrl ? '已捕获抽屉照片，填入识别示例' : '已使用预设 AI 识物示例');
  applyPreset({
    name: '日式退烧贴 (6片)',
    category: '药品',
    expireDays: '28',
    seasonal: false
  });
}

function submitForm(): void {
  const name = itemName.value.trim();
  if (!name || !compartmentId.value) return;
  const parsedDays = expireDays.value.trim() ? Number.parseInt(expireDays.value.trim(), 10) : null;
  store.addItem({
    compartmentId: compartmentId.value,
    name,
    category: itemCategory.value,
    expireDays: Number.isFinite(parsedDays) ? parsedDays : null,
    seasonal: seasonal.value
  });

  itemName.value = '';
  itemCategory.value = '日用';
  expireDays.value = '';
  seasonal.value = false;
  previewPhotoUrl.value = null;
  store.addModalOpen = false;
}
</script>

<template>
  <div
    v-if="store.addModalOpen"
    class="fixed inset-0 z-50 bg-[#2B2825]/35 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    @click.self="store.addModalOpen = false"
  >
    <div class="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E6E1D8] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
      <div class="px-5 py-4 border-b border-[#F0ECE4] flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span class="w-7 h-7 rounded-xl bg-[#FBF0EB] text-[#D46B43] flex items-center justify-center">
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

      <div class="p-5 overflow-y-auto custom-scroll flex flex-col gap-4">
        <button
          type="button"
          class="w-full py-2.5 px-4 rounded-xl border border-dashed border-[#D46B43]/60 bg-[#FBF0EB]/50 hover:bg-[#FBF0EB] text-xs font-medium text-[#D46B43] flex items-center justify-center gap-2 transition"
          @click="takeRealPhoto"
        >
          <Camera class="w-4 h-4" />
          <span>{{ nativeBridge.isNative() ? '打开相机拍摄抽屉照' : '模拟拍照触发 AI 识物' }}</span>
        </button>

        <img
          v-if="previewPhotoUrl"
          :src="previewPhotoUrl"
          alt="抽屉拍照预览"
          class="w-full h-28 object-cover rounded-xl border border-[#E6E1D8]"
        />

        <div>
          <div class="text-xs font-medium text-[#756F67] mb-2">点选 AI 自动识别候选结果</div>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="text-left p-2.5 rounded-xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/50 transition"
              @click="
                applyPreset({
                  name: '日式退烧贴 (6片)',
                  category: '药品',
                  expireDays: '28',
                  seasonal: false
                })
              "
            >
              <div class="text-xs font-medium text-[#2B2825]">🩹 日式退烧贴</div>
              <div class="text-[10px] text-[#D99B26] mt-0.5">AI 识别有效期 · 28天</div>
            </button>

            <button
              type="button"
              class="text-left p-2.5 rounded-xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/50 transition"
              @click="
                applyPreset({
                  name: '羊绒围巾 (燕麦色)',
                  category: '衣物',
                  expireDays: '',
                  seasonal: true
                })
              "
            >
              <div class="text-xs font-medium text-[#2B2825]">🧣 羊绒围巾</div>
              <div class="text-[10px] text-[#D46B43] mt-0.5">AI 标记 · 换季衣物</div>
            </button>
          </div>
        </div>

        <form class="flex flex-col gap-3" @submit.prevent="submitForm">
          <div>
            <label class="block text-xs font-medium text-[#756F67] mb-1">物品名称</label>
            <input
              v-model="itemName"
              type="text"
              required
              placeholder="例如：护手霜、备用数据线..."
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#E6E1D8] text-sm focus:outline-none focus:border-[#D46B43]"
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
            class="mt-2 w-full bg-[#D46B43] hover:bg-[#BE5B35] text-white py-3 rounded-2xl text-sm font-medium transition shadow-md shadow-[#D46B43]/20"
          >
            确认入库并聚焦到 3D 柜体
          </button>
        </form>
      </div>
    </div>
  </div>
</template>
