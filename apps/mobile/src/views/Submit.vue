<template>
  <div class="m-page">
    <section class="submit-head">
      <div class="m-row m-gap-3">
        <span class="submit-head-icon"><MIcon name="sparkle" :size="22" /></span>
        <div class="m-grow">
          <p class="m-eyebrow on-command">现场需求</p>
          <h1>把现场问题说清楚</h1>
        </div>
      </div>
      <p>提交后按单据类型自动进入审批流；紧急事项请同时电话联系业务员。</p>
    </section>

    <div class="m-form">
      <div class="m-field-label"><strong>单据类型</strong><span>{{ types.length }} 种可用</span></div>
      <div v-if="types.length" class="type-grid">
        <button v-for="t in types" :key="t.id" class="type-card" :class="{ on: form.typeId === t.id }" @click="pickType(t)">
          <span class="type-icon"><MIcon :name="typeIcon(t)" :size="19" /></span>
          <strong>{{ t.name }}</strong>
          <i v-if="form.typeId === t.id" class="type-check"><MIcon name="check" :size="12" :stroke-width="2.6" /></i>
        </button>
      </div>
      <div v-else class="m-empty">
        <span class="m-empty-icon"><MIcon name="file" :size="26" /></span>
        <strong>当前账号没有可发起的单据</strong>
        <span>请联系业务员或管理员确认流程发起人范围。</span>
      </div>

      <template v-if="form.typeId">
        <div class="m-field-label"><strong>需求内容</strong><span>带 * 为必填</span></div>
        <div class="m-card m-form-card">
          <label class="input-row is-top">
            <span>标题 *</span>
            <input v-model="form.title" class="input-native is-title" placeholder="一句话说明问题，如：液压泵异响需维修" />
          </label>
          <template v-for="f in fields" :key="f.code">
            <div class="m-divider"></div>
            <label v-if="f.type !== 'UPLOAD'" class="input-row is-top">
              <span>{{ f.label }}{{ f.required ? ' *' : '' }}</span>
              <textarea v-if="f.type === 'TEXTAREA'" v-model="form.data[f.code]" rows="3" class="input-native is-area" :placeholder="placeholderOf(f)" />
              <button v-else-if="f.type === 'SELECT'" type="button" class="pick-row" @click="openPicker(f)">
                <span :class="{ weak: !form.data[f.code] }">{{ displayOf(f) || `请选择${f.label}` }}</span>
                <MIcon name="arrowRight" :size="14" />
              </button>
              <input
                v-else
                v-model="form.data[f.code]"
                class="input-native"
                :type="f.type === 'NUMBER' || f.type === 'MONEY' ? 'number' : f.type === 'DATE' ? 'date' : f.type === 'DATETIME' ? 'datetime-local' : f.type === 'PHONE' ? 'tel' : 'text'"
                :placeholder="placeholderOf(f)"
              />
            </label>
          </template>
          <div class="m-divider"></div>
          <label class="input-row is-top">
            <span>补充说明</span>
            <textarea v-model="form.desc" rows="3" class="input-native is-area" placeholder="现场联系人、特殊要求或其他需要说明的情况" />
          </label>
        </div>

        <div class="m-field-label"><strong>关联订单</strong><span>选填</span></div>
        <button class="m-card order-pick" @click="openOrder">
          <span class="pick-icon"><MIcon name="orders" :size="18" /></span>
          <span class="m-grow">
            <strong>{{ orderLabel || '不关联订单' }}</strong>
            <em>{{ form.orderNo || '可直接提交，由业务员后续关联' }}</em>
          </span>
          <MIcon name="arrowRight" :size="16" />
        </button>

        <div class="flow-tip">
          <MIcon name="shield" :size="16" />
          <div>
            <strong>提交后会发生什么</strong>
            <span>单据进入「{{ form.typeName }}」流程，按流程节点逐级流转；进度可在消息中心查看。</span>
          </div>
        </div>

        <div class="m-form-actions">
          <van-button plain block @click="$router.back()">取消</van-button>
          <van-button type="primary" block :loading="loading" @click="submit">提交单据</van-button>
        </div>
      </template>
    </div>

    <van-popup v-model:show="showOrder" position="bottom" round>
      <van-picker :columns="orderColumns" title="关联订单" @cancel="showOrder = false" @confirm="pickOrder" />
    </van-popup>

    <van-popup v-model:show="pickerShow" position="bottom" round>
      <van-picker :columns="pickerColumns" :title="pickerField?.label" @cancel="pickerShow = false" @confirm="onPickerConfirm" />
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showSuccessToast, showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import { api, store } from '../api';

