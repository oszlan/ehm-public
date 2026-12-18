<template>
  <div class="page" v-if="order">
    <div class="page-head">
      <div>
        <h2>{{ order.order_no }}
          <el-tag :type="ORDER_STATE[order.state]?.type as any" style="margin-left: var(--dimension-8)">{{ ORDER_STATE[order.state]?.label }}</el-tag>
        </h2>
        <div class="sub">{{ order.customer_name }} · {{ order.project_name }} · {{ '起租' }} <span class="nowrap">{{ order.start_date }}</span></div>
      </div>
      <div style="display: flex; gap: var(--dimension-8)" class="head-actions">
        <el-button v-if="canChange" @click="openChange">
          <el-icon><EditPen /></el-icon>增减设备 / 服务
        </el-button>
        <el-button v-if="['DRAFT', 'REJECTED'].includes(order.state) && (store.can('order:create') || store.can('portal:order'))" type="primary" @click="submitFlow">
          {{ order.state === 'REJECTED' ? '修改后重提' : '提交审批' }}
        </el-button>
        <el-button v-if="canTransition('TO_PAY')" type="primary" @click="openSign">登记签约</el-button>
        <el-button v-if="canCollectDeposit" @click="openDeposit">登记押金收款</el-button>
        <el-button v-if="store.can('settlement:calc')" type="primary" plain @click="openPreview">结算预演算</el-button>
        <el-button v-if="order.state === 'TO_SETTLE' && store.can('order:close')" type="success" @click="closeOrder">关单归档</el-button>
        <el-button @click="$router.back()">返回</el-button>
      </div>
    </div>

    <el-row :gutter="18">
      <el-col :xs="24" :sm="24" :md="24" :lg="16">
        <div class="card">
          <div class="info-grid">
            <div class="k">客户</div><div class="v">{{ order.customer_name }}</div>
            <div class="k">合同</div><div class="v">{{ contract?.contract_no ?? '未关联合同' }}</div>
            <div class="k">计租方式</div><div class="v">{{ RENT_TYPE[order.rent_type] }}</div>
            <div class="k">结算方式</div>
            <div class="v">
              <el-tag size="small" effect="plain" :type="order.settle_mode === 'CREDIT' ? 'warning' : 'info'">{{ SETTLE_LABEL[order.settle_mode] ?? order.settle_mode ?? '—' }}</el-tag>
              <span class="muted" style="margin-left: var(--dimension-6)">{{ settleModeHint }}</span>
            </div>
            <div class="k">业务员</div><div class="v">{{ order.sales_name }}</div>
            <div class="k">押金</div><div class="v"><span class="amount">{{ money(order.deposit_amount) }}</span> 元</div>
            <div class="k">已收押金</div>
            <div class="v">
              <span class="amount">{{ money(order.deposit_received) }}</span> 元
              <el-tag v-if="order.deposit_amount > 0 && !depositSatisfied" type="danger" size="small" effect="plain" style="margin-left: var(--dimension-6)">{{ `待收 ${money(depositOutstanding)}` }}</el-tag>
              <el-tag v-else-if="order.deposit_amount > 0" type="success" size="small" effect="plain" style="margin-left: var(--dimension-6)">已收妥</el-tag>
              <el-tag v-if="inFlightDeposit > 0" type="warning" size="small" effect="plain" style="margin-left: var(--dimension-6)">在途 {{ money(inFlightDeposit) }}</el-tag>
            </div>
            <div class="k">预付</div><div class="v"><span class="amount">{{ money(order.prepay_amount) }}</span> 元</div>
            <div class="k">矿区地址</div><div class="v full">{{ order.site_address || '-' }}</div>
          </div>
        </div>

        <div class="card" style="margin-top: var(--card-gap)">
          <el-tabs>
            <el-tab-pane :label="`设备明细（${equipments.length}）`">
              <div class="entity-list">
                <div v-for="row in equipments" :key="row.id" class="entity-row equip-line">
                  <div class="er-main">
                    <div class="er-title">{{ row.equipment_name }}</div>
                    <div class="er-sub mono">{{ row.equip_no }}</div>
                  </div>
                  <div class="er-meta">
                    <div><span>单价</span><b class="amount">{{ money(row.unit_price) }}</b>{{ rentUnit(row.price_unit) }}</div>
                    <div><span>{{ '起租' }}</span>{{ String(row.start_date || '—').slice(0, 10) }}</div>
                  </div>
                  <div class="er-meta">
                    <div><span>退场</span>{{ row.end_date ? String(row.end_date).slice(0, 10) : '—' }}</div>
                  </div>
                  <div class="er-figure">
                    <el-tag size="small" effect="plain">{{ rowStateLabel(row) }}</el-tag>
                    <div class="line-actions">
                      <el-button v-if="canAcceptIn(row)" link type="primary" @click="openAccept('IN', row)">进场验收</el-button>
                      <el-button v-if="canAcceptOut(row)" link type="warning" @click="openAccept('OUT', row)">退场验收</el-button>
                      <el-button v-if="canEditItems" link type="danger" @click="removeItem(row)">移除</el-button>
                    </div>
                  </div>
                </div>
                <el-empty v-if="!equipments.length" description="本单暂无设备" :image-size="70" />
              </div>
              <div v-if="canEditItems" class="item-add">
                <el-select v-model="newItem.equipmentId" filterable placeholder="选择闲置设备" style="width: var(--dimension-260)">
                  <el-option v-for="e in idleEquipments" :key="e.id" :label="`${e.equip_no} ${e.equipment_name}`" :value="e.id" />
                </el-select>
                <el-input v-model="newItem.unitPrice" placeholder="月租单价（元）" style="width: var(--dimension-160)" />
                <el-input v-model="newItem.depositAmount" placeholder="押金（元，可空）" style="width: var(--dimension-140)" />
                <el-button type="primary" :loading="itemSaving" @click="addItem">添加设备</el-button>
                <span class="muted">客户自助提单生成的草稿需补齐设备与单价后才能提交审批</span>
              </div>
              <div class="muted" style="margin-top: var(--dimension-8)">一单多设备按行结算：每台设备独立计价，结算单逐行展开，财务可逐行调整。</div>
            </el-tab-pane>

            <el-tab-pane :label="`附加服务（${services.length}）`">
              <el-table :data="services" size="small">
                <el-table-column label="服务项" min-width="160">
                  <template #default="{ row }">{{ SERVICE[row.service_type] ?? row.service_type }}</template>
                </el-table-column>
                <el-table-column label="单价" width="120" align="right"><template #default="{ row }">{{ money(row.price) }}</template></el-table-column>
                <el-table-column prop="qty" label="数量" width="90" align="right" />
                <el-table-column label="小计" width="130" align="right"><template #default="{ row }"><span class="amount">{{ money(Number(row.price) * Number(row.qty)) }}</span></template></el-table-column>
              </el-table>
              <el-empty v-if="!services.length" description="本单未勾选附加服务" :image-size="70" />
            </el-tab-pane>

            <el-tab-pane :label="`变更单（${changes.length}）`">
              <el-table :data="changes" size="small">
                <el-table-column prop="code" label="变更单号" width="170"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
                <el-table-column label="变更内容" min-width="240">
                  <template #default="{ row }">
                    <span v-if="changeSummary(row)">{{ changeSummary(row) }}</span>
                    <span v-else class="muted">—</span>
                  </template>
                </el-table-column>
                <el-table-column label="金额增减" width="130" align="right"><template #default="{ row }"><span :class="Number(row.amount_delta) < 0 ? 'danger' : 'pos'">{{ money(row.amount_delta ?? 0) }}</span></template></el-table-column>
                <el-table-column prop="reason" label="原因" min-width="150" show-overflow-tooltip />
                <el-table-column label="生效日" width="110"><template #default="{ row }">{{ (row.effective_date || '').slice(0,10) }}</template></el-table-column>
                <el-table-column label="状态" width="100">
                  <template #default="{ row }"><el-tag size="small" :type="row.status === 'APPROVED' ? 'success' : row.status === 'CANCELLED' ? 'info' : 'warning'" effect="plain">{{ { APPROVING: '审批中', APPROVED: '已生效', CANCELLED: '已撤回' }[row.status as string] ?? row.status }}</el-tag></template>
                </el-table-column>
                <el-table-column label="操作" width="80">
                  <template #default="{ row }"><el-button v-if="row.status === 'APPROVING'" link type="danger" @click="cancelChange(row)">撤回</el-button><span v-else class="muted">—</span></template>
                </el-table-column>
              </el-table>
              <el-empty v-if="!changes.length" description="暂无变更记录" :image-size="60" />
            </el-tab-pane>

            <el-tab-pane :label="'合同条款快照'">
              <div v-if="contract">
                <div class="detail-grid" style="margin-bottom: var(--dimension-12)">
                  <div class="k">合同编号</div><div class="v">{{ contract.contract_no }}</div>
                  <div class="k">合同期</div><div class="v">{{ contract.start_date }} ~ {{ contract.end_date }}</div>
                  <div class="k">保底工时/月</div><div class="v">{{ contract.guarantee_hours }} 小时</div>
                  <div class="k">保底方量/月</div><div class="v">{{ contract.guarantee_volume }} 方</div>
                  <div class="k">维修承担</div><div class="v">{{ contract.maintenance_borne === 'LESSOR' ? '我方包断' : '客户承担' }}</div>
                  <div class="k">备件承担</div><div class="v">{{ contract.spare_borne === 'CUSTOMER' ? '客户承担' : '我方承担' }}</div>
                  <div class="k">故障处理</div><div class="v">{{ contract.fault_rule === 'PROPORTION' ? '按日折算免责' : '当期不计租' }}</div>
                  <div class="k">税率</div><div class="v">{{ (Number(contract.tax_rate) * 100).toFixed(0) }}%</div>
                </div>
                <el-descriptions :column="1" border size="small">
                  <el-descriptions-item v-for="(v, k) in clauses" :key="k" :label="String(k)">{{ v }}</el-descriptions-item>
                </el-descriptions>
                <div class="muted" style="margin-top: var(--dimension-8)">条款在订单签约时冻结为快照，后续计算只读快照，不回查合同模板。</div>
              </div>
              <el-empty v-else description="未关联合同" :image-size="70" />
            </el-tab-pane>

            <el-tab-pane :label="'执行与结算'">
              <el-table :data="worklogSummary" size="small" style="margin-bottom: var(--dimension-14)">
                <el-table-column prop="month" label="月份" width="110" />
                <el-table-column prop="hours" label="确认工时" width="120" align="right" />
                <el-table-column prop="volume" label="方量" width="120" align="right" />
                <el-table-column prop="stop_days" label="停机天数" width="110" align="right" />
              </el-table>
              <el-table :data="settlements" size="small">
                <el-table-column prop="settle_no" label="结算单号" width="150" />
                <el-table-column label="期间" min-width="180"><template #default="{ row }">{{ row.period_start }} ~ {{ row.period_end }}</template></el-table-column>
                <el-table-column label="含税金额" width="140" align="right"><template #default="{ row }"><span class="amount">{{ money(row.total_amount) }}</span></template></el-table-column>
                <el-table-column label="状态" width="100">
                  <template #default="{ row }"><el-tag size="small">{{ row.state }}</el-tag></template>
                </el-table-column>
                <el-table-column label="操作" width="90">
                  <template #default="{ row }"><el-link type="primary" @click="$router.push('/settlements')">复核</el-link></template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
            <el-tab-pane :label="`验收与押金（${acceptances.length + deposits.length}）`">
              <div class="section-title">进退场验收记录</div>
              <el-table :data="acceptances" size="small">
                <el-table-column label="类型" width="90">
                  <template #default="{ row }"><el-tag size="small" :type="row.accept_type === 'IN' ? 'success' : 'warning'" effect="plain">{{ row.accept_type === 'IN' ? '进场' : '退场' }}</el-tag></template>
                </el-table-column>
                <el-table-column label="设备" min-width="200">
                  <template #default="{ row }">{{ equipmentName(row.order_equipment_id) }}</template>
                </el-table-column>
                <el-table-column label="验收时间" width="160"><template #default="{ row }">{{ row.accept_at || '—' }}</template></el-table-column>
                <el-table-column prop="checker_name" label="验收人" width="110" />
                <el-table-column label="小时表 / 油量" width="140">
                  <template #default="{ row }">{{ row.hour_meter ?? '—' }} <span class="muted">/</span> {{ row.fuel_level ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="结果" width="90">
                  <template #default="{ row }"><el-tag size="small" :type="row.result === 'PASS' ? 'success' : 'danger'" effect="plain">{{ row.result === 'PASS' ? '合格' : '不合格' }}</el-tag></template>
                </el-table-column>
                <el-table-column label="审批单" width="150">
                  <template #default="{ row }">
                    <span class="mono">{{ row.bill_no ?? '—' }}</span>
                    <div class="muted">{{ BILL_STATE[row.bill_state as string] ?? row.bill_state ?? '' }}</div>
                  </template>
                </el-table-column>
                <el-table-column prop="remark" label="备注" min-width="140" show-overflow-tooltip />
              </el-table>
              <el-empty v-if="!acceptances.length" description="暂无验收记录" :image-size="60" />

              <div class="section-title" style="margin-top: var(--space-5)">押金流水 <span class="muted">收款登记后进入押金收款审批，财务确认后计入已收押金</span></div>
              <el-table :data="deposits" size="small">
                <el-table-column prop="code" label="押金单号" width="170"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
                <el-table-column label="方向" width="80"><template #default="{ row }">{{ row.direction === 'IN' ? '收取' : '退还' }}</template></el-table-column>
                <el-table-column label="金额" width="120" align="right"><template #default="{ row }"><span class="amount">{{ money(row.amount) }}</span></template></el-table-column>
                <el-table-column label="可用余额" width="120" align="right"><template #default="{ row }">{{ money(row.available) }}</template></el-table-column>
                <el-table-column label="收款方式" width="110"><template #default="{ row }">{{ PAY_METHOD[row.pay_method as string] ?? row.pay_method ?? '—' }}</template></el-table-column>
                <el-table-column label="收款日期" width="120"><template #default="{ row }">{{ row.pay_at || '—' }}</template></el-table-column>
                <el-table-column label="状态" width="100">
                  <template #default="{ row }"><el-tag size="small" :type="DEPOSIT_TAG[row.status as string] as any" effect="plain">{{ DEPOSIT_STATE[row.status as string] ?? row.status }}</el-tag></template>
                </el-table-column>
                <el-table-column label="操作" width="100">
                  <template #default="{ row }">
                    <el-button v-if="row.direction === 'IN' && row.status === 'RECEIVED' && store.can('finance:deposit:refund')" link type="danger" @click="refund(row)">退款</el-button>
                    <span v-else class="muted">—</span>
                  </template>
                </el-table-column>
              </el-table>
              <el-empty v-if="!deposits.length" description="暂无押金记录" :image-size="60" />
            </el-tab-pane>
          </el-tabs>
        </div>
      </el-col>

      <el-col :xs="24" :sm="24" :md="24" :lg="8">
        <div class="card">
          <div style="font-size: var(--dimension-14); color: var(--color-text-secondary); margin-bottom: var(--dimension-12)">订单状态流转</div>
          <el-steps direction="vertical" :active="stepActive" finish-status="success" style="height: var(--dimension-300)">
            <el-step title="草稿" description="业务员或客户提单" />
            <el-step title="审批中" description="按流程引擎节点流转，支持会签" />
            <el-step title="待签约 / 待付款" description="合同签署、押金与预付到账" />
            <el-step title="执行中" description="工时 / 方量按日采集，支持离线补报" />
            <el-step title="待结算 / 已结算" description="预演算 → 财务复核 → 生成应收" />
          </el-steps>
        </div>
      </el-col>
    </el-row>

    <!-- 签约登记 -->
    <el-dialog v-model="signVisible" title="登记签约" width="var(--dimension-520)">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        :title="signDepositHint" />
      <el-form label-width="var(--dimension-90)">
        <el-form-item label="签约日期"><el-date-picker v-model="signForm.signDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item>
        <el-form-item v-if="signNoDeposit" label="免押确认">
          <el-checkbox v-model="signForm.noDepositConfirmed">本单免收押金（客户资信或内部审批已确认）</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="signVisible = false">取消</el-button>
        <el-button type="primary" :loading="signSaving" @click="submitSign">确认签约</el-button>
      </template>
    </el-dialog>

    <!-- 进退场验收 -->
    <el-dialog v-model="acceptVisible" :title="acceptForm.acceptType === 'IN' ? '设备进场验收' : '设备退场验收'" width="var(--dimension-620)">
      <el-alert :type="acceptForm.acceptType === 'IN' ? 'info' : 'warning'" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        :title="acceptForm.acceptType === 'IN'
          ? '提交后进入项目部验收 → 客户确认流程，全部通过后设备转为在租、订单进入执行中。'
          : '提交后进入项目部验收 → 财务核对扣款流程，全部通过后设备释放为闲置、订单进入待结算。'" />
      <el-form :model="acceptForm" label-width="var(--dimension-100)">
        <div class="form-row">
          <el-form-item label="设备"><el-input :model-value="acceptEquipLabel" disabled style="width: var(--dimension-240)" /></el-form-item>
          <el-form-item label="验收时间"><el-date-picker v-model="acceptForm.acceptAt" type="datetime" value-format="YYYY-MM-DD HH:mm:ss" style="width: var(--dimension-200)" /></el-form-item>
        </div>
        <div class="form-row">
          <el-form-item label="小时表读数"><el-input v-model="acceptForm.hourMeter" placeholder="如 1234.5" style="width: var(--dimension-150)" /></el-form-item>
          <el-form-item label="油量"><el-input v-model="acceptForm.fuelLevel" placeholder="如 80" style="width: var(--dimension-120)" /></el-form-item>
          <el-form-item label="验收结论">
            <el-radio-group v-model="acceptForm.result">
              <el-radio value="PASS">合格</el-radio>
              <el-radio value="FAIL">不合格</el-radio>
            </el-radio-group>
          </el-form-item>
        </div>
        <el-form-item v-if="acceptForm.result === 'FAIL'" label="问题描述">
          <el-input v-model="acceptForm.issueDesc" type="textarea" :rows="2" placeholder="不合格时必须写明具体问题，审批通过后设备保持原状态" />
        </el-form-item>
        <el-form-item v-if="acceptForm.result === 'PASS'" label="现场照片" required>
          <div style="width: 100%">
            <div class="evi-row">
              <input ref="photoInput" type="file" accept="image/*" multiple style="display: none" @change="onAcceptPhotos" />
              <el-button size="small" :loading="acceptUploading" @click="photoInput?.click()">上传现场照片</el-button>
              <span class="evi-tip">合格必传，1–20 张（车况、仪表、油量、铭牌各一张）</span>
            </div>
            <div v-if="acceptPhotos.length" class="evi-list">
              <el-tag v-for="(p, i) in acceptPhotos" :key="p.id" closable size="small" @close="removeAcceptPhoto(i)">{{ p.name }}</el-tag>
            </div>
          </div>
        </el-form-item>
        <el-form-item v-if="acceptForm.result === 'PASS'" label="复核签名" required>
          <div style="width: 100%">
            <div class="evi-row">
              <input ref="signInput" type="file" accept="image/*" style="display: none" @change="onAcceptSign" />
              <el-button size="small" :loading="acceptUploading" @click="signInput?.click()">上传签名图</el-button>
              <span class="evi-tip">客户或内部复核人签字的照片/截图，合格必传</span>
            </div>
            <div v-if="acceptSign" class="evi-list">
              <el-tag closable size="small" @close="acceptSign = null">{{ acceptSign.name }}</el-tag>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="备注"><el-input v-model="acceptForm.remark" type="textarea" :rows="2" placeholder="现场补充说明（可选）" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="acceptVisible = false">取消</el-button>
        <el-button type="primary" :loading="acceptSaving" @click="submitAccept">提交验收审批</el-button>
      </template>
    </el-dialog>

    <!-- 押金收款登记 -->
    <el-dialog v-model="depositVisible" title="登记押金收款" width="var(--dimension-520)">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        :title="`合同约定押金 ${money(order?.deposit_amount ?? 0)} 元，已收 ${money(order?.deposit_received ?? 0)} 元；本次可登记 ${money(depositOutstanding)} 元，提交后由财务确认。`" />
      <el-form label-width="var(--dimension-90)">
        <el-form-item label="收款金额">
          <el-input-number v-model="depositForm.amount" :min="0" :max="depositOutstanding" :precision="2" :controls="false" style="width: var(--dimension-180)" />
        </el-form-item>
        <div class="form-row">
          <el-form-item label="收款方式">
            <el-select v-model="depositForm.payMethod" style="width: var(--dimension-140)">
              <el-option v-for="(v, k) in PAY_METHOD" :key="k" :label="v" :value="k" />
            </el-select>
          </el-form-item>
          <el-form-item label="收款日期"><el-date-picker v-model="depositForm.payAt" type="date" value-format="YYYY-MM-DD" style="width: var(--dimension-150)" /></el-form-item>
        </div>
        <el-form-item label="备注"><el-input v-model="depositForm.remark" type="textarea" :rows="2" placeholder="如：转账凭证号 / 客户现场缴纳" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="depositVisible = false">取消</el-button>
        <el-button type="primary" :loading="depositSaving" @click="submitDeposit">提交收款审批</el-button>
      </template>
    </el-dialog>

    <!-- 订单变更：增减设备 / 附加服务 -->
    <el-drawer v-model="changeVisible" title="订单变更申请" size="70%">
      <el-alert type="warning" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        title="变更不会直接改订单，先生成变更单走审批；通过后设备与服务才落单。同一订单同时只能有一张在途变更单。" />
      <el-form :model="changeForm" label-width="var(--dimension-100)">
        <div class="form-row">
          <el-form-item label="变更类型">
            <el-select v-model="changeForm.changeType" style="width: var(--dimension-200)">
              <el-option label="增派设备" value="ADD_EQUIPMENT" /><el-option label="减派设备" value="REMOVE_EQUIPMENT" />
              <el-option label="增减服务" value="ADDON" /><el-option label="综合变更" value="OTHER" />
            </el-select>
          </el-form-item>
          <el-form-item label="生效日期"><el-date-picker v-model="changeForm.effectiveDate" type="date" value-format="YYYY-MM-DD" style="width: var(--dimension-180)" /></el-form-item>
          <el-form-item label="金额增减">
            <el-input-number v-model="changeForm.amountDelta" :controls="false" :precision="2" style="width: var(--dimension-150)" />
          </el-form-item>
          <el-form-item label="变更原因" class="grow"><el-input v-model="changeForm.reason" placeholder="如：矿区新增台班、客户退回一台挖机" /></el-form-item>
        </div>
        <!-- 说明文字单独成行：跟在输入框后面时英文过长会把整行挤到横向溢出 -->
        <div class="form-note muted">正数增加、负数减少，仅调整订单预估总额</div>
      </el-form>

      <div class="change-section">
        <div class="section-title">当前设备 <span class="muted">勾选要减派的设备；已产生工时的在租设备请走退场验收</span></div>
        <el-table :data="equipments" size="small">
          <el-table-column width="50"><template #default="{ row }"><el-checkbox v-model="removeChecked" :value="String(row.id)" /></template></el-table-column>
          <el-table-column label="设备" min-width="220"><template #default="{ row }"><span>{{ row.equipment_name }}</span> <span class="mono muted">{{ row.equip_no }}</span></template></el-table-column>
          <el-table-column label="状态" width="100"><template #default="{ row }">{{ { PENDING: '待进场', IN_USE: '在租', RENTING: '在租', RETURNED: '已退场', RETURNING: '退场中' }[row.status as string] ?? row.status }}</template></el-table-column>
          <el-table-column label="单价" width="130" align="right"><template #default="{ row }">{{ money(row.unit_price) }}</template></el-table-column>
          <el-table-column label="起租" :width="110"><template #default="{ row }">{{ String(row.start_date || '').slice(0,10) }}</template></el-table-column>
        </el-table>
      </div>

      <div class="change-section">
        <div class="section-title">增派设备 <span class="muted">仅展示当前空闲设备；单价按本单合同口径填写</span></div>
        <div v-for="(row, i) in changeForm.addEquipments" :key="i" class="line-editor">
          <el-select v-model="row.equipmentId" filterable placeholder="选择设备" style="flex: 1.5">
            <el-option v-for="e in availableEquipments" :key="e.id" :label="`${e.equip_no} ${e.name}`" :value="String(e.id)" />
          </el-select>
          <el-select v-model="row.rentType" style="width: var(--dimension-110)">
            <el-option v-for="(v, k) in RENT_TYPE" :key="k" :label="v" :value="k" />
          </el-select>
          <el-input-number v-model="row.unitPrice" :min="0" :controls="false" placeholder="单价" style="width: var(--dimension-130)" />
          <el-date-picker v-model="row.startDate" type="date" value-format="YYYY-MM-DD" placeholder="起租日" style="width: var(--dimension-140)" />
          <el-button link type="danger" @click="changeForm.addEquipments.splice(i, 1)">删除</el-button>
        </div>
        <el-button plain size="small" @click="addEquipmentRow">+ 添加设备</el-button>
      </div>

      <div class="change-section">
        <div class="section-title">现有附加服务 <span class="muted">可调整数量/单价，或勾选移除</span></div>
        <el-table :data="services" size="small">
          <el-table-column width="50"><template #default="{ row }"><el-checkbox v-model="removeAddonChecked" :value="String(row.id)" /></template></el-table-column>
          <el-table-column label="服务" min-width="150"><template #default="{ row }">{{ SERVICE[row.service_type] ?? row.service_type }}</template></el-table-column>
          <el-table-column label="单价" width="140"><template #default="{ row }"><el-input-number v-model="row.price" :min="0" :controls="false" size="small" style="width:100%" /></template></el-table-column>
          <el-table-column label="数量" width="120"><template #default="{ row }"><el-input-number v-model="row.qty" :min="0" :controls="false" size="small" style="width:100%" /></template></el-table-column>
        </el-table>
      </div>

      <div class="change-section">
        <div class="section-title">新增附加服务</div>
        <div v-for="(row, i) in changeForm.addAddons" :key="i" class="line-editor">
          <el-select v-model="row.addonType" style="width: var(--dimension-150)">
            <el-option v-for="(v, k) in SERVICE" :key="k" :label="v" :value="k" />
          </el-select>
          <el-input v-model="row.name" placeholder="服务名称" style="flex: 1" />
          <el-input-number v-model="row.unitPrice" :min="0" :controls="false" placeholder="单价" style="width: var(--dimension-130)" />
          <el-input-number v-model="row.quantity" :min="1" :controls="false" placeholder="数量" style="width: var(--dimension-100)" />
          <el-button link type="danger" @click="changeForm.addAddons.splice(i, 1)">删除</el-button>
        </div>
        <el-button plain size="small" @click="addAddonRow">+ 添加服务</el-button>
      </div>

      <template #footer>
        <el-button @click="changeVisible = false">取消</el-button>
        <el-button type="primary" :loading="changeSaving" @click="submitChange">提交变更审批</el-button>
      </template>
    </el-drawer>

    <!-- 结算预演算 -->
    <el-drawer v-model="previewVisible" title="结算预演算" size="var(--dimension-860)">
      <div class="toolbar">
        <el-date-picker v-model="period" type="monthrange" value-format="YYYY-MM-DD" start-placeholder="开始" end-placeholder="结束" style="width: var(--dimension-280)" />
        <el-button type="primary" :loading="calcLoading" @click="runPreview">开始试算</el-button>
        <div class="right muted">计算链路：租金 → 停机免责 → 保底与超出 → 附加服务 → 扣减 → 税额</div>
      </div>

      <template v-if="preview">
        <el-table :data="preview.lines" size="small" border max-height="440">
          <el-table-column type="index" width="46" />
          <el-table-column prop="itemName" label="项目" width="150" />
          <el-table-column prop="calcDesc" label="计算过程" min-width="300" show-overflow-tooltip />
          <el-table-column label="数量" width="90" align="right"><template #default="{ row }">{{ row.inputQty ?? '-' }}</template></el-table-column>
          <el-table-column label="单价" width="100" align="right"><template #default="{ row }">{{ row.unitPrice ?? '-' }}</template></el-table-column>
          <el-table-column label="系统金额" width="130" align="right">
            <template #default="{ row }"><span class="amount" :class="{ neg: Number(row.systemAmount) < 0 }">{{ money(row.systemAmount) }}</span></template>
          </el-table-column>
        </el-table>

        <div class="sum-bar">
          <div><span class="muted">小计</span><b>{{ money(preview.subtotal) }}</b></div>
          <div><span class="muted">税额（9%）</span><b>{{ money(preview.taxAmount) }}</b></div>
          <div><span class="muted">不含税</span><b>{{ money(preview.netAmount) }}</b></div>
          <div class="grand"><span>价税合计</span><b>{{ money(preview.totalAmount) }}</b></div>
        </div>

        <div style="margin-top: var(--dimension-16); display: flex; gap: var(--dimension-10)">
          <el-popconfirm title="确认按此结果生成结算单（草稿）？" @confirm="createSettlement">
            <template #reference><el-button type="primary">生成结算单</el-button></template>
          </el-popconfirm>
          <span class="muted">生成后由财务在「结算复核」中调整与复核；调整幅度超 5% 且超 5000 元将触发二次审批。</span>
        </div>
      </template>
      <el-empty v-else description="选择结算期间后开始试算" />
    </el-drawer>
  </div>
  <div class="page" v-else-if="loadError">
    <el-result icon="warning" title="无法打开该订单" :sub-title="loadError">
      <template #extra>
        <el-button @click="backToList">返回订单列表</el-button>
      </template>
    </el-result>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, money, ORDER_STATE, store } from '../api';

