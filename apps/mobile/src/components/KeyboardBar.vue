<script setup lang="ts">
import { computed } from 'vue';
import { Check, X } from 'lucide-vue-next';
import { activeEditSession } from '@/services/editSession';
import { keyboardInset } from '@/services/keyboardInset';

/**
 * 键盘上方 sticky 操作条（issue #41 §1.6 / §6.2 R4 / §8.5 第 12 条 · B 组 B5–B6）。
 *
 * 硬约束（逐条对应验收断言）：
 *  1. **只在键盘态出现**：`html[data-kb="open"]`（= `keyboardInset.open`）为真才渲染；
 *     键盘收起时这条什么都不占，也没必要占。
 *  2. **`bottom: var(--kb-h)`**：底边永远贴在键盘上沿（`.kb-inset-bottom`），
 *     键盘高度变化时只改一个 CSS 变量，不做高度重算，所以不会在 IME 动画里抖。
 *  3. **高度 48**（`--kb-bar-h`）、**左右按钮各 ≥44×44**（`min-h-[44px] min-w-[44px]`）。
 *  4. **中间必须写清「保存哪个字段 · 什么模式」**：不许只写「保存」——
 *     用户从 5-Tab 切走的「离开」能力被隐藏了（R4 决定 4），文案是他唯一的方向感。
 *  5. **左侧永远有「取消」**：禁止只留「保存」把用户困在输入态（R4 追加项 ⓵）。
 *
 * 组件自身不持有业务状态，全部从 {@link activeEditSession} 读：
 * 卡片打开时登记会话，本组件只负责「显示成什么样」和「点了通知谁」。
 */
const session = computed(() => activeEditSession.value);

const visible = computed(() => Boolean(session.value) && keyboardInset.open);

/** 中间第一行：具体字段名（例如「保存物品名称」） */
const label = computed(() => session.value?.label() ?? '');
/** 中间第二行：模式（编辑模式 / 新建）+ 未保存标记 */
const mode = computed(() => {
  const current = session.value;
  if (!current) return '';
  const base = current.mode();
  return current.dirty() ? `${base} · 未保存` : base;
});
const busy = computed(() => session.value?.busy() ?? false);
const disabled = computed(() => session.value?.disabled?.() ?? false);

function onCancel(): void {
  void session.value?.requestClose();
}

function onSave(): void {
  if (busy.value || disabled.value) return;
  void session.value?.save();
}
</script>

<template>
  <div
    v-if="visible"
    data-kb-bar
    role="toolbar"
    :aria-label="`${label} · ${mode}`"
    class="kb-inset-bottom fixed inset-x-0 z-[var(--z-task)] flex items-center gap-2 px-2 bg-white border-t border-[#E6E1D8] shadow-[0_-6px_18px_rgba(43,40,37,0.10)]"
    :style="{ height: 'var(--kb-bar-h)' }"
  >
    <button
      type="button"
      data-kb-cancel
      class="min-h-[44px] min-w-[44px] shrink-0 px-2 rounded-xl bg-[#F3F1EC] text-[#5E5850] text-caption font-medium flex items-center justify-center gap-1 active:scale-95 transition"
      @click="onCancel"
    >
      <X class="w-3.5 h-3.5" />
      <span>取消</span>
    </button>

    <div class="min-w-0 flex-1 text-center">
      <div data-kb-bar-label class="text-caption font-semibold text-[#2B2825] truncate-1">
        {{ label }}
      </div>
      <div data-kb-bar-mode class="text-micro text-[#756F67] truncate-1">{{ mode }}</div>
    </div>

    <button
      type="button"
      data-kb-save
      :disabled="busy || disabled"
      :aria-disabled="busy || disabled ? 'true' : undefined"
      class="min-h-[44px] min-w-[64px] shrink-0 px-3 rounded-xl bg-[#D46B43] text-white text-caption font-semibold flex items-center justify-center gap-1 disabled:opacity-60 active:scale-95 transition"
      @click="onSave"
    >
      <Check class="w-3.5 h-3.5" />
      <span>保存</span>
    </button>
  </div>
</template>
