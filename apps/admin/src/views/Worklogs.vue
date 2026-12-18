<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>工时与方量</h2>
        <div class="sub">设备接口采集为主、人工填报兜底；矿山弱网支持离线补报，按设备编号幂等去重</div>
      </div>
      <el-button v-if="store.can('worklog:create')" type="primary" @click="openDialog">
        <el-icon><Plus /></el-icon>补录工时
      </el-button>
    </div>

    <div class="card">
      <div class="toolbar">
        <el-date-picker v-model="month" type="month" value-format="YYYY-MM" :clearable="false" style="width: var(--dimension-160)" @change="load" />
        <el-select v-model="orderId" placeholder="按订单筛选" clearable filterable style="width: var(--dimension-260)" @change="load">
          <el-option v-for="o in orders" :key="o.id" :label="`${o.order_no} ${o.project_name || o.customer_name || '—'}`" :value="o.id" />
        </el-select>
        <el-button @click="load">查询</el-button>
        <div class="right muted">{{ `本月共 ${total} 条记录` }}</div>
      </div>

      <div v-loading="loading" class="entity-list">
        <div v-for="row in rows" :key="row.id" class="entity-row log-row">
          <div class="er-main">
            <div class="er-title">
              <span class="mono">{{ row.log_date }}</span>
              <el-tag size="small" :type="row.source === 'IOT' ? 'success' : row.source === 'OFFLINE' ? 'warning' : 'info'" effect="plain">
                {{ { IOT: '设备接口', OFFLINE: '离线补报', MANUAL: '人工填报' }[row.source as string] }}
              </el-tag>
            </div>
            <div class="er-sub">{{ row.order_no || '未关联订单' }} · {{ row.equip_no || '未关联设备' }}<template v-if="row.stop_reason"> · 停机原因：{{ row.stop_reason }}</template></div>
          </div>
          <div class="er-meta">
            <div><span>设备</span>{{ row.equipment_name || '未关联设备' }}</div>
            <div><span>填报人</span>{{ row.submitter_name || '—' }}</div>
          </div>
          <div class="er-meta">
            <div><span>工时</span>{{ Number(row.work_hours).toFixed(1) }} h</div>
            <div><span>方量</span>{{ Number(row.volume).toFixed(0) }} m³</div>
          </div>
          <div class="er-figure">
            <span>停机</span>
            <b v-if="Number(row.stop_hours) > 0" class="danger">{{ Number(row.stop_hours).toFixed(1) }} h</b>
            <b v-else>—</b>
          </div>
          <div class="er-action">
            <el-tag size="small" :type="logTagType(row)" effect="plain">{{ logStatusText(row) }}</el-tag>
            <el-button v-if="row.status !== 'CONFIRMED' && row.status !== 'DISPUTED' && !row.company_confirmed && store.can('worklog:confirm')"
              link type="primary" @click="confirmLog(row)">确认</el-button>
            <span v-else-if="row.status !== 'CONFIRMED' && row.status !== 'DISPUTED' && row.customer_confirmed" class="muted">待客户确认</span>
          </div>
        </div>
        <el-empty v-if="!loading && !rows.length" description="暂无工时记录" :image-size="80" />
      </div>
      <el-pagination style="margin-top: var(--dimension-12); justify-content: flex-end" layout="total, prev, pager, next"
        :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
    </div>

    <el-dialog v-model="dialogVisible" title="补录工时 / 方量" width="var(--dimension-520)" append-to-body destroy-on-close>
      <el-form :model="form" label-width="var(--dimension-100)">
        <el-form-item label="订单" required>
          <el-select v-model="form.orderId" filterable style="width: 100%" @change="onOrder">
            <el-option v-for="o in orders" :key="o.id" :label="`${o.order_no} ${o.project_name || o.customer_name || '—'}`" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="设备" required>
          <el-select v-model="form.equipmentId" style="width: 100%">
            <el-option v-for="e in orderEquipments" :key="e.equipment_id" :label="`${e.equip_no} ${e.equipment_name}`" :value="e.equipment_id" />
          </el-select>
        </el-form-item>
        <el-form-item label="日期" required><el-date-picker v-model="form.logDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item>
        <el-form-item label="工时"><el-input v-model="form.workHours" placeholder="小时" /></el-form-item>
        <el-form-item label="方量"><el-input v-model="form.volume" placeholder="方" /></el-form-item>
        <el-form-item label="停机小时"><el-input v-model="form.stopHours" placeholder="小时" /></el-form-item>
        <el-form-item label="停机原因"><el-input v-model="form.stopReason" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">提交</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, store, todayLocal } from '../api';