const route = useRoute();
const router = useRouter();
const order = ref<any>(null);
/** 加载失败/无权限时的提示文案（避免整页空白） */
const loadError = ref('');
function backToList() { router.push('/orders'); }
const equipments = ref<any[]>([]);
const services = ref<any[]>([]);
const contract = ref<any>(null);
const settlements = ref<any[]>([]);
const worklogSummary = ref<any[]>([]);
const changes = ref<any[]>([]);
const acceptances = ref<any[]>([]);
const deposits = ref<any[]>([]);
const signVisible = ref(false);
const signSaving = ref(false);
const signForm = reactive<any>({ signDate: new Date().toISOString().slice(0, 10), noDepositConfirmed: false });
const signNoDeposit = computed(() => Number(order.value?.deposit_amount ?? 0) <= 0);
/** 订单级结算方式（D-370）：赊销占授信，预付/现结不占额度 */
const SETTLE_LABEL: Record<string, string> = { CREDIT: '赊销', PREPAY: '预付', CASH: '现结' };
const settleModeHint = computed(() => {
  switch (order.value?.settle_mode) {
    case 'CREDIT': return '占用客户授信额度，下单与提交均做敞口校验';
    case 'CASH': return '按结算单当期结清，不占用授信额度';
    default: return '先款后租，不占用授信额度';
  }
});
const signDepositHint = computed(() => {
  const required = Number(order.value?.deposit_amount ?? 0);
  const received = Number(order.value?.deposit_received ?? 0);
  if (required <= 0) return '本单押金为 0：签约后不会生成押金收款单，设备可直接安排进场。如客户应有押金，请先取消签约并修改订单押金。';
  if (received < required) return `签约后订单进入「待付款」，系统按条款快照生成合同，并生成押金收款单（应收 ${required.toFixed(2)} 元，已收 ${received.toFixed(2)} 元）；押金收妥后方可办理进场验收。`;
  return '押金已收妥，签约后可直接办理进场验收。';
});
const acceptVisible = ref(false);
const acceptSaving = ref(false);
const acceptUploading = ref(false);
const acceptPhotos = ref<Array<{ id: string; name: string }>>([]);
const acceptSign = ref<{ id: string; name: string } | null>(null);
const photoInput = ref<HTMLInputElement>();
const signInput = ref<HTMLInputElement>();
const acceptForm = reactive<any>({ acceptType: 'IN', orderEquipmentId: '', acceptAt: '', hourMeter: '', fuelLevel: '', result: 'PASS', issueDesc: '', remark: '' });
const acceptEquipLabel = ref('');
const depositVisible = ref(false);
const depositSaving = ref(false);
const depositForm = reactive<any>({ amount: 0, payMethod: 'TRANSFER', payAt: new Date().toISOString().slice(0, 10), remark: '' });
const changeVisible = ref(false);
const changeSaving = ref(false);
const availableEquipments = ref<any[]>([]);
const removeChecked = ref<string[]>([]);
const removeAddonChecked = ref<string[]>([]);
const changeForm = reactive<any>({ changeType: 'ADD_EQUIPMENT', effectiveDate: '', reason: '', amountDelta: 0, addEquipments: [], addAddons: [] });
const previewVisible = ref(false);
const preview = ref<any>(null);
// 草稿补设备：客户自助提单生成的空草稿，由业务员补齐设备与单价
const canEditItems = computed(() => ['DRAFT', 'REJECTED'].includes(order.value?.state) && store.can('order:update'));
const idleEquipments = ref<any[]>([]);
const itemSaving = ref(false);
const newItem = reactive<any>({ equipmentId: '', unitPrice: '', depositAmount: '' });

