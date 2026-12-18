<template>
  <div class="page" v-if="c">
    <div class="page-head">
      <div>
        <div class="crumb"><span @click="$router.push('/contracts')">合同管理</span><span class="sep">/</span>合同详情</div>
        <h2>{{ c.customer_name ? `${c.customer_name}${c.type_name ? ` · ${c.type_name}` : ''}` : (c.type_name || '合同') }}</h2>
        <div class="sub">
          <span class="mono">{{ c.contract_no }}</span>
          <el-divider direction="vertical" />
          {{ c.customer_name }}
          <el-divider direction="vertical" />
          <el-tag size="small" :type="CONTRACT_STATE[c.status]?.type as any" effect="plain">{{ CONTRACT_STATE[c.status]?.label ?? c.status }}</el-tag>
          <span class="muted" style="margin-left: var(--space-2)">v{{ c.version ?? 1 }}</span>
          <el-tag v-if="!c.editable" size="small" type="info" effect="plain" style="margin-left: var(--space-2)">已锁定</el-tag>
        </div>
      </div>
      <div class="head-actions">
        <el-button v-if="c.status === 'DRAFT' && store.can('contract:sign')" type="primary" @click="sign">签署并锁定</el-button>
        <el-button v-if="c.status !== 'DRAFT' && !['TERMINATED','EXPIRED'].includes(c.status) && store.can('contract:amend:create')" @click="openAmend">新增补充协议</el-button>
        <el-button v-if="!['DRAFT','TERMINATED','EXPIRED'].includes(c.status) && store.can('contract:terminate')" type="danger" plain @click="terminate">终止合同</el-button>
        <el-button @click="$router.back()">返回</el-button>
      </div>
    </div>

    <el-alert v-if="c.status !== 'DRAFT'" type="warning" :closable="false" show-icon style="margin-bottom: var(--space-4)"
      title="已签署合同不可直接编辑；条款变更请走补充协议，签署后自动合并到主合同并递增版本。" />

    <div class="detail-layout">
      <div class="detail-main">
        <div class="card">
          <div class="section-title">合同要素</div>
          <div class="info-grid">
            <div class="k">客户</div><div class="v">{{ c.customer_name }}</div>
            <div class="k">合同类型</div><div class="v">{{ c.type_name }}</div>
            <div class="k">合同金额</div><div class="v amount">{{ money(c.amount) }}</div>
            <div class="k">押金</div><div class="v">{{ money(c.deposit_amount) }}</div>
            <div class="k">开始日期</div><div class="v">{{ c.start_date || '—' }}</div>
            <div class="k">结束日期</div><div class="v">{{ c.end_date || '—' }}</div>
            <div class="k">签署日期</div><div class="v">{{ c.sign_date || '未签署' }}</div>
            <div class="k">关联订单</div><div class="v">{{ c.order?.code ?? '未关联' }}</div>
            <div class="k">付款条款</div><div class="v full">{{ payTermText }}</div>
            <div class="k">备注</div><div class="v full">{{ c.remark || '—' }}</div>
          </div>
        </div>

        <div class="card" style="margin-top: var(--space-4)">
          <div class="section-title">类型条款字段</div>
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item v-for="f in schema" :key="f.code" :label="(f?.label ?? '')">
              <template v-if="fieldValue(f.code)">{{ fieldValue(f.code) }}<span v-if="f.unit" class="muted"> {{ (f?.unit ?? '') }}</span></template>
              <span v-else class="muted">—</span>
            </el-descriptions-item>
          </el-descriptions>
          <el-empty v-if="!schema.length" description="该合同类型未配置扩展字段" :image-size="60" />
        </div>

        <div class="card" style="margin-top: var(--space-4)">
          <div class="section-title">补充协议（{{ amendments.length }}）</div>
          <el-table :data="amendments" size="small">
            <el-table-column prop="seq" label="#" width="50" />
            <el-table-column prop="code" label="编号" width="170"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
            <el-table-column prop="title" label="标题" min-width="180" />
            <el-table-column label="金额影响" width="120" align="right"><template #default="{ row }">{{ money(row.amount_delta) }}</template></el-table-column>
            <el-table-column prop="effective_date" label="生效日" width="110"><template #default="{ row }">{{ (row.effective_date || '').slice(0,10) || '—' }}</template></el-table-column>
            <el-table-column label="状态" width="100">
              <template #default="{ row }"><el-tag size="small" :type="row.status === 'SIGNED' ? 'success' : 'warning'" effect="plain">{{ row.status === 'SIGNED' ? '已签署' : '草稿' }}</el-tag></template>
            </el-table-column>
            <el-table-column label="操作" width="90">
              <template #default="{ row }"><el-button v-if="row.status !== 'SIGNED'" link type="primary" @click="signAmend(row)">签署</el-button><span v-else class="muted">—</span></template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!amendments.length" description="暂无补充协议" :image-size="60" />
        </div>

        <div class="card" style="margin-top: var(--space-4)">
          <div class="section-title">附件</div>
          <el-table :data="files" size="small">
            <el-table-column prop="name" label="文件" min-width="240" />
            <el-table-column prop="created_at" label="上传时间" width="180" />
          </el-table>
          <el-empty v-if="!files.length" description="暂无附件" :image-size="60" />
        </div>
      </div>

      <aside class="detail-side">
        <div class="card">
          <div class="side-title">版本轨迹</div>
          <el-timeline>
            <el-timeline-item :timestamp="(c.created_at || '').slice(0,10)" type="primary">合同创建 · v1</el-timeline-item>
            <el-timeline-item v-for="a in signedAmendments" :key="a.id" :timestamp="(a.signed_at || a.effective_date || '').slice(0,10)">
              {{ a.title }}<div class="muted">金额影响 {{ money(a.amount_delta) }}</div>
            </el-timeline-item>
            <el-timeline-item v-if="c.sign_date" :timestamp="c.sign_date" type="success">签署锁定</el-timeline-item>
          </el-timeline>
        </div>
        <div class="card" style="margin-top: var(--space-4)">
          <div class="side-title">客户其他订单</div>
          <div v-for="o in customerOrders" :key="o.id" class="mini-row">
            <span class="mono">{{ o.code }}</span>
            <span class="muted">{{ ORDER_STATE[o.status]?.label ?? o.status }}</span>
          </div>
          <el-empty v-if="!customerOrders.length" description="暂无" :image-size="50" />
        </div>
      </aside>
    </div>

    <el-dialog v-model="amendVisible" title="新增补充协议" width="var(--dimension-640)">
      <el-form :model="amend" label-width="var(--dimension-100)">
        <el-form-item label="标题" required><el-input v-model="amend.title" /></el-form-item>
        <el-form-item label="生效日期"><el-date-picker v-model="amend.effectiveDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="金额调整"><el-input-number v-model="amend.amountDelta" :controls="false" style="width:100%" placeholder="正数增加，负数减少" /></el-form-item>
        <el-form-item label="变更条款">
          <div class="amend-fields">
            <div v-for="f in schema" :key="f.code" class="amend-field">
              <span>{{ (f?.label ?? '') }}</span>
              <el-input v-model="amend.fieldValues[f.code]" size="small" :placeholder="`原值：${formatValue(c.field_values?.[f.code]) || '空'}`" />
            </div>
          </div>
        </el-form-item>
        <el-form-item label="变更说明"><el-input v-model="amend.content" type="textarea" :rows="3" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="amendVisible = false">取消</el-button><el-button type="primary" @click="submitAmend">保存草稿</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, CONTRACT_STATE, money, ORDER_STATE, store } from '../api';