const month = ref(new Date().toISOString().slice(0, 7));
const rows = ref<any[]>([]);
const orders = ref<any[]>([]);
const orderEquipments = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const loading = ref(false);
const saving = ref(false);
const orderId = ref('');
const dialogVisible = ref(false);
const form = reactive<any>({ logDate: todayLocal(), workHours: '12', volume: '0', stopHours: '0' });

/** 工时双方确认：公司确认 + 客户确认都到位才 CONFIRMED，未确认工时不会进入结算取数 */
function logStatusText(row: any) {
  if (row.status === 'CONFIRMED') return '已确认';
  if (row.status === 'DISPUTED') return '争议中';
  if (row.status === 'APPROVING') return '待审批';
  if (row.status === 'PENDING') return '待提交';
  if (!row.company_confirmed) return '待公司确认';
  if (!row.customer_confirmed) return '待客户确认';
  return '待确认';
}
function logTagType(row: any) {
  if (row.status === 'CONFIRMED') return 'success';
  if (row.status === 'DISPUTED') return 'danger';
  return 'warning';
}
async function confirmLog(row: any) {
  try {
    await api.post(`/worklogs/${row.id}/confirm`);
    ElMessage.success('已确认，客户确认后该工时可参与结算');
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '确认失败');
  }
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/worklogs?month=${month.value}&orderId=${orderId.value}&page=${page.value}&pageSize=${pageSize}`);
    rows.value = r.list;
    total.value = r.total;
  } finally {
    loading.value = false;
  }
}

async function onOrder(id: string) {
  orderEquipments.value = [];
  form.equipmentId = '';
  if (!id) return;
  try {
    const d = await api.get(`/orders/${id}`);
    orderEquipments.value = d.equipments ?? [];
    form.equipmentId = orderEquipments.value[0]?.equipment_id ?? '';
  } catch (e: any) {
    ElMessage.error(e?.message || '订单设备加载失败');
  }
}

function openDialog() {
  Object.assign(form, { orderId: '', equipmentId: '', logDate: todayLocal(), workHours: '12', volume: '0', stopHours: '0', stopReason: '' });
  orderEquipments.value = [];
  dialogVisible.value = true;
}

async function submit() {
  if (!form.orderId || !form.equipmentId) return ElMessage.warning('请选择订单与设备');
  if (!form.logDate) return ElMessage.warning('请选择业务日期');
  saving.value = true;
  try {
    await api.post('/worklogs', { ...form, source: 'MANUAL' });
    ElMessage.success('工时已提交，双方确认后参与结算');
    dialogVisible.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '工时提交失败，请检查订单状态、设备行状态与业务日期');
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  load();
  const r = await api.get('/orders?pageSize=100');
  orders.value = r.list.filter((o: any) => ['EXECUTING', 'TO_RETURN', 'TO_SETTLE'].includes(o.state));
});
</script>

<style scoped>
.log-row { grid-template-columns: minmax(var(--dimension-180), 1.5fr) minmax(var(--dimension-150), 1fr) minmax(var(--dimension-120), .8fr) var(--dimension-90) var(--dimension-60); }
.danger { color: var(--color-danger); }
</style>



