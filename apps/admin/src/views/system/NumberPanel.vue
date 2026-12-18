<template>
  <div>
    <div class="panel-head">
      <div><h3>编号规则</h3><p>单号前缀、日期段、流水长度与重置周期。修改只影响后续生成，不回溯历史单号。</p></div>
      <div class="ops">
        <el-button @click="load">刷新</el-button>
        <el-button type="primary" :disabled="!editable" @click="openCreate">新增规则</el-button>
      </div>
    </div>

    <el-table :data="rows" size="small" v-loading="loading">
      <el-table-column label="业务类型" min-width="180">
        <template #default="{ row }">
          <div>{{ BIZ_LABEL[row.bizType] ?? row.bizType }}</div>
          <div class="sub mono">{{ row.bizType }}</div>
        </template>
      </el-table-column>
      <el-table-column prop="prefix" label="前缀" width="100"><template #default="{ row }"><span class="mono">{{ row.prefix }}</span></template></el-table-column>
      <el-table-column prop="datePattern" label="日期格式" width="120" />
      <el-table-column prop="seqLength" label="流水位数" width="100" align="right" />
      <el-table-column prop="resetCycle" label="重置周期" width="110">
        <template #default="{ row }">{{ CYCLE[row.resetCycle] ?? row.resetCycle }}</template>
      </el-table-column>
      <el-table-column label="下一个单号" min-width="200"><template #default="{ row }"><b class="mono">{{ row.sample }}</b></template></el-table-column>
      <el-table-column prop="currentSeq" label="当前序号" width="100" align="right" />
      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" :disabled="!editable" @click="openEdit(row)">编辑</el-button>
          <el-button link type="warning" :disabled="!editable" @click="preview(row)">预览</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg" :title="editing ? '编辑编号规则' : '新增编号规则'" width="var(--dimension-520)">
      <el-form :model="form" label-width="var(--dimension-90)">
        <el-form-item label="业务类型" required><el-input v-model="form.bizType" :disabled="editing" placeholder="ORDER / CONTRACT / SETTLEMENT" /></el-form-item>
        <el-form-item label="前缀" required><el-input v-model="form.prefix" maxlength="12" /></el-form-item>
        <el-form-item label="日期格式"><el-input v-model="form.datePattern" placeholder="yyyyMM / yyyyMMdd / 空" /></el-form-item>
        <el-form-item label="流水位数"><el-input-number v-model="form.seqLength" :min="3" :max="10" /></el-form-item>
        <el-form-item label="重置周期">
          <el-select v-model="form.resetCycle" style="width: 100%">
            <el-option v-for="(v, k) in CYCLE" :key="k" :label="v" :value="k" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer><el-button @click="dlg = false">取消</el-button><el-button type="primary" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../../api';

const CYCLE: Record<string, string> = { NEVER: '不重置', YEAR: '按年', MONTH: '按月', DAY: '按日' };
const BIZ_LABEL: Record<string, string> = {
  ORDER: '租赁订单', ORDER_SUBMIT: '订单审批单', ORDER_CHANGE: '订单变更单',
  CONTRACT: '租赁合同', CONTRACT_AMEND: '合同补充协议', CONTRACT_TPL: '合同模板',
  SETTLEMENT: '结算单', SETTLEMENT_ADJUST: '结算调整单',
  RECEIPT: '收款单', RECEIVABLE: '应收单', INVOICE: '发票',
  DEPOSIT: '押金单', DEPOSIT_RECEIPT: '押金收款单', DEPOSIT_REFUND: '押金退款单', DEPOSIT_OFFSET: '押金抵扣单',
  EQUIPMENT: '设备台账', SITE: '项目工地', LEAD: '客户线索', CUSTOMER: '客户档案', CUSTOMER_ADMIT: '客户准入单',
  CHECK_IN: '进场验收单', CHECK_OUT: '退场验收单',
  REPAIR: '维修工单', REPAIR_REQUEST: '维修申请单', REPAIR_JUDGE: '维修定责单',
  PARTS_APPLY: '备件申请单', FUEL_APPLY: '油料申请单', DISPATCH: '调度单', SERVICE: '服务工单',
  SUPPLIER: '供应商', UPSTREAM: '上游合同', DISCOUNT_APPLY: '折扣申请单', TRANSFER_APPLY: '转办申请单',
  STAFF_APPLY: '人员入职单', CRM_IMPORT: '客户导入记录',
};
const rows = ref<any[]>([]);
const loading = ref(false);
const dlg = ref(false);
const editing = ref(false);
const editable = computed(() => store.can('system:number:update'));
const form = reactive<any>({ bizType: '', prefix: '', datePattern: 'yyyyMM', seqLength: 4, resetCycle: 'MONTH' });

async function load() {
  loading.value = true;
  try { rows.value = (await api.get('/system/number-rules')) ?? []; } finally { loading.value = false; }
}
function openCreate() { editing.value = false; Object.assign(form, { bizType: '', prefix: '', datePattern: 'yyyyMM', seqLength: 4, resetCycle: 'MONTH' }); dlg.value = true; }
function openEdit(row: any) { editing.value = true; Object.assign(form, row); dlg.value = true; }
async function save() {
  if (!form.bizType || !form.prefix) return ElMessage.warning('业务类型与前缀必填');
  if (editing.value) await api.put(`/system/number-rules/${encodeURIComponent(form.bizType)}`, form);
  else await api.post('/system/number-rules', form);
  ElMessage.success('已保存'); dlg.value = false; load();
}
function preview(row: any) {
  ElMessageBox.alert(`${row.sample}\n\n规则：${row.prefix} + ${row.datePattern || '无日期段'} + ${String(Number(row.currentSeq) + 1).padStart(Number(row.seqLength), '0')}`, '单号预览', { confirmButtonText: '知道了' });
}
onMounted(load);
</script>

<style scoped>
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); margin-bottom: var(--space-4); }
.panel-head h3 { margin: 0; font-size: var(--font-size-lg); }
.panel-head p { margin: var(--space-1) 0 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.ops { display: flex; gap: var(--space-2); }
.mono { font-family: var(--font-family-mono); }
.sub { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
</style>