const route = useRoute();
const c = ref<any>(null);
const amendments = ref<any[]>([]);
const files = ref<any[]>([]);
const customerOrders = ref<any[]>([]);
const typeDef = ref<any>(null);
const amendVisible = ref(false);
const amend = reactive<any>({ fieldValues: {} });

const schema = computed<any[]>(() => typeDef.value?.fields_schema ?? []);
const signedAmendments = computed(() => amendments.value.filter((a) => a.status === 'SIGNED'));
const formatValue = (v: any) => (v === undefined || v === null || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

const payTerms = computed<any>(() => {
  const raw = c.value?.pay_terms;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch { return {}; }
});

const payTermText = computed(() => {
  const p = payTerms.value;
  if (!p || !Object.keys(p).length) return c.value?.pay_terms || '—';
  // 中英成对生成：整句是前端按结构化快照拼出来的，交给 DOM 后处理会因为全角冒号/单位混排而保留中文
  const rentType: Record<string, [string, string]> = {
    MONTH: ['月租', 'Monthly'], DAY: ['日租', 'Daily'], SHIFT: ['台班', 'Per Shift'], VOLUME: ['方量', 'Per Volume'],
  };
  const borne: Record<string, [string, string]> = {
    LESSOR: ['出租方', 'Lessor'], CUSTOMER: ['承租方', 'Lessee'], SHARED: ['按比例', 'Pro-rata'],
  };
  const rule: Record<string, [string, string]> = {
    PROPORTION: ['按停机比例减免', 'Prorated by downtime'], NONE: ['不顺延', 'No extension'], FULL: ['全额减免', 'Fully waived'],
  };
  const zh: string[] = [];
  const en: string[] = [];
  const put = (zhLabel: string, enLabel: string, value: string) => {
    zh.push(`${zhLabel}：${value}`);
    en.push(`${enLabel}: ${value}`);
  };
  if (p.rentType) {
    const v = rentType[p.rentType] ?? [p.rentType, p.rentType];
    zh.push(`租金方式：${v[0]}`);
    en.push(`Rent Mode: ${v[1]}`);
  }
  if (p.guaranteeHours != null) {
    zh.push(`保底工时：${p.guaranteeHours}h/月`);
    en.push(`Guaranteed Hours: ${p.guaranteeHours} h/month`);
  }
  if (p.guaranteeVolume != null) put('保底方量', 'Guaranteed Volume', `${p.guaranteeVolume}m³`);
  if (p.maintenanceBorne) {
    const v = borne[p.maintenanceBorne] ?? [p.maintenanceBorne, p.maintenanceBorne];
    zh.push(`保养承担：${v[0]}`);
    en.push(`Maintenance By: ${v[1]}`);
  }
  if (p.spareBorne) {
    const v = borne[p.spareBorne] ?? [p.spareBorne, p.spareBorne];
    zh.push(`备件承担：${v[0]}`);
    en.push(`Spare Parts By: ${v[1]}`);
  }
  if (p.faultRule) {
    const v = rule[p.faultRule] ?? [p.faultRule, p.faultRule];
    zh.push(`故障停机：${v[0]}`);
    en.push(`Downtime: ${v[1]}`);
  }
  if (p.taxRate != null) put('税率', 'Tax Rate', `${Math.round(Number(p.taxRate) * 100)}%`);
  if (p.depositMonths != null) {
    zh.push(`押金：${p.depositMonths} 个月`);
    en.push(`Deposit: ${p.depositMonths} month(s)`);
  }
  return (zh.join(' · ') || '—');
});

const fieldValue = (code: string) => {
  const direct = c.value?.field_values?.[code];
  if (direct !== undefined && direct !== null && direct !== '') return formatValue(direct);
  const p = payTerms.value;
  const alias: Record<string, string> = { minHours: 'guaranteeHours', minVolume: 'guaranteeVolume', maintenanceBearer: 'maintenanceBorne' };
  const key = alias[code] ?? code;
  if (p[key] !== undefined && p[key] !== null && p[key] !== '') {
    if (code === 'maintenanceBearer') return ({ LESSOR: '我方', CUSTOMER: '客户', SHARED: '按比例' } as Record<string, string>)[p[key]] ?? String(p[key]);
    if (code === 'faultRule') return ({ PROPORTION: '按停机比例减免', NONE: '不顺延', FULL: '全额减免' } as Record<string, string>)[p[key]] ?? String(p[key]);
    return String(p[key]);
  }
  return '';
};

async function load() {
  const d = await api.get(`/contracts/${route.params.id}`);
  c.value = d.contract;
  amendments.value = d.amendments ?? [];
  files.value = d.files ?? [];
  customerOrders.value = d.customerOrders ?? [];
  typeDef.value = d.typeDef;
}

async function sign() {
  await ElMessageBox.confirm('签署后合同将锁定，不能直接修改，只能通过补充协议变更。确认签署？', '签署合同', { type: 'warning' });
  await api.post(`/contracts/${c.value.id}/sign`, {});
  ElMessage.success('合同已签署锁定');
  await load();
}

function openAmend() {
  Object.assign(amend, { title: `补充协议 ${amendments.value.length + 1}`, effectiveDate: '', amountDelta: 0, fieldValues: {}, content: '' });
  amendVisible.value = true;
}

async function submitAmend() {
  if (!amend.title) return ElMessage.warning('补充协议标题必填');
  await api.post(`/contracts/${c.value.id}/amendments`, amend);
  ElMessage.success('补充协议草稿已创建');
  amendVisible.value = false;
  await load();
}

async function signAmend(row: any) {
  await ElMessageBox.confirm('签署后补充协议条款将合并进主合同，版本号 +1。确认签署？', '签署补充协议', { type: 'warning' });
  await api.post(`/contracts/amendments/${row.id}/sign`, {});
  ElMessage.success('补充协议已生效，主合同版本已升级');
  await load();
}

async function terminate() {
  const { value } = await ElMessageBox.prompt('请填写终止原因；存在在途订单时系统会拒绝。', '终止合同', { type: 'warning', inputPlaceholder: '终止原因' });
  await api.post(`/contracts/${c.value.id}/terminate`, { reason: value });
  ElMessage.success('合同已终止');
  await load();
}

onMounted(load);
</script>

<style scoped>
.crumb { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-bottom: var(--space-1); }
.crumb span:first-child { cursor: pointer; color: var(--color-primary); }
.crumb .sep { margin: 0 var(--space-2); }
.head-actions { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.detail-layout { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-4); }
.detail-main { flex: 1 1 var(--dimension-560); min-width: 0; }
.detail-side { flex: 1 1 var(--dimension-240); max-width: var(--dimension-330); min-width: var(--dimension-220); }
.section-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-primary); margin-bottom: var(--space-4); }
.info-grid { display: grid; grid-template-columns: var(--dimension-100) minmax(0, 1fr) var(--dimension-86) minmax(0, 1fr); column-gap: var(--space-4); row-gap: var(--space-3); font-size: var(--font-size-sm); }
.info-grid .k { color: var(--color-text-tertiary); }
.info-grid .v { color: var(--color-text-primary); min-width: 0; overflow-wrap: anywhere; }
.info-grid .v.full { grid-column: 2 / -1; }
.side-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-secondary); margin-bottom: var(--space-3); }
.mini-row { display: flex; justify-content: space-between; padding: var(--space-2) 0; border-bottom: var(--dimension-1) dashed var(--color-border); font-size: var(--font-size-xs); }
.amend-fields { width: 100%; display: flex; flex-direction: column; gap: var(--space-2); }
.amend-field { display: grid; grid-template-columns: var(--dimension-150) 1fr; align-items: center; gap: var(--space-2); font-size: var(--font-size-sm); }
</style>