const route = useRoute();
const router = useRouter();
const showOrder = ref(false);
const loading = ref(false);
const types = ref<any[]>([]);
const orders = ref<any[]>([]);
const form = reactive<any>({ typeId: '', typeName: '', title: '', desc: '', orderNo: '', data: {} as Record<string, any> });
const fields = ref<any[]>([]);
const pickerField = ref<any>(null);
const pickerShow = ref(false);
const equipments = ref<any[]>([]);

const pickerColumns = computed(() => {
  const f = pickerField.value;
  if (!f) return [] as any[];
  if (f.code === 'equipmentId') return equipments.value.map((e) => ({ text: `${e.code ?? e.equipment_no} ${e.name ?? ''}`.trim(), value: String(e.id) }));
  return (f.options ?? []).map((o: any) => ({ text: typeof o === 'string' ? o : o.label, value: typeof o === 'string' ? o : o.value }));
});

function placeholderOf(f: any) {
  if (f.type === 'NUMBER') return '请输入数量';
  if (f.type === 'MONEY') return '请输入金额';
  if (f.type === 'PHONE') return '请输入手机号';
  return `请填写${f.label}`;
}

function displayOf(f: any) {
  const v = form.data[f.code];
  if (!v) return '';
  if (f.code === 'equipmentId') {
    const e = equipments.value.find((x) => String(x.id) === String(v));
    return e ? `${e.code ?? e.equipment_no} ${e.name ?? ''}`.trim() : String(v);
  }
  return String(v);
}

async function openPicker(f: any) {
  // 空选项必须给出原因，否则用户只看到一片空白的滚动选择器，以为系统坏了
  if (f.code === 'equipmentId' && !equipments.value.length) {
    return showToast('暂无在租设备可报修，请先联系业务员确认设备已进场');
  }
  pickerField.value = f;
  pickerShow.value = false;
  await nextTick();
  pickerShow.value = true;
}

async function openOrder() {
  showOrder.value = false;
  await nextTick();
  showOrder.value = true;
}

function onPickerConfirm({ selectedOptions }: any) {
  if (pickerField.value && selectedOptions[0]) form.data[pickerField.value.code] = selectedOptions[0].value;
  pickerShow.value = false;
}

const orderLabel = computed(() => {
  const o = orders.value.find((x) => x.order_no === form.orderNo);
  return o ? `${o.order_no} · ${o.project_name || o.customer_name || ''}` : '';
});
const orderColumns = computed(() => [
  { text: '不关联订单', value: '' },
  ...orders.value.map((o) => ({ text: `${o.order_no} ${o.project_name || ''}`, value: o.order_no })),
]);

function typeIcon(t: any) {
  const s = `${t.name}${t.code}`;
  if (/维修|故障|repair|fix/i.test(s)) return 'settings';
  if (/退场|退租|return/i.test(s)) return 'logout';
  if (/押金|退款|deposit/i.test(s)) return 'wallet';
  if (/服务|保养|service/i.test(s)) return 'truck';
  if (/票|invoice/i.test(s)) return 'receipt';
  return 'file';
}

function pickType(t: any) {
  form.typeId = t.id;
  form.typeName = t.name;
  form.data = {};
  fields.value = [];
  pickerField.value = null;
  pickerShow.value = false;
  if (!form.title || form.title.endsWith('：')) form.title = `${t.name}：`;
  loadForm(t.code);
}

async function loadForm(code: string) {
  try {
    const r = await api.get(`/bill-types/${code}/form`);
    fields.value = r?.fields ?? [];
  } catch {
    fields.value = [];
  }
}

function pickOrder({ selectedOptions }: any) {
  form.orderNo = selectedOptions[0]?.value || '';
  showOrder.value = false;
}

async function submit() {
  if (!form.typeId) return showToast('请选择单据类型');
  if (!form.title.trim() || form.title.trim().endsWith('：')) return showToast('请填写具体问题标题');
  const missing = fields.value.filter((f: any) => f.required && f.type !== 'UPLOAD' && (form.data[f.code] === undefined || form.data[f.code] === '' || form.data[f.code] === null));
  if (missing.length) return showToast(`请填写：${missing.map((f: any) => f.label).join('、')}`);
  loading.value = true;
  try {
    const t = types.value.find((x) => x.id === form.typeId);
    await api.post('/instances', {
      billType: t.code,
      title: form.title.trim(),
      bizNo: form.orderNo || null,
      variables: { ...form.data, desc: form.desc, orderNo: form.orderNo },
    });
    showSuccessToast('已提交，进入审批流');
    setTimeout(() => router.replace('/home'), 700);
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  const actors = store.user?.type === 'CUSTOMER'
    ? new Set<string>(['CUSTOMER', ...(store.user?.roles || [])])
    : new Set<string>(['STAFF', 'INTERNAL', ...(store.user?.roles || [])]);
  const all = await api.get('/bill-types');
  types.value = all.filter((t: any) => String(t.initiators).split(',').some((x) => actors.has(x.trim())));
  try {
    const r = await api.get('/orders?pageSize=100');
    orders.value = r.list ?? [];
  } catch { /* 订单关联为选填 */ }
  try {
    const e = await api.get('/equipments?pageSize=200');
    equipments.value = e.list ?? [];
  } catch { /* 报修设备选择为按需 */ }
  if (route.query.orderId) {
    const id = String(route.query.orderId);
    const r = await api.get(`/orders/${id}`).catch(() => null);
    if (r?.order) form.orderNo = r.order.order_no;
  }
});
</script>

