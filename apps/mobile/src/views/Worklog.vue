<template>
  <div class="m-page">
    <section class="worklog-head">
      <div class="worklog-date">
        <span>{{ dateParts.month }}</span>
        <strong>{{ dateParts.day }}</strong>
        <em>{{ dateParts.week }}</em>
      </div>
      <div class="m-grow">
        <div class="m-row m-gap-2">
          <StatusPill :tone="isOffline ? 'warning' : 'success'">{{ isOffline ? '离线模式' : '在线填报' }}</StatusPill>
          <StatusPill v-if="queue.length" tone="accent">{{ queue.length }} 条待补传</StatusPill>
        </div>
        <p>矿山弱网会自动落本机，回到有信号处一键同步，不丢现场数据。</p>
      </div>
    </section>

    <div class="m-form">
      <div class="m-form-tip">
        <MIcon name="alert" :size="15" />
        <span>工时按设备逐台填报；一单多设备请分别上报，系统按设备归集出勤与结算。</span>
      </div>

      <div class="m-card m-form-card">
        <div class="m-field-label"><strong>作业对象</strong><span>必填</span></div>
        <button class="pick-row" @click="showOrder = orders.length > 0">
          <span class="pick-icon"><MIcon name="orders" :size="18" /></span>
          <span class="m-grow">
            <em>订单</em>
            <strong>{{ orderLabel || '请选择在执行订单' }}</strong>
          </span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <div class="m-divider"></div>
        <button class="pick-row" :disabled="!equipments.length" @click="showEq = equipments.length > 0">
          <span class="pick-icon"><MIcon name="truck" :size="18" /></span>
          <span class="m-grow">
            <em>设备</em>
            <strong>{{ equipmentLabel || '请选择设备' }}</strong>
          </span>
          <MIcon name="arrowRight" :size="16" />
        </button>
      </div>

      <div class="m-field-label"><strong>出勤数据</strong><span>{{ form.logDate }}</span></div>
      <div class="m-card m-form-card">
        <label class="input-row">
          <span>日期</span>
          <input v-model="form.logDate" type="date" class="input-native" />
        </label>
        <div class="m-divider"></div>
        <label class="input-row">
          <span>工时</span>
          <span class="input-suffix"><input v-model="form.workHours" type="number" inputmode="decimal" class="input-native is-number" placeholder="0" /><em>小时</em></span>
        </label>
        <div class="quick-chips">
          <button v-for="h in ['8', '10', '12', '14']" :key="h" class="chip" :class="{ on: form.workHours === h }" @click="form.workHours = h">{{ h }}h</button>
        </div>
        <div class="m-divider"></div>
        <label class="input-row">
          <span>方量</span>
          <span class="input-suffix"><input v-model="form.volume" type="number" inputmode="decimal" class="input-native is-number" placeholder="0" /><em>方</em></span>
        </label>
      </div>

      <div class="m-field-label"><strong>停机说明</strong><span>选填</span></div>
      <div class="m-card m-form-card">
        <label class="input-row">
          <span>停机时长</span>
          <span class="input-suffix"><input v-model="form.stopHours" type="number" inputmode="decimal" class="input-native is-number" placeholder="0" /><em>小时</em></span>
        </label>
        <div class="m-divider"></div>
        <label class="input-row is-top">
          <span>原因</span>
          <textarea v-model="form.stopReason" rows="2" class="input-native is-area" :placeholder="'如：爆破管制 / 设备故障 / 暴雨停工'"></textarea>
        </label>
      </div>

      <div class="m-form-actions">
        <van-button plain block :loading="loading" @click="saveOffline">离线保存</van-button>
        <van-button type="primary" block :loading="loading" @click="submit">立即上报</van-button>
      </div>
    </div>

    <section v-if="queue.length" class="m-section">
      <div class="m-section-head">
        <h2>待补传队列</h2>
        <button class="m-link" @click="sync">立即同步<MIcon name="refresh" :size="14" /></button>
      </div>
      <div class="m-card queue-card">
        <div v-for="(q, i) in queue" :key="i" class="queue-row">
          <span class="queue-dot"></span>
          <div class="m-grow">
            <strong>{{ orderName(q.orderId) }}</strong>
            <span>{{ q.logDate }} · {{ q.workHours }}h · 方量 {{ q.volume }}</span>
          </div>
          <StatusPill tone="warning" :dot="false">待上传</StatusPill>
        </div>
      </div>
    </section>

    <van-popup v-model:show="showOrder" position="bottom" round>
      <van-picker :columns="orderColumns" title="选择订单" @cancel="showOrder = false" @confirm="pickOrder" />
    </van-popup>
    <van-popup v-model:show="showEq" position="bottom" round>
      <van-picker :columns="eqColumns" title="选择设备" @cancel="showEq = false" @confirm="pickEq" />
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { showSuccessToast, showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api, offline } from '../api';