async function loadIdleEquipments() {
  if (idleEquipments.value.length) return;
  const r = await api.get('/equipments?pageSize=200&status=IDLE').catch(() => ({ list: [] }));
  idleEquipments.value = r.list ?? [];
}

async function addItem() {
  if (!newItem.equipmentId) return ElMessage.warning('请选择设备');
  if (!newItem.unitPrice) return ElMessage.warning('请填写设备单价');
  itemSaving.value = true;
  try {
    await api.post(`/orders/${route.params.id}/items`, { equipmentId: newItem.equipmentId, unitPrice: newItem.unitPrice, depositAmount: newItem.depositAmount || undefined });
    // 押金按业务员填写值写回订单，签约后按此收款；留空则沿用订单原押金
    if (newItem.depositAmount !== '' && newItem.depositAmount !== null && newItem.depositAmount !== undefined) {
      await api.put(`/orders/${route.params.id}`, { depositAmount: String(newItem.depositAmount) });
    }
    ElMessage.success('设备已加入订单');
    newItem.equipmentId = '';
    newItem.unitPrice = '';
    newItem.depositAmount = '';
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '添加设备失败');
  } finally {
    itemSaving.value = false;
  }
}

async function removeItem(row: any) {
  try {
    await ElMessageBox.confirm(`确认从订单移除设备 ${row.equip_no}？`, '移除设备', { type: 'warning' });
    await api.delete(`/orders/${route.params.id}/items/${row.id}`);
    ElMessage.success('设备已移除');
    await load();
  } catch (e: any) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}
