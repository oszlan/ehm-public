<template>
  <div class="login-m">
    <div class="login-brand">
      <span class="m-brand-core">E</span>
      <div>
        <strong>EquipHire Management</strong>
        <span>设备租赁管理系统</span>
      </div>
    </div>

    <div class="login-hero-copy">
      <p class="m-eyebrow">随身工作台</p>
      <h1>设备在现场<br />工作不断线</h1>
      <p>客户自助提单、查看设备与结算；业务员现场报工、移动审批。弱网自动落本机，回到有信号处一键补传。</p>
      <div class="login-caps">
        <span class="login-cap"><MIcon name="truck" :size="13" />设备全生命周期</span>
        <span class="login-cap"><MIcon name="clock" :size="13" />现场报工</span>
        <span class="login-cap"><MIcon name="refresh" :size="13" />离线补传</span>
      </div>
    </div>

    <div class="login-box-m">
      <van-tabs v-model:active="mode" shrink>
        <van-tab title="员工登录" name="staff" />
        <van-tab title="客户登录" name="customer" />
      </van-tabs>

      <template v-if="mode === 'staff'">
        <van-field v-model="form.username" label="账号" placeholder="请输入员工账号" clearable autocomplete="username" />
        <van-field v-model="form.password" type="password" label="口令" placeholder="请输入登录口令" autocomplete="current-password" />
      </template>
      <template v-else>
        <van-field v-model="form.phone" type="tel" label="手机号" placeholder="客户管理员手机号" clearable autocomplete="tel" />
        <van-field v-model="form.code" label="验证码" placeholder="6 位验证码" autocomplete="one-time-code">
          <template #button>
            <van-button size="small" type="primary" plain :disabled="countdown > 0" @click="sendCode">
              {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
            </van-button>
          </template>
        </van-field>
      </template>

      <div class="login-submit">
        <van-button type="primary" block :loading="loading" @click="submit">登录</van-button>
      </div>
      <p class="login-hint">登录即表示你同意平台账号与数据安全规则；账号仅限本人使用，请勿共享。</p>
    </div>

    <div class="login-foot">
      <span>工程机械租赁一体化管理平台</span>
      <span>生产版 v3.0</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import { api, store } from '../api';
import { enterCards } from '../motion';

const router = useRouter();
const loading = ref(false);
const mode = ref<'staff' | 'customer'>('staff');
const countdown = ref(0);
const form = reactive({ username: '', password: '', phone: '', code: '' });

async function sendCode() {
  if (!/^1[3-9]\d{9}$/.test(form.phone)) return showToast('请输入正确手机号');
  try {
    const r = await api.post('/auth/sms-send', { phone: form.phone, app: 'customer' });
    if (r.devCode) {
      form.code = r.devCode;
      showToast(`开发环境验证码：${r.devCode}`);
    } else showToast('验证码已发送');
    countdown.value = 60;
    const timer = setInterval(() => {
      countdown.value -= 1;
      if (countdown.value <= 0) clearInterval(timer);
    }, 1000);
  } catch (e: any) {
    showToast(e.message);
  }
}

async function submit() {
  if (mode.value === 'staff' && (!form.username || !form.password)) return showToast('请输入账号与口令');
  if (mode.value === 'customer' && (!form.phone || !form.code)) return showToast('请输入手机号与验证码');
  loading.value = true;
  try {
    const d = mode.value === 'staff'
      ? await api.post('/auth/login', { username: form.username, password: form.password })
      : await api.post('/auth/sms-login', { phone: form.phone, code: form.code, app: 'customer' });
    store.setLogin(d.token, d.user);
    if (d.mustChangePassword) {
      showToast('请先修改初始口令');
      router.replace('/change-password');
      return;
    }
    router.replace('/home');
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  enterCards(document.querySelector('.login-m'), '.login-brand, .login-hero-copy, .login-box-m', { step: 80, duration: 380 });
});
</script>

<style scoped>
.login-submit { padding: var(--m-space-3) var(--m-space-1) var(--m-space-1); }
</style>