const orders = ref<any[]>([]);
const equipments = ref<any[]>([]);
const showOrder = ref(false);
const showEq = ref(false);
const loading = ref(false);
const queue = ref<any[]>(offline.list());
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
const now = new Date();
const form = reactive<any>({
  orderId: '', equipmentId: '', logDate: new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
  workHours: '12', volume: '0', stopHours: '0', stopReason: '',
});

const dateParts = computed(() => {
  const dt = new Date(form.logDate || Date.now());
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()];
  return { month: `${dt.getMonth() + 1} 月`, day: String(dt.getDate()).padStart(2, '0'), week };
});

const orderLabel = computed(() => {
  const o = orders.value.find((x) => String(x.id) === String(form.orderId));
  return o ? `${o.order_no} · ${o.project_name || o.customer_name || ''}` : '';
});
const equipmentLabel = computed(() => {
  const e = equipments.value.find((x) => String(x.equipment_id) === String(form.equipmentId));
  return e ? `${e.equip_no} · ${e.equipment_name}` : '';
});
const orderColumns = computed(() => orders.value.map((o) => ({ text: `${o.order_no} ${o.project_name ?? ''}`, value: o.id })));
const eqColumns = computed(() => equipments.value.map((e) => ({ text: `${e.equip_no} ${e.equipment_name}`, value: e.equipment_id })));

const orderName = (id: string) => orders.value.find((o) => String(o.id) === String(id))?.order_no ?? id;

async function pickOrder({ selectedOptions }: any) {
  form.orderId = selectedOptions[0].value;
  form.equipmentId = '';
  showOrder.value = false;
  const d = await api.get(`/orders/${form.orderId}`);
  equipments.value = d.equipments ?? [];
  form.equipmentId = equipments.value[0]?.equipment_id ?? '';
}

function pickEq({ selectedOptions }: any) {
  form.equipmentId = selectedOptions[0].value;
  showEq.value = false;
}

function payload() {
  return {
    orderId: form.orderId, equipmentId: form.equipmentId, logDate: form.logDate,
    workHours: form.workHours, volume: form.volume, stopHours: form.stopHours,
    stopReason: form.stopReason, source: 'MANUAL',
  };
}

async function submit() {
  if (!form.orderId || !form.equipmentId) return showToast('请选择订单与设备');
  loading.value = true;
  try {
    await api.post('/worklogs', payload());
    showSuccessToast('已上报');
  } catch (e: any) {
    offline.push(payload());
    queue.value = offline.list();
    showToast('网络异常，已存入离线队列');
  } finally {
    loading.value = false;
  }
}

function saveOffline() {
  if (!form.orderId || !form.equipmentId) return showToast('请选择订单与设备');
  offline.push(payload());
  queue.value = offline.list();
  showSuccessToast('已离线保存');
}

async function sync() {
  try {
    const r = await offline.sync();
    queue.value = offline.list();
    if (r.failed.length) {
      showToast(`成功 ${r.accepted} 条，重复 ${r.duplicated} 条，失败 ${r.failed.length} 条已保留`);
    } else {
      showSuccessToast(`同步成功：新增 ${r.accepted}，重复 ${r.duplicated}`);
    }
  } catch (e: any) {
    showToast(`同步失败：${e.message}`);
  }
}

function online() { isOffline.value = false; }
function offlineHandler() { isOffline.value = true; }

