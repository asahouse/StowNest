<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Loader2, Lock, UserRound } from 'lucide-vue-next';
import { ApiError, apiClient } from '@/services/apiClient';
import { useSpaceStore } from '@/stores/useSpaceStore';

/**
 * PKG-01 认证面板：登录 / 注册 / 找回（找回含 forgot 与 reset 两步）。
 *
 * - 去掉 demo 硬编码自动登录后，未登录用户落到这里；
 * - 错误显式展示：401「账号或密码错误」、429 带剩余等待秒数、501/503「短信通道未开通」原样文案，
 *   其它错误展示服务端可读文案（500 文案内已包含 traceId）；
 * - `submitting` 闸门防重复提交，主按钮均满足 44dp 触控热区。
 */
type AuthMode = 'login' | 'register' | 'forgot';
type ForgotStep = 'request' | 'reset';

const store = useSpaceStore();

const mode = ref<AuthMode>('login');
const forgotStep = ref<ForgotStep>('request');
const submitting = ref(false);
const errorMessage = ref('');
const infoMessage = ref('');
const passwordVisible = ref(false);

const account = ref('');
const password = ref('');
const username = ref('');
const nickname = ref('');
const phone = ref('');
const resetCode = ref('');
const newPassword = ref('');

const canSubmit = computed(() => {
  if (submitting.value) return false;
  if (mode.value === 'login') return account.value.trim().length > 0 && password.value.length > 0;
  if (mode.value === 'register') return username.value.trim().length > 0 && password.value.length > 0;
  if (forgotStep.value === 'request') return account.value.trim().length > 0;
  return resetCode.value.trim().length > 0 && newPassword.value.length > 0;
});

function resetMessages(): void {
  errorMessage.value = '';
  infoMessage.value = '';
}

function switchMode(next: AuthMode): void {
  if (submitting.value) return;
  mode.value = next;
  forgotStep.value = 'request';
  resetMessages();
  passwordVisible.value = false;
}

/** 统一错误映射（不吞错、不静默 mock） */
function mapError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return '账号或密码错误';
    if (err.status === 429) {
      const wait = err.retryAfterSec ?? 60;
      return `请求过于频繁，请 ${wait} 秒后再试`;
    }
    if (err.status === 501 || err.status === 503 || err.code === 'SMS_CHANNEL_UNAVAILABLE') {
      return '短信通道未开通，请联系管理员';
    }
    if (err.status >= 500) {
      return `服务暂时不可用：${err.message}`;
    }
    return err.message || '请求失败，请稍后重试';
  }
  if (err instanceof Error && err.message) {
    return `网络异常：${err.message}`;
  }
  return '网络异常，请检查连接后重试';
}

async function submitLogin(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  resetMessages();
  try {
    await store.login({ account: account.value, password: password.value });
    password.value = '';
  } catch (err) {
    errorMessage.value = mapError(err);
  } finally {
    submitting.value = false;
  }
}

async function submitRegister(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  resetMessages();
  try {
    await store.register({
      username: username.value,
      password: password.value,
      nickname: nickname.value,
      phone: phone.value
    });
    password.value = '';
  } catch (err) {
    errorMessage.value = mapError(err);
  } finally {
    submitting.value = false;
  }
}

async function submitForgotRequest(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  resetMessages();
  try {
    const res = await apiClient.forgotPassword(account.value.trim());
    infoMessage.value = res.message;
    forgotStep.value = 'reset';
  } catch (err) {
    errorMessage.value = mapError(err);
  } finally {
    submitting.value = false;
  }
}

async function submitReset(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  resetMessages();
  try {
    const res = await apiClient.resetPassword(
      account.value.trim(),
      resetCode.value.trim(),
      newPassword.value
    );
    infoMessage.value = `${res.message}（请用新密码登录）`;
    resetCode.value = '';
    newPassword.value = '';
    password.value = '';
    mode.value = 'login';
    forgotStep.value = 'request';
  } catch (err) {
    errorMessage.value = mapError(err);
  } finally {
    submitting.value = false;
  }
}

function handleSubmit(): void {
  if (mode.value === 'login') void submitLogin();
  else if (mode.value === 'register') void submitRegister();
  else if (forgotStep.value === 'request') void submitForgotRequest();
  else void submitReset();
}
</script>

