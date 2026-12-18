<template>
  <div class="login-wrap" :class="{ 'has-bg': !!brand.loginBgUrl }" :style="brand.loginBgUrl ? { backgroundImage: `linear-gradient(var(--color-login-overlay), var(--color-login-overlay)), url(${brand.loginBgUrl})` } : {}">
    <div class="login-left">
      <div>
        <div class="brand">{{ brand.shortName }} · {{ brand.loginSubtitle }}</div>
        <h1>{{ brand.loginTitle }}</h1>
        <p>
          客户准入、合同条款快照、一单多设备、工时方量采集、结算预演算、财务复核与核销，
          以及可拖拽编排的流程引擎，全部落在同一条数据链上。
        </p>
        <div class="tags">
          <span class="tag">客户手机 H5</span>
          <span class="tag">业务员移动填报</span>
          <span class="tag">Web 后台</span>
          <span class="tag">九态单据 + 流程引擎</span>
        </div>
        <div v-if="brand.loginNotice" class="notice">{{ brand.loginNotice }}</div>
      </div>
      <div class="login-capabilities">
        <div class="cap">
          <span class="cap-index">01</span>
          <b>设备全生命周期</b>
          <span>建档 · 台账 · 调度 · 维保 · 退场</span>
        </div>
        <div class="cap">
          <span class="cap-index">02</span>
          <b>业务一条链</b>
          <span>客户准入 · 合同 · 订单 · 结算 · 核销</span>
        </div>
        <div class="cap">
          <span class="cap-index">03</span>
          <b>流程可编排</b>
          <span>拖拽设计 · 条件分支 · 并行会签</span>
        </div>
      </div>
      <div class="foot">{{ brand.copyright }}</div>
    </div>

    <div class="login-right">
      <div class="login-box">
        <div class="login-logo">{{ brand.shortName }}</div>
        <h2>登录 {{ brand.name }}</h2>
        <div class="sub">内部员工与客户经办人共用入口，权限由后端下发</div>
        <el-form :model="form" @submit.prevent>
          <el-form-item>
            <el-input v-model="form.username" size="large" placeholder="账号 / 手机号" :prefix-icon="User" />
          </el-form-item>
          <el-form-item>
            <el-input v-model="form.password" type="password" size="large" show-password placeholder="密码" :prefix-icon="Lock" @keyup.enter="submit" />
          </el-form-item>
          <el-button type="primary" size="large" class="submit" :loading="loading" @click="submit">
            登 录
          </el-button>
        </el-form>
        <div v-if="brand.showDemoAccounts" class="account-hint">
          <div><b>预置账号</b>（初始口令由管理员单独发放，首次登录必须修改）</div>
          <div>系统管理员 admin · 业务员 sales01 / sales02</div>
          <div>项目经理 pm01 · 运营 ops01 · 财务 finance01 · 总经理 gm01</div>
          <div class="quick">
            <el-link type="primary" v-for="a in quick" :key="a" @click="fill(a)">{{ a }}</el-link>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { User, Lock } from '@element-plus/icons-vue';
import { api, store } from '../api';

const router = useRouter();
const loading = ref(false);
const form = reactive({ username: '', password: '' });
const quick = ['admin', 'sales02', 'pm01', 'finance01', 'gm01'];
const brand = reactive<any>({ name: 'EquipHire Management', shortName: 'EHM', loginTitle: 'EquipHire Management', loginSubtitle: '工程机械租赁一体化管理平台', loginBgUrl: '', loginNotice: '', copyright: '© 2026 EquipHire Management Contributors', showDemoAccounts: false });

async function loadBrand() {
  try { Object.assign(brand, await api.get('/system/branding')); } catch { /* keep defaults */ }
}

function fill(name: string) {
  // 只回填账号，口令必须由使用者自行输入，前端不再内置任何默认口令
  form.username = name;
  form.password = '';
}

async function submit() {
  if (!form.username || !form.password) return ElMessage.warning('请输入账号与密码');
  loading.value = true;
  try {
    const data = await api.post('/auth/login', form);
    if (data.mustChangePassword) {
      try {
        const { value } = await ElMessageBox.prompt(
          '首次登录或口令已被重置，请设置新口令（至少 10 位，含大小写、数字、符号中的三类）',
          '修改初始口令',
          {
            inputType: 'password',
            inputPlaceholder: '请输入新口令',
            confirmButtonText: '确认修改',
            showCancelButton: false,
            closeOnClickModal: false,
            closeOnPressEscape: false,
            inputValidator: (v: string) => {
              if (!v || v.length < 10) return '口令至少 10 位';
              if (![/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length || [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length < 3) return '至少包含三类字符';
              return true;
            },
          },
        );
        const cp = await api.post('/auth/change-password', { oldPassword: form.password, newPassword: value });
        // 改密后旧令牌已随 token_version 失效，必须用改密接口返回的新令牌/用户信息建立会话，避免回退到登录页
        data.token = cp.token;
        data.user = cp.user;
        ElMessage.success('口令已更新，已为您登录');
      } catch {
        store.logout();
        ElMessage.warning('请先完成初始口令修改');
        return;
      }
    }
    store.setLogin(data.token, data.user);
    ElMessage.success(`欢迎回来，${data.user.name}`);
    router.push('/dashboard');
  } catch (e: any) {
    ElMessage.error(e.message ?? '登录失败');
  } finally {
    loading.value = false;
  }
}
onMounted(loadBrand);
</script>

<style scoped>
.login-wrap.has-bg { background-size: cover; background-position: center; }
.brand { color: var(--color-login-accent); letter-spacing: var(--dimension-3); font-size: var(--dimension-12); margin-bottom: var(--dimension-26); font-weight: var(--weight-medium); }
.foot { color: var(--color-login-muted); font-size: var(--dimension-12); letter-spacing: var(--dimension-1); }
.submit { width: 100%; }
.notice { margin-top: var(--space-4); padding: var(--space-3) var(--space-4); border-left: var(--dimension-3) solid var(--color-accent); background: var(--color-accent-soft); border-radius: var(--radius-sm); font-size: var(--font-size-xs); color: var(--color-login-text); }
.login-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--dimension-44);
  height: var(--dimension-28);
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  border: var(--dimension-1) solid var(--color-border);
  color: var(--color-accent);
  font-weight: var(--weight-bold);
  letter-spacing: var(--dimension-1);
  margin-bottom: var(--space-3);
}
.quick { margin-top: var(--space-2); display: flex; flex-wrap: wrap; gap: var(--space-3); }
.login-capabilities {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--card-gap);
  max-width: var(--dimension-680);
  padding-top: var(--space-5);
  border-top: var(--dimension-1) solid var(--color-login-border);
}
.cap { display: flex; flex-direction: column; gap: var(--space-1); }
.cap-index { color: var(--color-login-accent); font-size: var(--font-size-xs); font-weight: var(--weight-bold); letter-spacing: var(--dimension-1); }
.cap b { color: var(--color-login-text); font-size: var(--font-size-body); font-weight: var(--weight-medium); }
.cap span:last-child { color: var(--color-login-muted); font-size: var(--font-size-xs); line-height: var(--line-height-relaxed); }
@media (max-width: 960px) {
  .login-capabilities { display: none; }
}
</style>