const calcLoading = ref(false);
const period = ref<[string, string]>([`${new Date().toISOString().slice(0, 7)}-01`, new Date().toISOString().slice(0, 10)]);

const RENT_TYPE: Record<string, string> = { YEAR: '按年', MONTH: '按月', DAY: '按天', SHIFT: '按台班', HOUR: '按工时', VOLUME: '按方量', TON_KM: '按吨公里' };
// 设备行里的单价后缀位置很窄，英文用短单位（/mo、/day），否则会被列宽截成 "/ M…"
const RENT_UNIT_SHORT: Record<string, string> = { YEAR: 'yr', MONTH: 'mo', DAY: 'day', SHIFT: 'shift', HOUR: 'hr', VOLUME: 'm³', TON_KM: 't·km' };
const rentUnit = (code: string) => (` / ${RENT_TYPE[code] ?? code}`);
const SERVICE: Record<string, string> = { OPERATOR: '操作手服务', SPARE: '备品备件', FUEL: '代加油', TRANSPORT: '进退场运输', MAINT: '包干维保' };
const BILL_STATE: Record<string, string> = { DRAFT: '草稿', SUBMITTED: '已提交', APPROVING: '审批中', APPROVED: '已通过', REJECTED: '已驳回', CANCELLED: '已作废', COMPLETED: '已完成' };
const DEPOSIT_STATE: Record<string, string> = { PENDING: '待审批', APPROVING: '审批中', RECEIVED: '已收妥', REFUNDING: '退款中', REFUNDED: '已退清', OFFSET: '已抵扣', REJECTED: '已驳回' };
const DEPOSIT_TAG: Record<string, string> = { PENDING: 'warning', APPROVING: 'warning', RECEIVED: 'success', REFUNDING: 'warning', REFUNDED: 'info', OFFSET: 'info', REJECTED: 'danger' };
const PAY_METHOD: Record<string, string> = { TRANSFER: '银行转账', CASH: '现金', CHECK: '支票', ACCEPTANCE: '承兑', DEPOSIT_OFFSET: '押金抵扣' };