<template>
  <section
    data-testid="auth-panel"
    data-auth-panel
    class="fixed inset-0 z-[var(--z-blocker)] studio-grid flex flex-col justify-center overflow-y-auto px-5 py-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
  >
    <div class="mx-auto w-full max-w-sm">
      <!-- 品牌头 -->
      <div class="flex items-center gap-2.5 mb-5">
        <div class="w-10 h-10 rounded-2xl bg-[#D46B43] flex items-center justify-center text-white shadow-sm shrink-0">
          <Lock class="w-5 h-5" />
        </div>
        <div class="min-w-0">
          <h1 class="text-h1 font-semibold tracking-wide text-[#2B2825]">屋企 3D</h1>
          <p class="text-caption text-[#756F67]">
            {{ mode === 'login' ? '登录后同步家人的每一格收纳' : mode === 'register' ? '创建账号，自动生成你的屋企' : '通过短信验证码找回密码' }}
          </p>
        </div>
      </div>

      <!-- 三态切换 -->
      <div class="flex items-center gap-1 p-1 rounded-2xl bg-[#EAE6DE] mb-4">
        <button
          v-for="tab in [
            { key: 'login', label: '登录' },
            { key: 'register', label: '注册' },
            { key: 'forgot', label: '找回密码' }
          ] as const"
          :key="tab.key"
          type="button"
          :data-testid="`auth-tab-${tab.key}`"
          class="flex-1 min-h-[44px] rounded-xl text-caption font-medium transition"
          :class="
            mode === tab.key
              ? 'bg-white text-[#2B2825] shadow-sm'
              : 'text-[#6E685F] hover:text-[#2B2825]'
          "
          @click="switchMode(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>

      <form
        class="flex flex-col gap-3 p-4 rounded-3xl bg-white border border-[#EAE5DC] shadow-sm"
        @submit.prevent="handleSubmit"
      >
        <!-- 登录 / 找回：账号 -->
        <label v-if="mode !== 'register'" class="flex flex-col gap-1.5">
          <span class="text-caption font-medium text-[#6E685F]">账号（用户名或手机号）</span>
          <div class="flex items-center gap-2 px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus-within:border-[#D46B43] min-h-[44px]">
            <UserRound class="w-4 h-4 text-[#A49E95] shrink-0" />
            <input
              v-model="account"
              data-testid="auth-account-input"
              type="text"
              autocomplete="username"
              inputmode="text"
              placeholder="demo 或 13800000001"
              class="flex-1 min-w-0 bg-transparent text-body text-[#2B2825] py-2.5 outline-none placeholder:text-[#A49E95]"
            />
          </div>
        </label>

        <!-- 注册：用户名 / 昵称 / 可选手机号 -->
        <template v-if="mode === 'register'">
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-[#6E685F]">用户名</span>
            <input
              v-model="username"
              data-testid="auth-register-username"
              type="text"
              autocomplete="username"
              placeholder="登录用用户名，如 linlin"
              class="px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus:border-[#D46B43] min-h-[44px] text-body text-[#2B2825] outline-none placeholder:text-[#A49E95]"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-[#6E685F]">昵称（可选）</span>
            <input
              v-model="nickname"
              data-testid="auth-register-nickname"
              type="text"
              placeholder="家人看到的名字"
              class="px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus:border-[#D46B43] min-h-[44px] text-body text-[#2B2825] outline-none placeholder:text-[#A49E95]"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-[#6E685F]">手机号（可选，用于找回密码）</span>
            <input
              v-model="phone"
              data-testid="auth-register-phone"
              type="tel"
              inputmode="tel"
              placeholder="13800000000"
              class="px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus:border-[#D46B43] min-h-[44px] text-body text-[#2B2825] outline-none placeholder:text-[#A49E95]"
            />
          </label>
        </template>

        <!-- 登录 / 注册：密码 -->
        <label v-if="mode !== 'forgot'" class="flex flex-col gap-1.5">
          <span class="text-caption font-medium text-[#6E685F]">密码（8-64 位，含字母和数字）</span>
          <div class="flex items-center gap-2 px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus-within:border-[#D46B43] min-h-[44px]">
            <KeyRound class="w-4 h-4 text-[#A49E95] shrink-0" />
            <input
              v-model="password"
              data-testid="auth-password-input"
              :type="passwordVisible ? 'text' : 'password'"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              placeholder="请输入密码"
              class="flex-1 min-w-0 bg-transparent text-body text-[#2B2825] py-2.5 outline-none placeholder:text-[#A49E95]"
            />
            <button
              type="button"
              data-testid="auth-password-toggle"
              class="p-1 -mr-1 min-w-[32px] min-h-[32px] flex items-center justify-center text-[#A49E95] hover:text-[#6E685F]"
              :title="passwordVisible ? '隐藏密码' : '显示密码'"
              @click="passwordVisible = !passwordVisible"
            >
              <EyeOff v-if="passwordVisible" class="w-4 h-4" />
              <Eye v-else class="w-4 h-4" />
            </button>
          </div>
        </label>

        <!-- 找回第二步：验证码 + 新密码 -->
        <template v-if="mode === 'forgot' && forgotStep === 'reset'">
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-[#6E685F]">短信验证码</span>
            <input
              v-model="resetCode"
              data-testid="auth-reset-code-input"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="6 位验证码"
              class="px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus:border-[#D46B43] min-h-[44px] text-body text-[#2B2825] outline-none placeholder:text-[#A49E95]"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-[#6E685F]">新密码（8-64 位，含字母和数字）</span>
            <input
              v-model="newPassword"
              data-testid="auth-reset-new-password"
              :type="passwordVisible ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="设置新密码"
              class="px-3 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] focus:border-[#D46B43] min-h-[44px] text-body text-[#2B2825] outline-none placeholder:text-[#A49E95]"
            />
          </label>
        </template>

        <!-- 显式错误 / 中性提示 -->
        <p
          v-if="errorMessage"
          data-testid="auth-error"
          role="alert"
          class="px-3 py-2.5 rounded-2xl text-label leading-relaxed bg-[#FDECE8] text-[#B03720] border border-[#F3C9BE]"
        >
          {{ errorMessage }}
        </p>
        <p
          v-if="infoMessage"
          data-testid="auth-info"
          class="px-3 py-2.5 rounded-2xl text-label leading-relaxed bg-[#EEF5EE] text-[#3F6B42] border border-[#CDE0CD]"
        >
          {{ infoMessage }}
        </p>

        <button
          type="submit"
          data-testid="auth-submit-btn"
          :disabled="!canSubmit"
          class="mt-1 flex items-center justify-center gap-1.5 min-h-[44px] rounded-2xl bg-[#D46B43] text-white text-body font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Loader2 v-if="submitting" class="w-4 h-4 animate-spin" />
          <span v-if="mode === 'login'">{{ submitting ? '登录中…' : '登录' }}</span>
          <span v-else-if="mode === 'register'">{{ submitting ? '注册中…' : '注册并进入' }}</span>
          <span v-else-if="forgotStep === 'request'">{{ submitting ? '发送中…' : '发送重置验证码' }}</span>
          <span v-else>{{ submitting ? '重置中…' : '重置密码' }}</span>
          <ArrowRight v-if="!submitting" class="w-4 h-4" />
        </button>

        <button
          v-if="mode === 'forgot' && forgotStep === 'reset'"
          type="button"
          data-testid="auth-forgot-back"
          class="flex items-center justify-center gap-1 min-h-[44px] rounded-2xl text-label font-medium text-[#6E685F] hover:text-[#2B2825]"
          @click="forgotStep = 'request'; resetMessages()"
        >
          <ArrowLeft class="w-3.5 h-3.5" />
          <span>重新填写账号</span>
        </button>
      </form>

      <p class="mt-4 text-center text-caption leading-relaxed text-[#756F67]">
        {{ mode === 'forgot'
          ? '为保护隐私，无论账号是否存在都返回同一提示；短信通道未开通时会明确告知。'
          : '登录后可邀请家人共享屋企，权限按 OWNER / ADMIN / MEMBER / VIEWER 隔离。' }}
      </p>
    </div>
  </section>
</template>