onMounted(async () => {
  window.addEventListener('online', online);
  window.addEventListener('offline', offlineHandler);
  const r = await api.get('/orders?pageSize=50');
  orders.value = r.list.filter((o: any) => ['EXECUTING', 'TO_RETURN', 'TO_SETTLE'].includes(o.state));
});
onBeforeUnmount(() => {
  window.removeEventListener('online', online);
  window.removeEventListener('offline', offlineHandler);
});
</script>

<style scoped>
.worklog-head {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  display: flex;
  align-items: center;
  gap: var(--m-space-4);
  border-radius: var(--m-radius-card);
  background: var(--m-command-bg);
  color: var(--m-command-text);
  border: var(--m-border-width) solid var(--m-command-border);
  box-shadow: var(--m-shadow-accent);
}
.worklog-date {
  width: calc(var(--m-space-9) + var(--m-space-5));
  height: calc(var(--m-space-9) + var(--m-space-5));
  flex: none;
  border-radius: var(--m-radius-metric);
  background: var(--m-on-command-soft);
  border: var(--m-border-width) solid var(--m-on-command-line);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.worklog-date span { font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.worklog-date strong { font-size: var(--m-font-2xl); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); font-variant-numeric: tabular-nums; }
.worklog-date em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.worklog-head p { margin: var(--m-space-2) 0 0; font-size: var(--m-font-2xs); line-height: var(--m-line); color: var(--m-command-muted); }
.pick-row { width: 100%; min-height: var(--m-space-9); display: flex; align-items: center; gap: var(--m-space-3); border: 0; background: transparent; text-align: left; padding: var(--m-space-2) 0; }
.pick-row:disabled { opacity: 0.55; }
.pick-icon { width: var(--m-space-8); height: var(--m-space-8); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); }
.pick-row .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); }
.pick-row em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.pick-row strong { font-size: var(--m-font-sm); font-weight: var(--m-weight-medium); color: var(--m-text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pick-row > .m-icon { color: var(--m-text-weak); }
.input-row { min-height: var(--m-space-9); display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-3); font-size: var(--m-font-sm); color: var(--m-text-secondary); }
.input-row.is-top { align-items: flex-start; padding: var(--m-space-1) 0; }
.input-native { border: 0; background: transparent; color: var(--m-text-primary); font-size: var(--m-font-sm); text-align: right; outline: none; font-family: inherit; min-width: 0; }
.input-native.is-number { width: calc(var(--m-space-9) * 2); font-size: var(--m-font-lg); font-weight: var(--m-weight-semibold); font-variant-numeric: tabular-nums; }
.input-native.is-area { flex: 1; text-align: left; resize: none; padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-field-bg); border: var(--m-border-width) solid var(--m-border-subtle); box-shadow: var(--m-shadow-inset); line-height: var(--m-line); }
.input-suffix { display: flex; align-items: baseline; gap: var(--m-space-1); }
.input-suffix em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.quick-chips { display: flex; gap: var(--m-space-2); padding: 0 0 var(--m-space-2); }
.quick-chips .chip { flex: 1; height: var(--m-space-7); border-radius: var(--m-radius-pill); border: var(--m-border-width) solid var(--m-border); background: var(--m-surface-muted); color: var(--m-text-tertiary); font-size: var(--m-font-2xs); }
.quick-chips .chip.on { background: var(--m-accent-soft); border-color: var(--m-accent); color: var(--m-accent-text); font-weight: var(--m-weight-semibold); }
.queue-card { padding: var(--m-space-1) var(--m-space-4); }
.queue-row { display: flex; align-items: center; gap: var(--m-space-3); padding: var(--m-space-3) 0; border-bottom: var(--m-border-width) solid var(--m-border-subtle); }
.queue-row:last-child { border-bottom: 0; }
.queue-dot { width: var(--m-space-2); height: var(--m-space-2); border-radius: 50%; background: var(--m-warning); box-shadow: 0 0 0 var(--m-space-1) var(--m-warning-soft); }
.queue-row .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); }
.queue-row strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-medium); }
.queue-row span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
</style>