const clauses = computed(() => {
  try { return JSON.parse(contract.value?.clause_json ?? '{}'); } catch { return {}; }
});

const stepActive = computed(() => {
  const map: Record<string, number> = { DRAFT: 0, APPROVING: 1, TO_SIGN: 2, TO_PAY: 2, EXECUTING: 3, TO_RETURN: 3, TO_SETTLE: 4, SETTLED: 5, ARCHIVED: 5 };
  return map[order.value?.state] ?? 0;
});

function canTransition(to: string) {
  const stateMap: Record<string, string> = {
    TO_SIGN: 'APPROVING', TO_PAY: 'TO_SIGN', EXECUTING: 'TO_PAY', TO_RETURN: 'EXECUTING', TO_SETTLE: 'TO_RETURN',
  };
  // 按钮可见权限必须与后端接口权限一致，不能仅凭订单创建权显示签约/验收操作。
  const permMap: Record<string, string[]> = {
    TO_SIGN: ['bill:handle'],
    TO_PAY: ['order:sign'],
    EXECUTING: ['order:acceptance'],
    TO_RETURN: ['order:acceptance'],
    TO_SETTLE: ['order:acceptance'],
  };
  return order.value?.state === stateMap[to] && (permMap[to] ?? []).some((p) => store.can(p));
}

