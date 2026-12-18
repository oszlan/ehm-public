<template>
  <div class="m-page no-tab">
    <section class="pwd-head">
      <span class="pwd-icon"><MIcon name="lock" :size="24" /></span>
      <div>
        <p class="m-eyebrow">账号安全</p>
        <h1>设置新的登录口令</h1>
        <p>首次登录或管理员重置后，需要立即修改口令。</p>
      </div>
    </section>

    <div class="m-form">
      <div class="m-card m-form-card">
        <van-field v-model="oldPassword" type="password" label="当前口令" placeholder="请输入当前口令" autocomplete="current-password" />
        <div class="m-divider"></div>
        <van-field v-model="newPassword" type="password" label="新口令" placeholder="至少 10 位" autocomplete="new-password" />
        <div class="m-divider"></div>
        <van-field v-model="confirmPassword" type="password" label="确认" placeholder="再次输入新口令" autocomplete="new-password" />
      </div>

      <div class="pwd-rules">
        <strong>口令安全要求</strong>
        <span :class="{ ok: newPassword.length >= 10 }">至少 10 位字符</span>
        <span :class="{ ok: kinds >= 3 }">包含大小写、数字、符号中的三类</span>
        <span :class="{ ok: !!newPassword && newPassword === confirmPassword }">两次输入一致</span>
      </div>

      <div class="m-form-actions">
        <van-button plain block @click="$router.back()">取消</van-button>
        <van-button type="primary" block :loading="loading" @click="submit">确认修改</van-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import { api, store } from '../api';

const router = useRouter();
const oldPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const loading = ref(false);
const kinds = computed(() => [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(newPassword.value)).length);

async function submit() {
  if (!oldPassword.value) return showToast('请输入当前口令');
  if (newPassword.value.length < 10) return showToast('新口令至少 10 位');
  if (kinds.value < 3) return showToast('至少包含大小写、数字、符号中的三类');
  if (newPassword.value !== confirmPassword.value) return showToast('两次输入不一致');
  loading.value = true;
  try {
    const r = await api.post('/auth/change-password', { oldPassword: oldPassword.value, newPassword: newPassword.value });
    store.setLogin(r.token, r.user);
    showToast('口令已更新');
    router.replace('/home');
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.pwd-head { margin: var(--m-space-4) var(--m-page-padding) 0; padding: var(--m-space-4); display: flex; gap: var(--m-space-3); align-items: flex-start; border-radius: var(--m-radius-card); background: var(--m-command-bg); color: var(--m-command-text); border: var(--m-border-width) solid var(--m-command-border); box-shadow: var(--m-shadow-accent); }
.pwd-icon { width: var(--m-space-9); height: var(--m-space-9); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-on-command-mid); color: var(--m-command-text); }
.pwd-head h1 { margin: var(--m-space-1) 0 var(--m-space-1); font-size: var(--m-font-xl); color: var(--m-command-text); }
.pwd-head p { margin: 0; font-size: var(--m-font-2xs); line-height: var(--m-line); color: var(--m-command-muted); }
.pwd-rules { display: flex; flex-direction: column; gap: var(--m-space-2); padding: var(--m-space-3) var(--m-space-1); }
.pwd-rules strong { font-size: var(--m-font-xs); color: var(--m-text-secondary); font-weight: var(--m-weight-semibold); }
.pwd-rules span { position: relative; padding-left: var(--m-space-4); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.pwd-rules span::before { content: ''; position: absolute; left: 0; top: 50%; width: var(--m-space-2); height: var(--m-space-2); transform: translateY(-50%); border-radius: 50%; border: var(--m-border-width) solid var(--m-border-strong); }
.pwd-rules span.ok { color: var(--m-success); }
.pwd-rules span.ok::before { background: var(--m-success); border-color: var(--m-success); }
</style>