<style scoped>
.submit-head {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  border-radius: var(--m-radius-card);
  background: var(--m-command-bg);
  color: var(--m-command-text);
  border: var(--m-border-width) solid var(--m-command-border);
  box-shadow: var(--m-shadow-accent);
}
.submit-head-icon { width: var(--m-space-9); height: var(--m-space-9); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-on-command-mid); border: var(--m-border-width) solid var(--m-on-command-line); }
.submit-head h1 { margin: var(--m-space-1) 0 0; font-size: var(--m-font-xl); line-height: var(--m-line-tight); color: var(--m-command-text); }
.submit-head > p { margin: var(--m-space-3) 0 0; font-size: var(--m-font-2xs); line-height: var(--m-line); color: var(--m-command-muted); }
.type-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--m-space-2); }
.type-card {
  position: relative;
  text-align: left;
  padding: var(--m-space-3);
  min-height: calc(var(--m-space-9) + var(--m-space-5));
  border-radius: var(--m-radius-metric);
  border: var(--m-border-width) solid var(--m-border);
  background: var(--m-card-gradient);
  box-shadow: var(--m-shadow-card);
  display: flex;
  flex-direction: column;
  gap: var(--m-space-1);
}
.type-card.on { border-color: var(--m-accent); box-shadow: 0 0 0 var(--m-space-0) var(--m-accent-soft), var(--m-shadow-card); }
.type-icon { width: var(--m-space-8); height: var(--m-space-8); display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); margin-bottom: var(--m-space-1); }
.type-card strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); line-height: var(--m-line-tight); }
.type-card em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-weak); letter-spacing: var(--m-space-0); }
.type-check { position: absolute; right: var(--m-space-2); top: var(--m-space-2); width: var(--m-space-5); height: var(--m-space-5); display: grid; place-items: center; border-radius: 50%; background: var(--m-accent); color: var(--m-on-accent); }
.input-row { min-height: var(--m-space-9); display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-3); font-size: var(--m-font-sm); color: var(--m-text-secondary); }
.input-row.is-top { align-items: flex-start; flex-direction: column; gap: var(--m-space-2); padding: var(--m-space-2) 0; }
.input-native { width: 100%; border: 0; background: transparent; outline: none; color: var(--m-text-primary); font-family: inherit; font-size: var(--m-font-sm); line-height: var(--m-line); }
.input-native.is-title { font-size: var(--m-font-md); font-weight: var(--m-weight-medium); }
.input-native::placeholder, .is-area::placeholder { color: var(--m-text-weak); }
.input-native.is-area { resize: none; padding: var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-field-bg); border: var(--m-border-width) solid var(--m-border-subtle); box-shadow: var(--m-shadow-inset); }
.order-pick { width: 100%; display: flex; align-items: center; gap: var(--m-space-3); text-align: left; }
.pick-icon { width: var(--m-space-8); height: var(--m-space-8); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); }
.order-pick .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); min-width: 0; }
.order-pick strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-medium); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.order-pick em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.order-pick > .m-icon { color: var(--m-text-weak); }
.pick-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); padding: var(--m-space-3) 0; background: transparent; border: 0; font-size: var(--m-font-sm); color: var(--m-text-primary); text-align: left; }
.pick-row .weak { color: var(--m-text-weak); }
.flow-tip { display: flex; gap: var(--m-space-2); margin-top: var(--m-space-4); padding: var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-info-soft); color: var(--m-info); }
.flow-tip > .m-icon { margin-top: var(--m-space-0); flex: none; }
.flow-tip div { display: flex; flex-direction: column; gap: var(--m-space-1); }
.flow-tip strong { font-size: var(--m-font-xs); font-weight: var(--m-weight-semibold); }
.flow-tip span { font-size: var(--m-font-2xs); line-height: var(--m-line); color: var(--m-text-secondary); }
</style>