async function load() {
  loadError.value = '';
  try {
    const [d, dep] = await Promise.all([
      api.get(`/orders/${route.params.id}`),
      api.get(`/orders/${route.params.id}/deposits`).catch(() => ({ list: [] })),
    ]);
    order.value = d.order;
    equipments.value = d.equipments;
    services.value = d.services;
    contract.value = d.contract;
    settlements.value = d.settlements;
    worklogSummary.value = d.worklogSummary;
    changes.value = d.changes ?? [];
    acceptances.value = d.acceptances ?? [];
    deposits.value = dep.list ?? [];
  } catch (e: any) {
    // 无权访问/订单不存在时给出明确提示，避免整页空白
    order.value = null;
    loadError.value = e?.message || '订单加载失败，请稍后重试';
  }
}

const inFlightDeposit = computed(() => deposits.value
  .filter((d: any) => d.direction === 'IN' && ['PENDING', 'APPROVING'].includes(String(d.status)))
  .reduce((s: number, d: any) => s + Number(d.amount ?? 0), 0));
const depositOutstanding = computed(() => {
  // 可登记金额要扣掉在途押金单，否则前端会允许用户提交一笔注定超额的收款
  const gap = Number(order.value?.deposit_amount ?? 0) - Number(order.value?.deposit_received ?? 0) - inFlightDeposit.value;
  return gap > 0 ? gap : 0;
});
const depositSatisfied = computed(() => Number(order.value?.deposit_amount ?? 0) <= Number(order.value?.deposit_received ?? 0));
// 押金由财务登记收取，与订单状态解耦：只要有未收金额且订单已进入签约之后阶段即可补登。
const canCollectDeposit = computed(() => store.can('finance:deposit:create')
  && depositOutstanding.value > 0
  && ['SIGNED', 'RENTING', 'RETURNING'].includes(order.value?.status));

const canAccept = computed(() => ['SIGNED', 'RENTING', 'RETURNING'].includes(order.value?.status) && store.can('order:acceptance'));

