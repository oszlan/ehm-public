<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>设备档案与台账</h2>
        <div class="sub">先建档、后入账：品牌与型号分离，类型特色字段由设备类型字典定义；自有与转租双来源，转租上游成本严格隔离。</div>
      </div>
      <div class="head-actions">
        <el-button v-if="store.can('equipment:type:manage')" @click="typesVisible = true">
          <el-icon><Setting /></el-icon><span>设备类型</span>
        </el-button>
        <el-button v-if="store.can('equipment:create')" type="primary" @click="openCreate">
          <el-icon><Plus /></el-icon><span>设备建档</span>
        </el-button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="label">设备总数</div><div class="value">{{ stats.total ?? 0 }}<span class="unit">{{ '台' }}</span></div><div class="delta">{{ `自有 ${stats.byOwner?.SELF ?? 0} · 转租 ${stats.byOwner?.LEASE_IN ?? 0}` }}</div></div>
      <div class="kpi"><div class="label">{{ '在租（保管权）' }}</div><div class="value">{{ activeCount }}<span class="unit">{{ '台' }}</span></div><div class="delta">{{ `利用率 ${utilization}%（已分配未退场 ÷ 在册，不含报废/停用）` }}</div></div>
      <div class="kpi"><div class="label">闲置可调度</div><div class="value">{{ stats.byStatus?.IDLE ?? 0 }}<span class="unit">{{ '台' }}</span></div><div class="delta">可匹配新订单或临时派单</div></div>
      <div class="kpi"><div class="label">维修保养 / 其他</div><div class="value">{{ otherCount }}<span class="unit">{{ '台' }}</span></div><div class="delta">维修 {{ stats.byStatus?.REPAIRING ?? 0 }} · 保养 {{ stats.byStatus?.MAINTENANCE ?? 0 }} · 证照预警 {{ certWarnings.length }} 条</div></div>
    </div>

    <div class="card">
      <div class="toolbar">
        <el-input v-model="keyword" placeholder="设备编号 / 名称 / 品牌 / 车牌" clearable style="width: var(--dimension-260)" @keyup.enter="load">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="status" placeholder="状态" clearable style="width: var(--dimension-130)" @change="load">
          <el-option v-for="[k, v] in STATUS_OPTIONS" :key="k" :label="v.label" :value="k" />
        </el-select>
        <el-select v-model="typeFilter" placeholder="设备类型" clearable style="width: var(--dimension-190)" @change="load">
          <el-option v-for="t in types" :key="t.code" :label="t.name" :value="t.code" />
        </el-select>
        <el-select v-model="ownerType" placeholder="来源" clearable style="width: var(--dimension-110)" @change="load">
          <el-option label="自有" value="SELF" /><el-option label="转租" value="LEASE_IN" />
        </el-select>
        <el-button @click="load">查询</el-button>
        <div class="right muted">{{ `共 ${total} 台` }}</div>
      </div>

      <el-table v-loading="loading" :data="rows" stripe @row-click="openDetail">
        <el-table-column :label="'照片'" width="78" align="center">
          <template #default="{ row }">
            <EquipmentPhoto :file-id="row.main_photo_file_id" size="sm" :hint="row.main_photo_file_id ? row.name : '未上传主照片，请在设备详情上传'" />
          </template>
        </el-table-column>
        <el-table-column label="设备" min-width="180">
          <template #default="{ row }">
            <div class="cell-title">{{ row.name }}</div>
            <div class="cell-sub mono">{{ row.equip_no }} · {{ typeName(row) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="品牌 / 型号" width="118">
          <template #default="{ row }">
            <div class="one-line" :title="row.brand || ''">{{ row.brand || '—' }}</div>
            <div class="cell-sub one-line" :title="row.model || ''">{{ row.model || '未填型号' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="关键参数" min-width="150">
          <template #default="{ row }">
            <div class="param-line" :title="keyParams(row)">{{ keyParams(row) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="来源" width="128">
          <template #default="{ row }">
            <el-tag size="small" :type="row.owner_type === 'SELF' ? 'success' : 'warning'" effect="plain">{{ row.owner_type === 'SELF' ? '自有' : '转租' }}</el-tag>
            <div class="cell-sub one-line" :title="row.owner_type === 'LEASE_IN' ? (row.owner_name || '未填机主') : '公司资产'">{{ row.owner_type === 'LEASE_IN' ? (row.owner_name || '未填机主') : '公司资产' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="76">
          <template #default="{ row }"><el-tag size="small" :type="EQUIP_STATE[row.status]?.type as any" effect="plain">{{ EQUIP_STATE[row.status]?.label ?? row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column label="累计工时表读数(h)" :width="96" align="right"><template #default="{ row }"><span class="mono">{{ row.meter_hours || 0 }} h</span></template></el-table-column>
        <el-table-column label="当前租用" min-width="132">
          <template #default="{ row }">
            <template v-if="row.customer_name"><div class="one-line" :title="row.customer_name">{{ row.customer_name }}</div><div class="cell-sub one-line" :title="row.project_name || '未关联矿区'">{{ row.project_name || '未关联矿区' }}</div></template>
            <span v-else class="muted">待调度</span>
          </template>
        </el-table-column>
        <el-table-column label="" :width="84" align="right">
          <template #default="{ row }">
            <el-button size="small" plain type="primary" @click.stop="openDetail(row)">{{ '详情' }}</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination style="margin-top: var(--space-4); justify-content: flex-end" layout="total, prev, pager, next"
        :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
    </div>

    <!-- 设备详情 -->
    <el-drawer v-model="detailVisible" :title="detail?.equipment?.name" size="72%">
      <div v-if="detail">
        <div class="detail-head">
          <div class="detail-head-main">
            <EquipmentPhoto :file-id="detail.equipment.main_photo_file_id" size="lg" />
            <div>
              <div class="mono big">{{ detail.equipment.equip_no }}</div>
              <div class="muted">{{ typeName(detail.equipment) }} · {{ detail.equipment.brand || '未知品牌' }} {{ detail.equipment.model || '' }}</div>
              <div class="muted mono">
                <span v-if="detail.equipment.sn">SN {{ detail.equipment.sn }}</span>
                <span v-if="detail.equipment.sn && detail.equipment.asset_no"> · </span>
                <span v-if="detail.equipment.asset_no">{{ '资产号' }} {{ detail.equipment.asset_no }}</span>
                <span v-if="!detail.equipment.sn && !detail.equipment.asset_no">{{ '未登记 SN / 资产号' }}</span>
              </div>
            </div>
          </div>
          <div class="detail-head-right">
            <el-tag :type="EQUIP_STATE[detail.equipment.status]?.type as any" effect="plain">{{ EQUIP_STATE[detail.equipment.status]?.label ?? detail.equipment.status }}</el-tag>
            <el-button v-if="store.can('service:create')" plain size="small" @click="openLifecycle('REQUEST', 'REPAIR')">报修</el-button>
            <el-button v-if="store.can('service:create')" plain size="small" @click="openLifecycle('REQUEST', 'MAINTENANCE')">保养申请</el-button>
            <el-button v-if="store.can('equipment:status')" plain size="small" @click="openLifecycle('STATUS')">状态变更</el-button>
            <el-button v-if="store.can('equipment:maintenance:manage')" plain size="small" @click="openLifecycle('RECORD')">完工 / 保养记录</el-button>
            <el-button v-if="store.can('equipment:update')" type="primary" plain size="small" @click="openEdit(detail.equipment)">编辑档案</el-button>
          </div>
        </div>

        <el-tabs v-model="detailTab">
          <el-tab-pane label="设备档案" name="profile">
            <div class="section-title">身份与归属</div>
            <div class="info-grid">
              <div class="k">设备类型</div><div class="v">{{ typeName(detail.equipment) }}</div>
              <div class="k">设备大类</div><div class="v">{{ CATEGORY[detail.equipment.category] ?? detail.equipment.category }}</div>
              <div class="k">品牌</div><div class="v">{{ detail.equipment.brand || '—' }}</div>
              <div class="k">型号</div><div class="v">{{ detail.equipment.model || '—' }}</div>
              <div class="k">出厂年份</div><div class="v">{{ detail.equipment.factory_year || '—' }}</div>
              <div class="k">出厂编号 SN</div><div class="v mono">{{ detail.equipment.sn || '—' }}</div>
              <div class="k">发动机号</div><div class="v mono">{{ detail.equipment.engine_no || '—' }}</div>
              <div class="k">车牌号</div><div class="v mono">{{ detail.equipment.plate_no || '—' }}</div>
              <div class="k">资产编号</div><div class="v mono">{{ detail.equipment.asset_no || '—' }}</div>
              <div class="k">颜色</div><div class="v">{{ detail.equipment.color || '—' }}</div>
              <div class="k">机况等级</div><div class="v">{{ detail.equipment.condition_grade || '—' }}</div>
              <div class="k">来源</div><div class="v">{{ detail.equipment.owner_type === 'SELF' ? '自有' : '转租' }}</div>
              <div class="k">工时表读数</div><div class="v mono">{{ detail.equipment.meter_hours || 0 }} h</div>
              <div class="k">GPS 编号</div><div class="v mono">{{ detail.equipment.gps_no || '—' }}</div>
              <div class="k">所属组织</div><div class="v">{{ detail.equipment.org_name || '—' }}</div>
              <div class="k">建档时间</div><div class="v">{{ (detail.equipment.created_at || '').slice(0,10) }}</div>
            </div>

            <div class="section-title" style="margin-top: var(--space-5)">技术参数（按设备类型）</div>
            <div class="info-grid" v-if="detailParams.length">
              <template v-for="p in detailParams" :key="p.label">
                <div class="k">{{ p.label }}</div><div class="v">{{ p.value || '—' }}</div>
              </template>
            </div>
            <el-empty v-else description="该设备类型未配置技术参数，请在设备类型字典中补充" :image-size="54" />

            <div class="section-title" style="margin-top: var(--space-5)">采购 / 保险 / 转租</div>
            <div class="info-grid">
              <div class="k">采购日期</div><div class="v">{{ detail.equipment.purchase_date || '—' }}</div>
              <div class="k">采购价</div><div class="v">{{ detail.equipment.purchase_price ? money(detail.equipment.purchase_price) : '—' }}</div>
              <div class="k">采购厂商</div><div class="v">{{ detail.equipment.purchase_vendor || '—' }}</div>
              <div class="k">质保到期</div><div class="v">{{ detail.equipment.warranty_end || '—' }}</div>
              <div class="k">保险公司</div><div class="v">{{ detail.equipment.insurance_company || '—' }}</div>
              <div class="k">保单号</div><div class="v mono">{{ detail.equipment.insurance_no || '—' }}</div>
              <template v-if="detail.equipment.owner_type === 'LEASE_IN'">
                <div class="k">上游机主</div><div class="v">{{ detail.equipment.owner_name || '—' }}</div>
                <div class="k">机主联系方式</div><div class="v">{{ detail.equipment.owner_contact || '—' }}</div>
                <div class="k">上游成本</div><div class="v"><el-tag type="warning" size="small" effect="plain">敏感字段，按权限脱敏</el-tag></div>
              </template>
            </div>
          </el-tab-pane>

          <el-tab-pane :label="`证照（${detail.certs.length}）`" name="certs">
            <div class="toolbar">
              <el-button v-if="store.can('equipment:update')" type="primary" plain size="small" @click="openCert()">新增证照</el-button>
            </div>
            <el-table :data="detail.certs" size="small">
              <el-table-column label="证照类型" width="120"><template #default="{ row }">{{ CERT_TYPE[row.cert_type] ?? row.cert_type }}</template></el-table-column>
              <el-table-column prop="cert_no" label="证号" min-width="170"><template #default="{ row }"><span class="mono">{{ row.cert_no || '—' }}</span></template></el-table-column>
              <el-table-column prop="issue_org" label="发证机关" min-width="160" />
              <el-table-column label="有效期至" width="120"><template #default="{ row }">{{ (row.expire_date || '').slice(0,10) || '—' }}</template></el-table-column>
              <el-table-column label="状态" width="100">
                <template #default="{ row }"><el-tag size="small" :type="certLevel(row) === 'EXPIRED' ? 'danger' : certLevel(row) === 'WARNING' ? 'warning' : 'success'" effect="plain">{{ certLevel(row) === 'EXPIRED' ? '已过期' : certLevel(row) === 'WARNING' ? '临期' : '有效' }}</el-tag></template>
              </el-table-column>
              <el-table-column label="操作" width="90">
                <template #default="{ row }">
                  <el-button v-if="store.can('equipment:update')" link type="primary" @click="openCert(row)">编辑</el-button>
                </template>
              </el-table-column>
              <el-table-column label="证照附件" width="168">
                <template #default="{ row }">
                  <div class="cert-file-cell">
                    <template v-if="fileForCert(row)">
                      <button type="button" class="cert-file-name" :title="fileForCert(row).name" @click="previewCertFile(row)">
                        {{ fileForCert(row).name }}
                      </button>
                      <el-button v-if="store.can('equipment:update')" link size="small" @click="pickCertFile(row)">{{ '替换' }}</el-button>
                    </template>
                    <el-button v-else-if="store.can('equipment:update')" link type="primary" size="small" @click="pickCertFile(row)">
                      {{ '上传附件' }}
                    </el-button>
                    <span v-else class="muted">—</span>
                  </div>
                </template>
              </el-table-column>
            </el-table>
            <input ref="certFileInput" type="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" @change="onCertFilePicked" />
            <el-empty v-if="!detail.certs.length" description="暂无证照，建议补充营业执照/保险/年检" :image-size="60" />
          </el-tab-pane>

          <el-tab-pane :label="`照片与其他附件（${detail.files?.length ?? 0}）`" name="files">
            <QualificationSlots biz-type="equipment" :biz-id="String(detail.equipment.id)"
              :main-photo-id="detail.equipment.main_photo_file_id"
              :only="['PHOTO', 'DAMAGE', 'CONTRACT', 'OTHER']"
              title="设备照片与其他附件"
              hint="设备主照片用于机况核验与台账识别；没有主照片时台账显示通用占位图并提示补拍。证照类文件请在「证照」页逐项登记。"
              :editable="store.can('equipment:update')" @change="detail.files = $event" @refresh="refreshDetail" />
          </el-tab-pane>

          <el-tab-pane :label="`状态流水（${detail.statusLogs.length}）`" name="logs">
            <el-timeline>
              <el-timeline-item v-for="l in detail.statusLogs" :key="l.id" :timestamp="(l.created_at || '').replace('T',' ').slice(0,16)" :type="l.to_status === 'RENTING' ? 'success' : l.to_status === 'MAINTENANCE' ? 'warning' : 'primary'">
                {{ EQUIP_STATE[l.from_status]?.label ?? l.from_status }} → {{ EQUIP_STATE[l.to_status]?.label ?? l.to_status }}
                <div class="muted">{{ l.reason || '系统流转' }}</div>
              </el-timeline-item>
            </el-timeline>
            <el-empty v-if="!detail.statusLogs.length" description="暂无状态流水" :image-size="60" />
          </el-tab-pane>

          <el-tab-pane :label="`维修保养（${detail.recentRepairs.length}）`" name="repair">
            <div class="section-title">保养计划</div>
            <el-table :data="detail.maintenancePlans" size="small">
              <el-table-column prop="plan_name" label="计划" min-width="160" />
              <el-table-column prop="cycle_hours" label="周期(h)" width="100" align="right" />
              <el-table-column label="下次工时" width="110" align="right"><template #default="{ row }">{{ row.next_hours ?? '—' }}</template></el-table-column>
              <el-table-column prop="status" label="状态" width="90"><template #default="{ row }"><el-tag size="small" :type="MAINT_PLAN_STATE[row.status] ? 'success' : 'info'" effect="plain">{{ MAINT_PLAN_STATE[row.status] ?? row.status }}</el-tag></template></el-table-column>
            </el-table>
            <div class="section-title" style="margin-top: var(--space-4)">维修记录</div>
            <el-table :data="detail.recentRepairs" size="small">
              <el-table-column prop="code" label="维修单" width="150"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
              <el-table-column prop="fault_desc" label="故障" min-width="200" />
              <el-table-column label="费用" width="120" align="right"><template #default="{ row }">{{ money(row.cost_amount) }}</template></el-table-column>
              <el-table-column label="状态" width="90"><template #default="{ row }"><el-tag size="small" :type="SERVICE_STATE[row.status]?.type as any" effect="plain">{{ SERVICE_STATE[row.status]?.label ?? row.status }}</el-tag></template></el-table-column>
            </el-table>
            <el-empty v-if="!detail.recentRepairs.length" description="暂无维修记录" :image-size="60" />
          </el-tab-pane>

          <el-tab-pane label="当前租赁" name="rental">
            <el-descriptions v-if="detail.currentRental" :column="2" border size="small">
              <el-descriptions-item label="订单号">{{ detail.currentRental.orderCode }}</el-descriptions-item>
              <el-descriptions-item label="客户">{{ detail.currentRental.customerName }}</el-descriptions-item>
              <el-descriptions-item label="项目">{{ detail.currentRental.projectName || '—' }}</el-descriptions-item>
              <el-descriptions-item label="状态">{{ detail.currentRental.status }}</el-descriptions-item>
              <el-descriptions-item label="起租日">{{ (detail.currentRental.startDate || '').slice(0,10) }}</el-descriptions-item>
              <el-descriptions-item label="单价">{{ detail.currentRental.unitPrice }}</el-descriptions-item>
            </el-descriptions>
            <el-empty v-else description="当前未出租" :image-size="60" />
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-drawer>

    <!-- 设备建档 / 编辑 -->
    <el-drawer v-model="formVisible" :title="form.id ? '编辑设备档案' : '设备建档'" size="74%">
      <el-form :model="form" label-width="var(--dimension-110)">
        <div class="section-title">一、身份信息</div>
        <div class="form-grid">
          <el-form-item label="设备名称" required><el-input v-model="form.name" placeholder="如：卡特彼勒 320D 挖掘机" /></el-form-item>
          <el-form-item label="设备类型" required>
            <el-select v-model="form.equipmentType" style="width:100%" @change="onTypeChange">
              <el-option v-for="t in types" :key="t.code" :label="t.name === (CATEGORY[t.category] ?? t.category) ? t.name : `${t.name} · ${CATEGORY[t.category] ?? t.category}`" :value="t.code" />
            </el-select>
          </el-form-item>
          <el-form-item label="设备大类" required>
            <el-select v-model="form.category" style="width:100%" :disabled="!!form.equipmentType"><el-option v-for="(v, k) in CATEGORY" :key="k" :label="v" :value="k" /></el-select>
          </el-form-item>
          <el-form-item label="品牌" required><el-input v-model="form.brand" placeholder="如：卡特彼勒" /></el-form-item>
          <el-form-item label="型号" required><el-input v-model="form.model" placeholder="如：320D" /></el-form-item>
          <el-form-item label="出厂年份"><el-input-number v-model="form.factoryYear" :min="1980" :max="2100" :controls="false" style="width:100%" /></el-form-item>
          <el-form-item label="出厂编号 SN"><el-input v-model="form.sn" /></el-form-item>
          <el-form-item label="发动机号"><el-input v-model="form.engineNo" /></el-form-item>
          <el-form-item label="车牌号"><el-input v-model="form.plateNo" /></el-form-item>
          <el-form-item label="资产编号"><el-input v-model="form.assetNo" /></el-form-item>
          <el-form-item label="颜色"><el-input v-model="form.color" /></el-form-item>
          <el-form-item label="机况等级"><el-select v-model="form.conditionGrade" clearable style="width:100%"><el-option label="A（优良）" value="A" /><el-option label="B（正常）" value="B" /><el-option label="C（需修）" value="C" /><el-option label="D（待报废）" value="D" /></el-select></el-form-item>
        </div>

        <div class="section-title">二、类型技术参数</div>
        <el-alert v-if="!form.equipmentType" type="info" :closable="false" show-icon style="margin-bottom: var(--space-3)"
          title="请先选择设备类型：技术参数与特色字段会按类型动态加载，避免把吊车、卡车、挖掘机的字段混在一起。" />
        <div class="form-grid" v-else-if="formSchema.length">
          <el-form-item v-for="f in formSchema" :key="f.code" :label="fieldLabel(f)" :required="f.required">
            <el-input-number v-if="f.type === 'number'" v-model="form.attributes[f.code]" :min="0" :controls="false" style="width:100%" />
            <el-select v-else-if="f.type === 'select'" v-model="form.attributes[f.code]" style="width:100%"><el-option v-for="o in f.options ?? []" :key="o" :label="o" :value="o" /></el-select>
            <el-switch v-else-if="f.type === 'boolean'" v-model="form.attributes[f.code]" />
            <el-date-picker v-else-if="f.type === 'date'" v-model="form.attributes[f.code]" type="date" value-format="YYYY-MM-DD" style="width:100%" />
            <el-input v-else v-model="form.attributes[f.code]" />
          </el-form-item>
        </div>
        <el-empty v-else description="该设备类型尚未配置参数，可在「设备类型」中维护字段结构" :image-size="54" />

        <div class="section-title">三、权属与来源</div>
        <div class="form-grid">
          <el-form-item label="设备来源" required>
            <el-radio-group v-model="form.ownerType"><el-radio label="SELF">自有</el-radio><el-radio label="LEASE_IN">转租（上游租入）</el-radio></el-radio-group>
          </el-form-item>
          <el-form-item label="初始工时"><el-input-number v-model="form.hourMeterTotal" :min="0" :controls="false" style="width:100%" /></el-form-item>
          <template v-if="form.ownerType === 'LEASE_IN'">
            <el-form-item label="上游机主" required><el-input v-model="form.ownerName" placeholder="厂家 / 同行 / 个体机主" /></el-form-item>
            <el-form-item label="机主电话"><el-input v-model="form.ownerContact" /></el-form-item>
            <el-form-item label="上游租金" required><el-input-number v-model="form.leaseInPrice" :min="0" :controls="false" style="width:100%" /></el-form-item>
            <el-form-item label="计价单位" required><el-select v-model="form.leaseInUnit" style="width:100%"><el-option label="元/月" value="MONTH" /><el-option label="元/天" value="DAY" /><el-option label="元/台班" value="SHIFT" /><el-option label="元/小时" value="HOUR" /></el-select></el-form-item>
            <el-form-item label="上游合同号"><el-input v-model="form.upstreamContractNo" /></el-form-item>
          </template>
          <template v-else>
            <el-form-item label="采购日期"><el-date-picker v-model="form.purchaseDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
            <el-form-item label="采购价(元)"><el-input-number v-model="form.purchasePrice" :min="0" :controls="false" style="width:100%" /></el-form-item>
            <el-form-item label="采购厂商"><el-input v-model="form.purchaseVendor" /></el-form-item>
            <el-form-item label="质保到期"><el-date-picker v-model="form.warrantyEnd" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
          </template>
        </div>

        <div class="section-title">四、照片与证照附件</div>
        <QualificationSlots
          v-if="form.id"
          biz-type="equipment"
          :biz-id="String(form.id)"
          :main-photo-id="form.main_photo_file_id"
          title="设备照片与证照"
          hint="照片、行驶证、保险单、检验报告、特种设备证各占一个槽位；第一张照片默认作为主照片，可手动改设。"
          :editable="store.can('equipment:update')"
        />
        <QualificationSlots
          v-else
          biz-type="equipment"
          :pending="pendingFileMap"
          title="本次新增附件"
          hint="先勾选本次能提供的资料类型，再逐类型上传；建档保存时自动绑定设备。"
          @update:pending="pendingFileMap = $event"
        />
        <el-alert v-if="!form.id" type="info" :closable="false" show-icon style="margin-top: var(--space-2)"
          title="新建设备会先保存档案，再按类型上传所附文件；若上传失败，档案仍保留，可在详情页重试。" />

        <div class="section-title">五、保险与备注</div>
        <div class="form-grid">
          <el-form-item label="保险公司"><el-input v-model="form.insuranceCompany" /></el-form-item>
          <el-form-item label="保单号"><el-input v-model="form.insuranceNo" /></el-form-item>
          <el-form-item label="GPS 编号"><el-input v-model="form.gpsNo" /></el-form-item>
          <el-form-item label="下次保养(h)"><el-input-number v-model="form.nextMaintenanceHours" :min="0" :controls="false" style="width:100%" /></el-form-item>
          <el-form-item label="备注" class="span-2"><el-input v-model="form.remark" type="textarea" :rows="2" /></el-form-item>
        </div>
      </el-form>
      <el-alert type="info" :closable="false" show-icon style="margin-top: var(--space-3)"
        title="建档即为完整档案；证照（保险、年检、特种设备）在详情页单独登记并可到期预警。" />
      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitForm">{{ form.id ? '保存档案' : '建档入账' }}</el-button>
      </template>
    </el-drawer>

    <!-- 证照 -->
    <el-dialog v-model="certVisible" :title="certForm.id ? '编辑设备证照' : '新增设备证照'" width="var(--dimension-520)">
      <el-form :model="certForm" label-width="var(--dimension-100)">
        <el-form-item label="证照类型" required><el-select v-model="certForm.certType" style="width:100%"><el-option v-for="k in CERT_OPTIONS" :key="k" :label="CERT_TYPE[k]" :value="k" /></el-select></el-form-item>
        <el-form-item label="证号"><el-input v-model="certForm.certNo" /></el-form-item>
        <el-form-item label="发证机关"><el-input v-model="certForm.issueOrg" /></el-form-item>
        <el-form-item label="生效日期"><el-date-picker v-model="certForm.startDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="到期日期"><el-date-picker v-model="certForm.expireDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="预警天数"><el-input-number v-model="certForm.warnDays" :min="0" :controls="false" style="width:100%" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="certVisible = false">取消</el-button><el-button type="primary" @click="submitCert">保存</el-button></template>
    </el-dialog>

    <el-dialog v-model="certPreview.visible" :title="certPreview.name || '证照附件'" width="min(960px, 86vw)" top="7vh" append-to-body destroy-on-close>
      <div class="cert-preview" v-loading="certPreview.loading">
        <img v-if="certPreview.kind === 'image' && certPreview.url" :src="certPreview.url" :alt="certPreview.name" />
        <iframe v-else-if="certPreview.kind === 'pdf' && certPreview.url" :src="certPreview.url" class="cert-preview-frame" />
        <div v-else class="cert-preview-empty">
          <el-icon><Document /></el-icon>
          <div>{{ '浏览器无法内嵌预览该格式，可下载后用 Office 打开。' }}</div>
        </div>
      </div>
      <template #footer>
        <el-button @click="certPreview.visible = false">{{ '关闭' }}</el-button>
        <el-button v-if="certPreview.fileId" type="primary" @click="downloadCertFile">{{ '下载原件' }}</el-button>
      </template>
    </el-dialog>

    <!-- 设备生命周期：报修 / 保养申请 / 状态变更 / 保养计划 -->
    <el-dialog v-model="lifeVisible" title="设备生命周期操作" width="var(--dimension-560)" append-to-body>
      <el-tabs v-model="lifeTab">
        <el-tab-pane label="报修 / 服务" name="REQUEST">
          <el-form :model="lifeForm" label-width="var(--dimension-100)">
            <el-form-item label="请求类型">
              <el-select v-model="lifeForm.requestType" style="width:100%">
                <el-option label="报修" value="REPAIR" /><el-option label="保养" value="MAINTENANCE" />
                <el-option label="备件" value="PARTS" /><el-option label="油料" value="FUEL" />
                <el-option label="操作手" value="OPERATOR" /><el-option label="运输" value="TRANSPORT" />
              </el-select>
            </el-form-item>
            <el-form-item label="紧急程度">
              <el-select v-model="lifeForm.urgency" style="width:100%">
                <el-option label="一般" value="LOW" /><el-option label="普通" value="NORMAL" />
                <el-option label="紧急" value="HIGH" /><el-option label="特急" value="URGENT" />
              </el-select>
            </el-form-item>
            <el-form-item label="问题描述" required><el-input v-model="lifeForm.content" type="textarea" :rows="3" placeholder="故障现象、保养需求或现场情况" /></el-form-item>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="状态变更" name="STATUS">
          <el-form :model="lifeForm" label-width="var(--dimension-100)">
            <el-form-item label="目标状态" required>
              <el-select v-model="lifeForm.status" style="width:100%">
                <el-option v-for="s in allowedNext" :key="s" :label="EQUIP_STATE[s]?.label ?? s" :value="s" />
              </el-select>
            </el-form-item>
            <el-form-item label="变更原因"><el-input v-model="lifeForm.reason" type="textarea" :rows="2" placeholder="状态流转原因，写入状态流水" /></el-form-item>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="保养计划" name="PLAN">
          <el-form :model="lifeForm" label-width="var(--dimension-100)">
            <el-form-item label="计划名称" required><el-input v-model="lifeForm.planName" placeholder="如：500 小时例行保养" /></el-form-item>
            <el-form-item label="周期方式">
              <el-select v-model="lifeForm.cycleType" style="width:100%"><el-option label="按工时" value="HOURS" /><el-option label="按天数" value="DAYS" /></el-select>
            </el-form-item>
            <el-form-item label="周期值"><el-input-number v-model="lifeForm.cycleValue" :min="1" :controls="false" style="width:100%" /></el-form-item>
            <el-form-item label="下次工时"><el-input-number v-model="lifeForm.nextDueHours" :min="0" :controls="false" style="width:100%" placeholder="到达该工时触发保养提醒" /></el-form-item>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="完工 / 保养记录" name="RECORD">
          <el-form :model="lifeForm" label-width="var(--dimension-100)">
            <el-form-item label="记录类型" required>
              <el-select v-model="lifeForm.recordType" style="width:100%"><el-option label="保养" value="MAINTAIN" /><el-option label="维修完工" value="REPAIR" /></el-select>
            </el-form-item>
            <el-form-item label="完成日"><el-date-picker v-model="lifeForm.doneAt" type="date" value-format="YYYY-MM-DD" style="width:100%" placeholder="默认当天" /></el-form-item>
            <el-form-item label="工时表读数"><el-input-number v-model="lifeForm.hourMeter" :min="0" :controls="false" style="width:100%" placeholder="本次完工时设备工时表读数" /></el-form-item>
            <el-form-item label="费用金额"><el-input-number v-model="lifeForm.cost" :min="0" :controls="false" style="width:100%" /></el-form-item>
            <el-form-item label="费用承担">
              <el-select v-model="lifeForm.costBearer" style="width:100%"><el-option label="公司承担" value="COMPANY" /><el-option label="客户承担" value="CUSTOMER" /></el-select>
            </el-form-item>
            <el-form-item label="经办人"><el-input v-model="lifeForm.handler" placeholder="维修 / 保养经办人" /></el-form-item>
            <el-form-item label="情况说明"><el-input v-model="lifeForm.content" type="textarea" :rows="2" placeholder="更换部件、故障原因、处理结果等" /></el-form-item>
          </el-form>
        </el-tab-pane>
      </el-tabs>
      <template #footer>
        <el-button @click="lifeVisible = false">取消</el-button>
        <el-button type="primary" :loading="lifeSaving" @click="submitLife">提交</el-button>
      </template>
    </el-dialog>

    <!-- 设备类型字典 -->
    <el-drawer v-model="typesVisible" title="设备类型字典" size="62%">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        title="类型决定设备建档时的特色字段（如挖掘机铲斗容量、卡车载重、吊车最大起重量）。新增类型无需改代码。" />
      <el-table :data="types" size="small">
        <el-table-column prop="code" label="编码" width="130"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
        <el-table-column prop="name" label="名称" width="120" />
        <el-table-column label="大类" width="100"><template #default="{ row }">{{ CATEGORY[row.category] ?? row.category }}</template></el-table-column>
        <el-table-column label="特色字段" min-width="260"><template #default="{ row }"><span class="muted">{{ (row.fields_schema ?? []).map((f:any) => fieldLabel(f)).join(' / ') || '未配置' }}</span></template></el-table-column>
        <el-table-column label="状态" width="80"><template #default="{ row }"><el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'" effect="plain">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template></el-table-column>
        <el-table-column label="操作" width="80"><template #default="{ row }"><el-button link type="primary" @click="editType(row)">编辑</el-button></template></el-table-column>
      </el-table>
      <el-button type="primary" plain style="margin-top: var(--space-4)" @click="editType(null)">新增设备类型</el-button>

      <el-dialog v-model="typeEditVisible" :title="typeForm.id ? '编辑设备类型' : '新增设备类型'" width="var(--dimension-680)" append-to-body>
        <el-form :model="typeForm" label-width="var(--dimension-100)">
          <el-form-item label="编码" required><el-input v-model="typeForm.code" :disabled="!!typeForm.id" /></el-form-item>
          <el-form-item label="名称" required><el-input v-model="typeForm.name" /></el-form-item>
          <el-form-item label="设备大类" required><el-select v-model="typeForm.category" style="width:100%"><el-option v-for="(v,k) in CATEGORY" :key="k" :label="v" :value="k" /></el-select></el-form-item>
          <el-form-item label="状态"><el-switch v-model="typeForm.enabled" active-text="启用" inactive-text="停用" /></el-form-item>
          <el-form-item label="字段结构"><TypeFieldsEditor ref="fieldsEditor" v-model="typeFields" /></el-form-item>
        </el-form>
        <template #footer><el-button @click="typeEditVisible = false">取消</el-button><el-button type="primary" @click="submitType">保存</el-button></template>
      </el-dialog>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, CATEGORY, EQUIP_STATE, SERVICE_STATE, MAINT_PLAN_STATE, MAINT_RECORD_TYPE, money, store } from '../api';
import TypeFieldsEditor from '../components/TypeFieldsEditor.vue';
import QualificationSlots from '../components/QualificationSlots.vue';
import EquipmentPhoto from '../components/EquipmentPhoto.vue';

const rows = ref<any[]>([]);
const route = useRoute();
const types = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const loading = ref(false);
const saving = ref(false);
const keyword = ref('');
const status = ref('');
const typeFilter = ref('');
const ownerType = ref('');
const stats = reactive<any>({ total: 0, byStatus: {}, byOwner: {} });
/** 保管权口径：已分配客户且未退场（预占/在租/在途/退场中）；维修/保养/离线/报废归入其他 */
// 与后端 equipment-metrics 字典口径一致：分子=保管权在租；分母排除报废、停用
const ACTIVE_STATUS = ['RESERVED', 'RENTED', 'IN_TRANSIT', 'RETURNING'];
const EXCLUDED_DENOM = ['SCRAPPED', 'OFFLINE'];
const activeCount = computed(() => ACTIVE_STATUS.reduce((s, k) => s + Number(stats.byStatus?.[k] ?? 0), 0));
const eligibleTotal = computed(() => Math.max(1, Number(stats.total ?? 0) - EXCLUDED_DENOM.reduce((s, k) => s + Number(stats.byStatus?.[k] ?? 0), 0)));
const otherCount = computed(() => Math.max(0, Number(stats.total ?? 0) - activeCount.value - Number(stats.byStatus?.IDLE ?? 0)));
const utilization = computed(() => ((activeCount.value / eligibleTotal.value) * 100).toFixed(1));
/** 状态下拉仅列规范状态码，历史别名不重复出现 */
const STATUS_OPTIONS = Object.entries(EQUIP_STATE).filter(([k]) => !['IN_USE', 'DISPATCHING'].includes(k));
const certWarnings = ref<any[]>([]);
const detailVisible = ref(false);
const detail = ref<any>(null);
const detailTab = ref('profile');
const formVisible = ref(false);
const form = reactive<any>({ ownerType: 'SELF', category: 'EXCAVATOR', attributes: {}, leaseInUnit: 'MONTH' });
const lastType = ref('');
const certVisible = ref(false);
const certForm = reactive<any>({ certType: 'INSURANCE', warnDays: 30 });
const typesVisible = ref(false);
const typeEditVisible = ref(false);
const typeForm = reactive<any>({ enabled: true, category: 'EXCAVATOR' });
const typeFields = ref<any[]>([]);
const fieldsEditor = ref<any>();
const pendingFileMap = ref<Record<string, File>>({});

/** 证照类型 ↔ 附件类别一一对应；同一台设备同一证照类型只保留一份扫描件 */
const CERT_FILE_CATEGORY: Record<string, string> = {
  PLATE: 'LICENSE_PLATE', LICENSE: 'LICENSE_PLATE',
  INSPECT: 'INSPECTION',
  INSURANCE: 'INSURANCE',
  SPECIAL: 'SPECIAL_CERT',
  OPERATOR: 'OPERATOR_CERT', OPERATION: 'OPERATOR_CERT',
  ENV: 'ENV_CERT', MA: 'MA_CERT', EXPLOSION: 'EXPLOSION_CERT', ENTRY: 'ENTRY_PERMIT',
  OTHER: 'OTHER',
};
const certCategory = (row: any) => CERT_FILE_CATEGORY[String(row?.cert_type ?? '')] ?? 'OTHER';
const fileForCert = (row: any) => (detail.value?.files ?? []).find((f: any) => f.category === certCategory(row)) ?? null;

const certFileRow = ref<any>(null);
const certFileInput = ref<HTMLInputElement>();
function pickCertFile(row: any) { certFileRow.value = row; certFileInput.value?.click(); }

async function onCertFilePicked(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const row = certFileRow.value;
  const equipmentId = detail.value?.equipment?.id;
  if (!file || !row || !equipmentId) return;
  if (file.size > 20 * 1024 * 1024) return ElMessage.warning('文件超过 20MB，请压缩后重试');
  const category = certCategory(row);
  const existed = fileForCert(row);
  if (existed) await api.del(`/files/${existed.id}`).catch(() => null);
  try {
    await api.post('/upload', { file, bizType: 'equipment', bizId: String(equipmentId), category });
    ElMessage.success('证照附件已上传');
    await refreshDetail();
  } catch (e: any) { ElMessage.error(e?.message || '上传失败'); }
}

const certPreview = reactive<any>({ visible: false, name: '', url: '', kind: 'other', loading: false, fileId: '', category: '' });
const certPreviewUrls: string[] = [];

async function previewCertFile(row: any) {
  const file = fileForCert(row);
  if (!file) return;
  const name = String(file.name ?? '');
  const ext = (/\.([a-zA-Z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  certPreview.name = name;
  certPreview.fileId = String(file.id);
  certPreview.category = file.category;
  certPreview.kind = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext) ? 'image' : ext === 'pdf' ? 'pdf' : 'other';
  certPreview.url = '';
  certPreview.visible = true;
  if (certPreview.kind === 'other') return;
  certPreview.loading = true;
  try {
    const url = await api.fileObjectUrl(String(file.id));
    if (!url) throw new Error('no url');
    certPreview.url = url;
    certPreviewUrls.push(url);
  } catch { certPreview.kind = 'other'; } finally { certPreview.loading = false; }
}

async function downloadCertFile() {
  if (!certPreview.fileId) return;
  try { await api.downloadFile(certPreview.fileId, certPreview.name); } catch (e: any) { ElMessage.error(e?.message || '下载失败'); }
}

const lifeVisible = ref(false);
const lifeSaving = ref(false);
const lifeTab = ref('REQUEST');
const lifeForm = reactive<any>({ requestType: 'REPAIR', urgency: 'NORMAL', content: '', status: '', reason: '', planName: '', cycleType: 'HOURS', cycleValue: 250, nextDueHours: null, recordType: 'MAINTAIN', doneAt: '', hourMeter: null, cost: null, costBearer: 'COMPANY', handler: '' });
const allowedNext = computed<string[]>(() => EQ_TRANSITIONS[detail.value?.equipment.status] ?? []);

function openLifecycle(tab: string, presetType?: string) {
  Object.assign(lifeForm, { requestType: presetType ?? 'REPAIR', urgency: 'NORMAL', content: '', status: '', reason: '', planName: '', cycleType: 'HOURS', cycleValue: 250, nextDueHours: null, recordType: 'MAINTAIN', doneAt: '', hourMeter: null, cost: null, costBearer: 'COMPANY', handler: '' });
  lifeTab.value = tab;
  lifeVisible.value = true;
}

async function submitLife() {
  const eqId = detail.value?.equipment?.id;
  if (!eqId) return;
  lifeSaving.value = true;
  try {
    if (lifeTab.value === 'REQUEST') {
      if (!lifeForm.content?.trim()) return ElMessage.warning('请填写问题描述');
      await api.post('/execution/service-requests', { requestType: lifeForm.requestType, urgency: lifeForm.urgency, equipmentId: String(eqId), content: lifeForm.content });
      ElMessage.success('服务申请已提交，进入待受理流程');
    } else if (lifeTab.value === 'STATUS') {
      if (!lifeForm.status) return ElMessage.warning('请选择目标状态');
      await api.post(`/equipment/${eqId}/status`, { status: lifeForm.status, reason: lifeForm.reason });
      ElMessage.success('设备状态已变更');
    } else if (lifeTab.value === 'PLAN') {
      if (!lifeForm.planName?.trim()) return ElMessage.warning('请填写计划名称');
      await api.post(`/equipment/${eqId}/maintenance-plans`, { planName: lifeForm.planName, cycleType: lifeForm.cycleType, cycleValue: lifeForm.cycleValue, nextDueHours: lifeForm.nextDueHours ?? undefined });
      ElMessage.success('保养计划已登记');
    } else {
      await api.post(`/equipment/${eqId}/maintenance-records`, {
        recordType: lifeForm.recordType,
        doneAt: lifeForm.doneAt || undefined,
        hourMeter: lifeForm.hourMeter ?? undefined,
        cost: lifeForm.cost ?? undefined,
        costBearer: lifeForm.costBearer,
        handler: lifeForm.handler || undefined,
        content: lifeForm.content || undefined,
      });
      ElMessage.success(lifeForm.recordType === 'REPAIR' ? '维修完工记录已登记' : '保养记录已登记');
    }
    lifeVisible.value = false;
    await openDetail({ id: eqId });
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  } finally {
    lifeSaving.value = false;
  }
}

/** 与后端 cert_type 字典保持一致；LICENSE/OPERATION 为历史数据别名，仅用于展示兜底 */
const CERT_TYPE: Record<string, string> = {
  PLATE: '行驶证/号牌', INSPECT: '定期检验报告', INSURANCE: '交强险/保险单', SPECIAL: '特种设备使用登记证', OPERATOR: '操作手资格证',
  ENV: '环保登记/非道路机械编码', MA: '矿用产品安全标志（MA/KA）', EXPLOSION: '防爆合格证', ENTRY: '入井/通行许可',
  LICENSE: '行驶证', OPERATION: '操作证', OTHER: '其他',
};
/** 与 D-005 裁定表（packages/shared/compliance-rules.ts）的 CertCode 全量对齐：
 *  漏配 ENV/MA/EXPLOSION/ENTRY 会让挖掘机、宽体矿卡、井下设备在矿山项目永远无法补齐阻断型证照，直接卡死签约。 */
const CERT_OPTIONS = ['PLATE', 'INSPECT', 'INSURANCE', 'SPECIAL', 'ENV', 'MA', 'EXPLOSION', 'ENTRY', 'OPERATOR'];
/** 与后端设备状态机 EQ_TRANSITIONS 对齐：仅允许合法流转 */
const EQ_TRANSITIONS: Record<string, string[]> = {
  IDLE: ['RESERVED', 'RENTED', 'IN_TRANSIT', 'REPAIRING', 'MAINTENANCE', 'OFFLINE', 'SCRAPPED'],
  RESERVED: ['RENTED', 'IN_TRANSIT', 'IDLE', 'OFFLINE'],
  RENTED: ['RETURNING', 'IDLE', 'REPAIRING', 'IN_TRANSIT', 'OFFLINE'],
  RETURNING: ['IDLE', 'RENTED', 'IN_TRANSIT', 'REPAIRING', 'OFFLINE'],
  IN_TRANSIT: ['IDLE', 'RENTED', 'RESERVED', 'REPAIRING'],
  REPAIRING: ['IDLE', 'MAINTENANCE', 'SCRAPPED'],
  MAINTENANCE: ['IDLE', 'REPAIRING'],
  OFFLINE: ['IDLE', 'REPAIRING', 'SCRAPPED'],
  SCRAPPED: [],
};

/** 动态字段的显示名（后端按设备类型下发 label） */
const fieldLabel = (f: any) => String(f?.label ?? '');
const attrSchema = computed<any[]>(() => detail.value?.typeDef?.fields_schema ?? []);
const formSchema = computed<any[]>(() => types.value.find((t) => t.code === form.equipmentType)?.fields_schema ?? []);

/** 基础技术列仅作兼容存储；展示以设备类型的字段结构为准，避免不同机型字段混显。 */
const BASE_TECH_COLUMNS: Record<string, { label: string; unit?: string; col: string }> = {
  operatingWeight: { label: '整机重量', unit: 't', col: 'operating_weight' },
  ratedPower: { label: '额定功率', unit: 'kW', col: 'rated_power' },
  bucketCapacity: { label: '铲斗容量', unit: 'm³', col: 'bucket_capacity' },
  loadCapacity: { label: '额定载重', unit: 't', col: 'load_capacity' },
  ratedLoad: { label: '额定载重', unit: 't', col: 'load_capacity' },
  maxLift: { label: '最大起重量', unit: 't', col: 'max_lift' },
  dimensions: { label: '外形尺寸', col: 'dimensions' },
  emissionStandard: { label: '排放标准', col: 'emission_standard' },
  fuelType: { label: '燃料类型', col: 'fuel_type' },
};
const detailParams = computed<any[]>(() => {
  const eq = detail.value?.equipment;
  if (!eq) return [];
  const attrs = eq.attributes ?? {};
  const schema = detail.value?.typeDef?.fields_schema ?? [];
  const rows = schema.map((f: any) => {
    const base = BASE_TECH_COLUMNS[f.code];
    let value = attrs[f.code];
    if ((value === undefined || value === null || value === '') && base) value = eq[base.col];
    if (typeof value === 'boolean') value = value ? '是' : '否';
    return { label: (f?.label ?? ''), unit: (f?.unit ?? ''), value: value === undefined || value === null ? '' : String(value) };
  });
  if (rows.length) return rows;
  const seen = new Set<string>();
  return Object.values(BASE_TECH_COLUMNS)
    .filter((v) => (seen.has(v.col) ? false : (seen.add(v.col), true)))
    .map((v) => ({ label: (v?.label ?? ''), unit: (v?.unit ?? ''), value: eq[v.col] ? String(eq[v.col]) : '' }))
    .filter((x) => x.value);
});

const typeName = (row: any) => types.value.find((t) => t.code === row.equipment_type)?.name ?? CATEGORY[row.category] ?? row.category;
const formatAttr = (v: any) => (v === undefined || v === null || v === '' ? '—' : String(v));
const certLevel = (c: any) => {
  if (!c.expire_date) return 'NORMAL';
  const days = Math.floor((new Date(c.expire_date).getTime() - Date.now()) / 86400000);
  return days < 0 ? 'EXPIRED' : days <= (c.warn_days ?? 30) ? 'WARNING' : 'NORMAL';
};
function keyParams(row: any) {
  const a = row.attributes ?? {};
  const bucket = a.bucketCapacity ?? row.bucket_capacity;
  const load = a.loadCapacity ?? row.load_capacity;
  const lift = a.maxLift ?? row.max_lift;
  const power = row.rated_power ?? a.ratedPower;
  const parts = [];
  if (power) parts.push(`额定 ${Number(power)}kW`);
  if (bucket) parts.push(`斗容 ${Number(bucket)}m³`);
  if (load) parts.push(`载重 ${Number(load)}t`);
  if (lift) parts.push(`起重量 ${Number(lift)}t`);
  if (a.trackType) parts.push(a.trackType);
  if (row.operating_weight) parts.push(`整机 ${Number(row.operating_weight)}t`);
  return parts.join(' · ') || '待补录';
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/equipments?keyword=${encodeURIComponent(keyword.value)}&status=${status.value}&equipmentType=${typeFilter.value}&ownerType=${ownerType.value}&page=${page.value}&pageSize=${pageSize}`);
    rows.value = r.list ?? [];
    total.value = r.total ?? 0;
    Object.assign(stats, await api.get('/equipments/stats'));
  } finally { loading.value = false; }
}

async function loadTypes() { types.value = await api.get('/equipments/types'); }

async function openDetail(row: any) {
  try {
    detail.value = await api.get(`/equipments/${row.id}`);
  } catch (e: any) {
    // 数据范围外或无权限时给出明确提示，避免抽屉空白让人以为系统卡死
    detail.value = null;
    detailVisible.value = false;
    ElMessage.error(e?.message || '设备详情加载失败');
    return;
  }
  detailTab.value = 'profile';
  detailVisible.value = true;
}

async function refreshDetail() {
  if (!detail.value?.equipment?.id) return;
  try {
    detail.value = await api.get(`/equipments/${detail.value.equipment.id}`);
    await load();
  } catch { /* 保持当前视图，避免刷新失败关掉抽屉 */ }
}

function emptyForm() {
  pendingFileMap.value = {};
  Object.assign(form, {
    id: null, name: '', category: 'EXCAVATOR', equipmentType: '', brand: '', model: '', factoryYear: null,
    sn: '', engineNo: '', plateNo: '', assetNo: '', color: '', conditionGrade: '',
    operatingWeight: 0, ratedPower: 0, bucketCapacity: 0, loadCapacity: 0, maxLift: 0, dimensions: '',
    emissionStandard: '', fuelType: '', attributes: {},
    ownerType: 'SELF', ownerName: '', ownerContact: '', leaseInPrice: 0, leaseInUnit: 'MONTH', upstreamContractNo: '',
    purchaseDate: '', purchasePrice: 0, purchaseVendor: '', warrantyEnd: '',
    insuranceCompany: '', insuranceNo: '', gpsNo: '', hourMeterTotal: 0, nextMaintenanceHours: 0, remark: '',
  });
}

function openCreate() { emptyForm(); lastType.value = ''; formVisible.value = true; }

function openEdit(e: any) {
  emptyForm();
  Object.assign(form, {
    id: e.id, name: e.name, category: e.category, equipmentType: e.equipment_type, brand: e.brand, model: e.model,
    factoryYear: e.factory_year, sn: e.sn, engineNo: e.engine_no, plateNo: e.plate_no, assetNo: e.asset_no,
    color: e.color, conditionGrade: e.condition_grade, operatingWeight: Number(e.operating_weight ?? 0),
    ratedPower: Number(e.rated_power ?? 0), bucketCapacity: Number(e.bucket_capacity ?? 0),
    loadCapacity: Number(e.load_capacity ?? 0), maxLift: Number(e.max_lift ?? 0), dimensions: e.dimensions,
    emissionStandard: e.emission_standard, fuelType: e.fuel_type, attributes: e.attributes ?? {},
    ownerType: e.owner_type, ownerName: e.owner_name, ownerContact: e.owner_contact,
    leaseInPrice: Number(e.lease_in_price ?? 0), leaseInUnit: e.lease_in_unit ?? 'MONTH',
    purchaseDate: e.purchase_date ?? '', purchasePrice: Number(e.purchase_price ?? 0), purchaseVendor: e.purchase_vendor,
    warrantyEnd: e.warranty_end ?? '', insuranceCompany: e.insurance_company, insuranceNo: e.insurance_no,
    gpsNo: e.gps_no, hourMeterTotal: Number(e.meter_hours ?? 0), nextMaintenanceHours: Number(e.next_maintenance_hours ?? 0), remark: e.remark,
  });
  lastType.value = form.equipmentType;
  formVisible.value = true;
}

async function onTypeChange() {
  const t = types.value.find((x) => x.code === form.equipmentType);
  const old = form.attributes ?? {};
  const nextSchema = (t?.fields_schema ?? []) as any[];
  const nextCodes = new Set(nextSchema.map((f: any) => f.code));
  const dropped = Object.keys(old).filter((k) => old[k] !== undefined && old[k] !== '' && old[k] !== null && !nextCodes.has(k));
  // 切换类型：公共字段保留，专属字段清空；已有录入的专属字段被剔除时二次确认，取消则回退原类型
  if (dropped.length) {
    try {
      await ElMessageBox.confirm('切换设备类型后，不属于新类型的特色字段将被清空，设备名称/品牌/型号等公共字段保留。确认切换？', '类型切换确认', { type: 'warning', confirmButtonText: '切换并清空', cancelButtonText: '取消' });
    } catch {
      form.equipmentType = lastType.value;
      return;
    }
  }
  if (t) form.category = t.category;
  const next: Record<string, unknown> = {};
  for (const f of nextSchema) {
    if (old[f.code] !== undefined) next[f.code] = old[f.code];
  }
  form.attributes = next;
  for (const [code, def] of Object.entries(BASE_TECH_COLUMNS)) {
    if (!(code in next)) form[code] = def.col === 'emission_standard' || def.col === 'fuel_type' || def.col === 'dimensions' ? '' : null;
  }
  lastType.value = form.equipmentType;
}

function syncBaseColumns() {
  for (const [code, def] of Object.entries(BASE_TECH_COLUMNS)) {
    const v = form.attributes?.[code];
    if (v === undefined || v === null || v === '' || typeof v === 'boolean') continue;
    if (def.col === 'emission_standard' || def.col === 'fuel_type' || def.col === 'dimensions') form[code] = String(v);
    else form[code] = Number(v);
  }
}

async function uploadPending(equipmentId: string) {
  let failed = 0;
  for (const [category, file] of Object.entries(pendingFileMap.value ?? {})) {
    try {
      await api.post('/upload', { file, bizType: 'equipment', bizId: equipmentId, category });
    } catch { failed += 1; }
  }
  if (failed) ElMessage.warning(`${failed} 个附件上传失败，可在设备详情页重新上传`);
}

async function submitForm() {
  if (!form.name?.trim() || !form.brand?.trim() || !form.model?.trim()) return ElMessage.warning('设备名称、品牌、型号必填');
  if (!form.equipmentType) return ElMessage.warning('请选择设备类型');
  syncBaseColumns();
  const missing = formSchema.value.filter((f: any) => f.required && (form.attributes[f.code] === undefined || form.attributes[f.code] === '' || form.attributes[f.code] === null));
  if (missing.length) return ElMessage.warning(`类型必填项未填写：${missing.map((f: any) => (f?.label ?? '')).join('、')}`);
  if (form.ownerType === 'LEASE_IN') {
    if (!form.ownerName || !form.leaseInPrice || !form.leaseInUnit) return ElMessage.warning('转租设备必须填写上游机主、上游租金与计价单位');
    form.upstreamContractNo = form.upstreamContractNo || undefined;
  }
  saving.value = true;
  try {
    let equipmentId = form.id ? String(form.id) : '';
    if (form.id) {
      await api.put(`/equipments/${form.id}`, form);
    } else {
      const created: any = await api.post('/equipments', form);
      equipmentId = String(created?.id ?? created?.equipment?.id ?? '');
    }
    if (Object.keys(pendingFileMap.value ?? {}).length && equipmentId) await uploadPending(equipmentId);
    pendingFileMap.value = {};
    ElMessage.success(form.id ? '设备档案已更新' : '设备已建档入账');
    formVisible.value = false;
    await load();
    if (detailVisible.value && detail.value) await openDetail({ id: detail.value.equipment.id });
  } catch (e: any) { ElMessage.error(e.message); } finally { saving.value = false; }
}

function openCert(row?: any) {
  Object.assign(certForm, row
    ? {
      id: row.id, certType: row.cert_type ?? 'INSURANCE', certNo: row.cert_no ?? '', issueOrg: row.issue_org ?? '',
      startDate: (row.start_date ?? '').slice(0, 10), expireDate: (row.expire_date ?? '').slice(0, 10), warnDays: row.warn_days ?? 30,
    }
    : { id: undefined, certType: 'INSURANCE', certNo: '', issueOrg: '', startDate: '', expireDate: '', warnDays: 30 });
  certVisible.value = true;
}

async function submitCert() {
  if (!certForm.expireDate) return ElMessage.warning('请选择证照到期日期');
  try {
    if (certForm.id) {
      await api.put(`/equipments/certs/${certForm.id}`, certForm);
      ElMessage.success('证照已更新');
    } else {
      await api.post(`/equipments/${detail.value.equipment.id}/certs`, certForm);
      ElMessage.success('证照已登记');
    }
    certVisible.value = false;
    await openDetail({ id: detail.value.equipment.id });
  } catch (e: any) {
    ElMessage.error(e?.message || '证照保存失败');
  }
}

function editType(row: any) {
  Object.assign(typeForm, {
    id: row?.id, code: row?.code ?? '', name: row?.name ?? '', category: row?.category ?? 'EXCAVATOR',
    enabled: (row?.status ?? 'ENABLED') === 'ENABLED',
  });
  typeFields.value = JSON.parse(JSON.stringify(row?.fields_schema ?? []));
  typeEditVisible.value = true;
}

async function submitType() {
  if (!typeForm.code || !typeForm.name) return ElMessage.warning('编码与名称必填');
  const invalid = fieldsEditor.value?.validate?.();
  if (invalid) return ElMessage.warning(invalid);
  const fields = typeFields.value;
  try {
    const body = { code: typeForm.code, name: typeForm.name, category: typeForm.category, icon: '', status: typeForm.enabled ? 'ENABLED' : 'DISABLED', fieldsSchema: fields };
    if (typeForm.id) await api.put(`/equipments/types/${typeForm.id}`, body);
    else await api.post('/equipments/types', body);
    ElMessage.success('设备类型已保存');
    typeEditVisible.value = false;
    await loadTypes();
  } catch (e: any) { ElMessage.error(e.message); }
}

onMounted(async () => {
  await Promise.all([loadTypes(), load()]);
  certWarnings.value = await api.get('/equipments/cert-warnings');
  // 支持 /equipments/:id 直达设备详情（刷新、分享链接、外部跳转）
  const id = Number(route.params.id);
  if (id) await openDetail({ id: String(id) }).catch(() => undefined);
});
</script>

<style scoped>
.kpi-grid { margin-bottom: var(--space-6); }
.detail-head-main { display: flex; align-items: center; gap: var(--space-4); }
.cert-file-cell { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
.cert-file-name { border: 0; background: none; padding: 0; max-width: var(--dimension-110); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-xs); color: var(--color-accent); cursor: pointer; }
.cert-file-name:hover { text-decoration: underline; }
.cert-preview { min-height: var(--dimension-320); display: flex; align-items: center; justify-content: center; background: var(--color-surface-muted); border-radius: var(--radius-sm); overflow: hidden; }
.cert-preview img { max-width: 100%; max-height: 70vh; object-fit: contain; }
.cert-preview-frame { width: 100%; height: 70vh; border: 0; background: #fff; }
.cert-preview-empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); padding: var(--space-8); font-size: var(--font-size-xs); color: var(--color-text-tertiary); text-align: center; max-width: var(--dimension-480); line-height: var(--line-height-base); }
.head-actions { display: flex; gap: var(--space-2); }
.cell-title { font-weight: 500; color: var(--color-text-primary); }
.cell-sub { color: var(--color-text-tertiary); font-size: var(--font-size-xs); margin-top: var(--dimension-2); }
.one-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.param-line { font-size: var(--font-size-xs); color: var(--color-text-secondary); line-height: var(--line-height-base); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.link { color: var(--color-accent); font-size: var(--font-size-xs); white-space: nowrap; }
.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); flex-wrap: wrap; padding-bottom: var(--space-4); border-bottom: var(--dimension-1) solid var(--color-border); margin-bottom: var(--space-4); }
.detail-head .big { font-size: var(--font-size-lg); font-weight: 500; }
/* 英文态下 5 个操作按钮比中文长一倍，允许换行，避免顶出抽屉右边界 */
.detail-head-right { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; justify-content: flex-end; flex: 1 1 auto; min-width: 0; max-width: 100%; }
.section-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-primary); margin-bottom: var(--space-3); }
.info-grid { display: grid; grid-template-columns: var(--dimension-110) minmax(0, 1fr) var(--dimension-96) minmax(0, 1fr); column-gap: var(--space-4); row-gap: var(--space-3); font-size: var(--font-size-sm); }
.info-grid .k { color: var(--color-text-tertiary); }
.info-grid .v { color: var(--color-text-primary); min-width: 0; overflow-wrap: anywhere; }
.form-grid { column-gap: var(--space-5); }
.form-grid .span-2 { grid-column: 1 / -1; }
.upload-box { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); border: var(--dimension-1) dashed var(--color-border-strong); border-radius: var(--radius-md); background: var(--color-surface-muted); }
.upload-title { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.upload-sub { margin-top: var(--dimension-2); font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.upload-actions { flex: none; }
.pending-list { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
</style>