function rowStateLabel(row: any) {
  return { RESERVED: '待进场', DRAFT: '待进场', RENTING: '在租', IN_USE: '在租', RETURNING: '退场中', RETURNED: '已退场', STOPPED: '停机' }[row.status as string] ?? row.status;
}
function equipmentName(orderEquipmentId: any) {
  const row = equipments.value.find((e: any) => String(e.id) === String(orderEquipmentId));
  return row ? `${row.equipment_name} ${row.equip_no ?? ''}` : '—';
}
function hasPendingAccept(row: any, type: 'IN' | 'OUT') {
  return acceptances.value.some((a: any) => String(a.order_equipment_id) === String(row.id)
    && a.accept_type === type
    && ['SUBMITTED', 'APPROVING'].includes(String(a.bill_state)));
}
function canAcceptIn(row: any) {
  return canAccept.value && row.status === 'RESERVED' && depositSatisfied.value && !hasPendingAccept(row, 'IN');
}
function canAcceptOut(row: any) {
  return canAccept.value && ['RENTING', 'RETURNING'].includes(row.status) && !hasPendingAccept(row, 'OUT');
}

function nowText() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function openSign() {
  signForm.signDate = new Date().toISOString().slice(0, 10);
  signForm.noDepositConfirmed = false;
  signVisible.value = true;
}
async function submitSign() {
  if (signNoDeposit.value && !signForm.noDepositConfirmed) { ElMessage.warning('本单押金为 0，请勾选“本单免收押金”或返回修改订单押金'); return; }
  signSaving.value = true;
  try {
    await api.post(`/orders/${order.value.id}/transition`, { to: 'TO_PAY', signDate: signForm.signDate, noDepositConfirmed: signForm.noDepositConfirmed });
    ElMessage.success(signNoDeposit.value ? '签约完成，本单免收押金，订单进入待进场' : '签约完成，已生成押金收款单，押金收妥后可进场验收');
    signVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { signSaving.value = false; }
}

function openAccept(type: 'IN' | 'OUT', row: any) {
  Object.assign(acceptForm, { acceptType: type, orderEquipmentId: String(row.id), acceptAt: nowText(), hourMeter: '', fuelLevel: '', result: 'PASS', issueDesc: '', remark: '' });
  acceptPhotos.value = []; acceptSign.value = null;
  acceptEquipLabel.value = `${row.equipment_name} ${row.equip_no ?? ''}`;
  acceptVisible.value = true;
}
/** 验收证据包：照片与签名走附件中心（bizType=order），失败必须明确提示，不允许静默 */
async function onAcceptPhotos(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (!files.length) return;
  if (acceptPhotos.value.length + files.length > 20) return ElMessage.warning('现场照片最多 20 张');
  acceptUploading.value = true;
  try {
    for (const f of files) {
      const r: any = await api.post('/upload', { file: f, bizType: 'order', bizId: String(order.value?.id ?? '') });
      acceptPhotos.value.push({ id: String(r.id), name: f.name });
    }
  } catch (e: any) { ElMessage.error(`照片上传失败：${e?.message ?? '未知错误'}`); } finally { acceptUploading.value = false; }
}
async function onAcceptSign(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  acceptUploading.value = true;
  try {
    const r: any = await api.post('/upload', { file: f, bizType: 'order', bizId: String(order.value?.id ?? '') });
    acceptSign.value = { id: String(r.id), name: f.name };
  } catch (e: any) { ElMessage.error(`签名上传失败：${e?.message ?? '未知错误'}`); } finally { acceptUploading.value = false; }
}
function removeAcceptPhoto(i: number) { acceptPhotos.value.splice(i, 1); }
async function submitAccept() {
  if (acceptForm.result === 'FAIL' && !acceptForm.issueDesc?.trim()) return ElMessage.warning('验收不合格时必须填写问题描述');
  if (acceptForm.result === 'PASS' && !acceptPhotos.value.length) return ElMessage.warning('验收合格必须上传现场照片（证据包校验）');
  if (acceptForm.result === 'PASS' && !acceptSign.value) return ElMessage.warning('验收合格必须上传客户/内部复核签名');
  acceptSaving.value = true;
  try {
    const r = await api.post(`/orders/${order.value.id}/acceptances`, {
      acceptType: acceptForm.acceptType, orderEquipmentId: acceptForm.orderEquipmentId, acceptAt: acceptForm.acceptAt,
      hourMeter: acceptForm.hourMeter, fuelLevel: acceptForm.fuelLevel, result: acceptForm.result,
      issueDesc: acceptForm.issueDesc, remark: acceptForm.remark,
      photoIds: acceptPhotos.value.map((p) => p.id),
      signatureFileId: acceptSign.value?.id,
    });
    ElMessage.success(`验收单已提交审批${r.billNo ? `（${r.billNo}）` : ''}，等待项目部/财务审批`);
    acceptVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { acceptSaving.value = false; }
}

function openDeposit() {
  Object.assign(depositForm, { amount: depositOutstanding.value, payMethod: 'TRANSFER', payAt: new Date().toISOString().slice(0, 10), remark: '' });
  depositVisible.value = true;
}
async function submitDeposit() {
  if (!(Number(depositForm.amount) > 0)) return ElMessage.warning('收款金额必须大于 0');
  depositSaving.value = true;
  try {
    const r = await api.post('/deposits', {
      orderId: order.value.id, amount: Number(depositForm.amount), payMethod: depositForm.payMethod,
      payAt: depositForm.payAt, remark: depositForm.remark,
    });
    ElMessage.success(`押金单 ${r.code} 已登记${r.billNo ? `，审批单 ${r.billNo}` : ''}，待财务确认后计入已收押金`);
    depositVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { depositSaving.value = false; }
}

async function refund(row: any) {
  const r = await ElMessageBox.prompt(`押金单 ${row.code} 可退余额 ${money(row.available)} 元`, '押金退款', {
    inputValue: String(Number(row.available).toFixed(2)),
    inputPattern: /^\d+(\.\d{1,2})?$/,
    inputErrorMessage: '请输入正确的金额',
  });
  await api.post(`/deposits/${row.id}/refund`, { amount: Number(r.value), reason: '退场结算后押金退还' });
  ElMessage.success('退款单已提交审批');
  await load();
}

const canChange = computed(() => ['SIGNED', 'RENTING', 'APPROVED', 'TO_SIGN'].includes(order.value?.status) && store.can('order:change'));

async function submitFlow() {
  await api.post(`/orders/${order.value.id}/submit`);
  ElMessage.success('已提交审批');
  load();
}

function openPreview() {
  preview.value = null;
  previewVisible.value = true;
}

/** 关单归档：应收全部核销、押金退清、设备全部退场后才允许；不满足由后端给出具体原因 */
async function closeOrder() {
  try {
    await ElMessageBox.confirm('确认关闭订单？关闭后订单归档，不再产生费用。', '关单归档', { type: 'warning' });
  } catch {
    return;
  }
  try {
    await api.post(`/orders/${route.params.id}/close`);
    ElMessage.success('订单已关单归档');
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '关单失败');
  }
}

async function runPreview() {
  calcLoading.value = true;
  try {
    const r = await api.post('/settlements/preview', {
      orderId: order.value.id, periodStart: period.value[0], periodEnd: period.value[1],
    });
    preview.value = r.result;
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    calcLoading.value = false;
  }
}

async function createSettlement() {
  const r = await api.post('/settlements', {
    orderId: order.value.id, periodStart: period.value[0], periodEnd: period.value[1],
  });
  ElMessage.success(`结算单 ${r.settleNo} 已生成`);
  previewVisible.value = false;
  load();
}

function changeSummary(row: any) {
  let a: any = {};
  try { a = JSON.parse(row.after_json ?? '{}'); } catch { a = {}; }
  const parts: string[] = [];
  if (a.addEquipments?.length) parts.push(`增派 ${a.addEquipments.length} 台`);
  if (a.removeEquipmentIds?.length) parts.push(`减派 ${a.removeEquipmentIds.length} 台`);
  if (a.addAddons?.length) parts.push(`新增服务 ${a.addAddons.length} 项`);
  if (a.removeAddonIds?.length) parts.push(`移除服务 ${a.removeAddonIds.length} 项`);
  return parts.join(' / ');
}

async function openChange() {
  Object.assign(changeForm, { changeType: 'ADD_EQUIPMENT', effectiveDate: new Date().toISOString().slice(0, 10), reason: '', amountDelta: 0, addEquipments: [], addAddons: [] });
  removeChecked.value = [];
  removeAddonChecked.value = [];
  changeVisible.value = true;
  if (!availableEquipments.value.length) {
    const r = await api.get('/equipments?pageSize=200&status=IDLE');
    availableEquipments.value = (r.list ?? []).filter((e: any) => e.status === 'IDLE' || e.status === 'READY');
  }
}

function addEquipmentRow() { changeForm.addEquipments.push({ equipmentId: '', rentType: 'MONTH', unitPrice: 0, startDate: changeForm.effectiveDate }); }
function addAddonRow() { changeForm.addAddons.push({ addonType: 'OPERATOR', name: '', unitPrice: 0, quantity: 1 }); }

async function submitChange() {
  const after: any = {};
  if (removeChecked.value.length) after.removeEquipmentIds = removeChecked.value;
  if (removeAddonChecked.value.length) after.removeAddonIds = removeAddonChecked.value;
  if (changeForm.addEquipments.length) after.addEquipments = changeForm.addEquipments.filter((x: any) => x.equipmentId);
  if (changeForm.addAddons.length) after.addAddons = changeForm.addAddons.filter((x: any) => x.name || x.addonType);
  const changedServices = services.value
    .filter((x: any) => !removeAddonChecked.value.includes(String(x.id)))
    .filter((x: any) => Number(x.price) !== Number(x.unit_price) || Number(x.qty) !== Number(x.quantity))
    .map((x: any) => ({ id: String(x.id), unitPrice: Number(x.price), quantity: Number(x.qty) }));
  if (changedServices.length) after.updateAddons = changedServices;
  if (!Object.keys(after).length) return ElMessage.warning('请至少选择一项变更内容');
  changeSaving.value = true;
  try {
    const r = await api.post(`/orders/${order.value.id}/change`, {
      changeType: changeForm.changeType, reason: changeForm.reason, effectiveDate: changeForm.effectiveDate,
      amountDelta: Number(changeForm.amountDelta ?? 0), after,
    });
    ElMessage.success(`变更单 ${r.code} 已提交审批`);
    changeVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { changeSaving.value = false; }
}

async function cancelChange(row: any) {
  await ElMessageBox.confirm(`确认撤回变更单 ${row.code}？`, '撤回变更单');
  await api.post(`/orders/changes/${row.id}/cancel`, { reason: '业务撤回' });
  ElMessage.success('变更单已撤回');
  await load();
}

onMounted(async () => {
  await load();
  if (canEditItems.value) await loadIdleEquipments();
});
</script>

<style scoped>
.nowrap { white-space: nowrap; }
.head-actions { display: flex; gap: var(--dimension-8); flex-wrap: wrap; }
.item-add { display: flex; align-items: center; gap: var(--dimension-8); flex-wrap: wrap; margin-top: var(--dimension-12); padding: var(--dimension-10) var(--dimension-12); border-radius: var(--radius-md); background: var(--color-surface-muted); border: var(--border-width) solid var(--color-border); }
.form-row { display: flex; gap: var(--space-4); flex-wrap: wrap; }
.form-row .grow { flex: 1 1 var(--dimension-240); min-width: var(--dimension-240); }
/* 行内说明文字：英文更长，允许换行并独占剩余宽度，避免把整行挤到横向溢出 */
.form-note { margin: calc(-1 * var(--space-2)) 0 var(--space-3) var(--dimension-100); font-size: var(--font-size-xs); line-height: var(--line-height-snug); }
.change-section { border-top: var(--dimension-1) solid var(--color-border); padding-top: var(--space-4); margin-top: var(--space-4); }
.change-section .section-title { font-size: var(--font-size-sm); font-weight: 500; margin-bottom: var(--space-3); }
.line-editor { display: flex; gap: var(--space-2); align-items: center; margin-bottom: var(--space-2); }
.info-grid {
  display: grid;
  grid-template-columns: var(--dimension-84) minmax(0, 1fr) var(--dimension-96) minmax(0, 1fr);
  column-gap: var(--space-4);
  row-gap: var(--space-3);
  font-size: var(--font-size-sm);
}
.info-grid .k { color: var(--color-text-tertiary); }
.info-grid .v { color: var(--color-text-primary); min-width: 0; overflow-wrap: anywhere; }
.info-grid .v.full { grid-column: 2 / -1; }
.equip-line { grid-template-columns: minmax(var(--dimension-190), 1.5fr) minmax(var(--dimension-150), 1fr) var(--dimension-110) var(--dimension-110); }
.equip-line .er-meta b { font-weight: 500; color: var(--color-text-primary); }
.er-figure { display: flex; flex-direction: column; align-items: flex-end; gap: var(--dimension-4); }
.line-actions { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.2; }
.section-title { font-size: var(--font-size-sm); font-weight: 500; margin-bottom: var(--space-3); }
.sum-bar { display: flex; gap: var(--dimension-28); align-items: center; justify-content: flex-end; margin-top: var(--dimension-14); padding: var(--dimension-14) var(--dimension-16); background: var(--color-surface-muted); border-radius: var(--dimension-8); }
.sum-bar b { margin-left: var(--dimension-8); font-variant-numeric: tabular-nums; color: var(--color-text-primary); }
.sum-bar .grand b { font-size: var(--dimension-20); color: var(--color-brand-800); }
.pos { color: var(--color-success); }
.danger { color: var(--color-danger); }
.evi-row { display: flex; align-items: center; gap: var(--space-3); }
.evi-tip { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.evi-list { display: flex; flex-wrap: wrap; gap: var(--dimension-6); margin-top: var(--dimension-8); }
</style>






