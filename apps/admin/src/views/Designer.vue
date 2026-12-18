<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>流程设计器</h2>
        <div class="sub">拖拽编排审批路径，支持条件分支、并行分支/汇聚、会签与依次审批。发布生成新版本，在途实例继续走旧快照。</div>
      </div>
      <div class="head-actions">
        <el-select v-model="billType" :style="{ width: 'var(--dimension-240)'}" size="small" @change="loadTemplate">
          <el-option v-for="t in billTypes" :key="t.code" :label="`${t.name}（${t.code}）`" :value="t.code" />
        </el-select>
        <el-button size="small" @click="exportJson">导出 JSON</el-button>
        <el-button v-if="canDesign && !preview" size="small" @click="jsonInput?.click()">导入 JSON</el-button>
        <input ref="jsonInput" type="file" accept="application/json,.json" hidden @change="importJson" />
        <el-button v-if="canDesign && !preview" size="small" @click="clear">清空</el-button>
        <el-button size="small" :type="preview ? 'primary' : 'default'" @click="togglePreview">
          {{ preview ? '退出只读预览' : '只读预览' }}
        </el-button>
        <el-button v-if="canDesign" size="small" @click="openVersions">版本管理</el-button>
        <el-button v-if="canDesign" size="small" @click="simVisible = true">模拟运行</el-button>
        <el-button v-if="canPublish && !preview" type="primary" size="small" @click="publish">发布流程</el-button>
      </div>
    </div>

    <div v-if="preview" class="preview-banner">只读预览模式：节点、连线与属性均不可修改。</div>

    <div class="designer">
      <aside class="palette">
        <div class="pal-title">节点</div>
        <div v-for="p in palette" :key="p.type" class="pal-item" :class="{ disabled: preview }" draggable="true" @dragstart="onDragStart($event, p)">
          <span class="dot" :style="{ background: p.color }"></span>
          <div>
            <div class="pal-name">{{ p.label }}</div>
            <div class="pal-desc">{{ p.desc }}</div>
          </div>
        </div>
        <div class="pal-title" style="margin-top: var(--space-5)">连线</div>
        <div class="tip">拖动节点右侧圆点到另一个节点连线。点击连线可在右侧配置条件、默认出边或删除。</div>
        <div class="pal-title" style="margin-top: var(--space-5)">规则</div>
        <div class="tip">条件网关必须有且仅有一条默认出边；并行分叉需对应一个并行汇聚，分支数一致。</div>
        <div class="pal-title" style="margin-top: var(--space-5)">历史</div>
        <div class="tip">Ctrl+Z 撤销，Ctrl+Y 重做（保留最近 20 步）。</div>
      </aside>

      <div class="canvas" ref="canvasRef" @dragover.prevent @drop="onDrop" @click="clearSelection">
        <div class="zoom-bar" @click.stop>
          <button title="缩小" @click="setZoom(zoom - 0.1)">−</button>
          <span>{{ Math.round(zoom * 100) }}%</span>
          <button title="放大" @click="setZoom(zoom + 0.1)">＋</button>
          <button class="fit" @click="setZoom(1)">1:1</button>
          <button class="fit" @click="fitNodes">适应画布</button>
          <el-divider direction="vertical" />
          <button :class="{ active: layoutMode === 'vertical' }" class="fit" title="竖排" @click="relayout('vertical')">竖排</button>
          <button :class="{ active: layoutMode === 'horizontal' }" class="fit" title="横排" @click="relayout('horizontal')">横排</button>
        </div>
        <div class="stage" ref="stageRef" :style="{ zoom: zoom, minHeight: stageHeight + 'px' }">
          <svg class="edges">
            <g v-for="e in edges" :key="e.id" @click.stop="selectEdge(e)">
              <line :x1="portOut(e.from).x" :y1="portOut(e.from).y" :x2="portIn(e.to).x" :y2="portIn(e.to).y"
                :stroke="selectedEdge?.id === e.id ? 'var(--color-accent-strong)' : 'var(--color-designer-edge)'"
                :stroke-width="selectedEdge?.id === e.id ? 2.4 : 1.6" marker-end="url(#arrow)" />
              <text v-if="e.condition || e.isDefault" :x="(portOut(e.from).x + portIn(e.to).x) / 2" :y="(portOut(e.from).y + portIn(e.to).y) / 2 - 6"
                text-anchor="middle" class="edge-label">{{ e.isDefault ? '默认' : e.condition }}</text>
            </g>
            <line v-if="linking" :x1="linkStart.x" :y1="linkStart.y" :x2="mouse.x" :y2="mouse.y"
              stroke="var(--color-accent-strong)" stroke-dasharray="5 4" stroke-width="1.6" />
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--color-designer-edge)" />
              </marker>
            </defs>
          </svg>

          <div v-for="n in nodes" :key="n.id" class="node" :class="[n.type, { active: selected?.id === n.id, readonly: preview }]"
            :style="{ left: n.x + 'px', top: n.y + 'px' }" @mousedown.stop="startDrag($event, n)" @click.stop="selectNode(n)">
            <div class="node-head">
              <span class="node-type">{{ typeLabel(n.type) }}</span>
              <el-icon v-if="!preview" class="del" @click.stop="removeNode(n.id)"><Close /></el-icon>
            </div>
            <div class="node-name">{{ n.name }}</div>
            <div v-if="n.type === 'approve'" class="node-meta">{{ n.multiMode === 'AND' ? '会签' : n.multiMode === 'SEQ' ? '依次' : '或签' }} · {{ assigneeLabel(n) }}</div>
            <div v-else-if="n.type === 'condition'" class="node-meta">{{ conditionSummary(n) }}</div>
            <div v-else-if="n.type === 'parallelSplit'" class="node-meta">{{ `分叉 ${outgoing(n.id).length} 条 · 汇聚 ${n.joinKey || '未关联'}` }}</div>
            <div v-else-if="n.type === 'parallelJoin'" class="node-meta">{{ `汇聚键 ${n.joinKey || n.id}` }}</div>
            <div class="port in" @mouseup.stop="finishLink(n)"></div>
            <div class="port out" @mousedown.stop="startLink($event, n)"></div>
          </div>
        </div>

        <div class="hint-empty" v-if="!nodes.length">从左侧拖入节点开始编排</div>
      </div>

      <aside class="props">
        <div class="pal-title">属性</div>
        <template v-if="selected">
          <el-form label-position="top" size="small" :disabled="preview">
            <el-form-item label="节点名称"><el-input v-model="selected.name" /></el-form-item>
            <el-form-item label="节点类型">
              <el-select v-model="selected.type" style="width:100%" @change="onNodeTypeChange">
                <el-option v-for="p in palette" :key="p.type" :label="p.label" :value="p.type" />
              </el-select>
            </el-form-item>
            <template v-if="selected.type === 'approve'">
              <el-form-item label="审批人来源">
                <el-select v-model="selected.assigneeType" style="width:100%">
                  <el-option label="指定角色" value="ROLE" />
                  <el-option label="多角色（会签）" value="MULTI_ROLE" />
                  <el-option label="指定人员" value="SPECIFIC_USER" />
                  <el-option label="发起人上级" value="INITIATOR_MANAGER" />
                  <el-option label="客户管理员" value="CUSTOMER_ADMIN" />
                </el-select>
              </el-form-item>
              <el-form-item v-if="selected.assigneeType !== 'INITIATOR_MANAGER' && selected.assigneeType !== 'CUSTOMER_ADMIN'" label="角色编码 / 人员 ID">
                <el-input v-model="selected.assigneeValue" placeholder="多角色用英文逗号分隔" />
              </el-form-item>
              <el-form-item label="多人处理方式">
                <el-radio-group v-model="selected.multiMode">
                  <el-radio-button label="OR">或签</el-radio-button>
                  <el-radio-button label="AND">会签</el-radio-button>
                  <el-radio-button label="SEQ">依次</el-radio-button>
                </el-radio-group>
              </el-form-item>
              <el-form-item label="超时设置">
                <div class="timeout-row">
                  <el-input-number v-model="selected.timeoutHours" :min="0" :controls="false" placeholder="小时" style="width: 100%" />
                  <el-select v-model="selected.timeoutAction" style="width: 100%">
                    <el-option label="仅提醒" value="REMIND" /><el-option label="自动通过" value="AUTO_PASS" /><el-option label="升级" value="ESCALATE" />
                  </el-select>
                </div>
              </el-form-item>
            </template>
            <template v-if="selected.type === 'condition'">
              <div class="tip">条件网关按出边顺序匹配表达式，未命中时走默认出边。下方可编辑每条出边。</div>
            </template>
            <template v-if="selected.type === 'parallelSplit' || selected.type === 'parallelJoin'">
              <el-form-item label="汇聚键 joinKey">
                <el-select v-model="selected.joinKey" clearable style="width:100%" placeholder="选择并行汇聚节点">
                  <el-option v-for="n in nodes.filter(x => x.type === 'parallelJoin')" :key="n.id" :label="`${n.name}（${n.id}）`" :value="n.id" />
                </el-select>
              </el-form-item>
              <div class="tip">并行分叉的全部出边都会同时推进；汇聚节点需收到相同数量的分支才继续。</div>
            </template>
          </el-form>
        </template>
        <template v-else-if="selectedEdge">
          <div class="edge-title">{{ nodeName(selectedEdge.from) }} → {{ nodeName(selectedEdge.to) }}</div>
          <el-form label-position="top" size="small" :disabled="preview">
            <el-form-item label="条件表达式">
              <el-input v-model="selectedEdge.condition" type="textarea" :rows="3" placeholder="如：amount > 100000 && days >= 30" :disabled="selectedEdge.isDefault" />
            </el-form-item>
            <el-form-item label="优先级"><el-input-number v-model="selectedEdge.priority" :min="1" :controls="false" style="width:100%" /></el-form-item>
            <el-form-item label="默认出边"><el-switch v-model="selectedEdge.isDefault" /></el-form-item>
          </el-form>
          <el-button v-if="!preview" type="danger" plain size="small" @click="removeEdge(selectedEdge.id)">删除连线</el-button>
        </template>
        <div v-else class="tip">选中节点或连线后可编辑属性</div>

        <el-divider />
        <div class="pal-title">发布校验</div>
        <div class="check" v-for="c in checks" :key="c.text" :class="{ ok: c.ok }">
          <span>{{ c.ok ? '✓' : '×' }}</span>{{ c.text }}
        </div>
      </aside>
    </div>

    <el-drawer v-model="versionsVisible" title="版本管理" size="420px">
      <div class="tip" v-if="!currentId">当前为未保存草稿，发布后可查看版本历史。</div>
      <template v-else>
        <el-table :data="versions" size="small" row-key="id">
          <el-table-column label="版本" prop="version" width="80" />
          <el-table-column label="状态" prop="status" width="100" />
          <el-table-column label="更新时间" prop="updatedAt" />
        </el-table>
        <el-divider />
        <el-form label-position="top" size="small">
          <el-form-item label="选择对比版本">
            <el-select v-model="compareId" style="width:100%" placeholder="与当前版本比对">
              <el-option v-for="v in versions" :key="v.id" :label="`v${v.version}（${v.status}）`" :value="v.id" />
            </el-select>
          </el-form-item>
        </el-form>
        <el-button size="small" :disabled="!compareId" @click="runDiff">生成差异对比</el-button>
        <el-button size="small" type="danger" plain :disabled="!compareId" @click="doRollback">回滚该版本为新草稿</el-button>
        <div v-if="diffResult" class="diff-box">
          <div class="diff-summary">
            节点 +{{ diffResult.diff.summary.nodesAdded }} / -{{ diffResult.diff.summary.nodesRemoved }} / ~{{ diffResult.diff.summary.nodesChanged }}；
            连线 +{{ diffResult.diff.summary.edgesAdded }} / -{{ diffResult.diff.summary.edgesRemoved }} / ~{{ diffResult.diff.summary.edgesChanged }}
          </div>
          <div class="diff-group"><b>新增节点</b>
            <div v-for="n in diffResult.diff.addedNodes" :key="n.key" class="diff-line">+ {{ n.name || n.key }}</div>
            <div v-if="!diffResult.diff.addedNodes.length" class="diff-empty">无</div>
          </div>
          <div class="diff-group"><b>删除节点</b>
            <div v-for="n in diffResult.diff.removedNodes" :key="n.key" class="diff-line">- {{ n.name || n.key }}</div>
            <div v-if="!diffResult.diff.removedNodes.length" class="diff-empty">无</div>
          </div>
          <div class="diff-group"><b>变更节点</b>
            <div v-for="n in diffResult.diff.changedNodes" :key="n.key" class="diff-line">~ {{ n.name || n.key }}（{{ n.changedFields.join('、') }}）</div>
            <div v-if="!diffResult.diff.changedNodes.length" class="diff-empty">无</div>
          </div>
          <div class="diff-group"><b>新增连线</b>
            <div v-for="e in diffResult.diff.addedEdges" :key="e.key" class="diff-line">+ {{ e.key }}</div>
            <div v-if="!diffResult.diff.addedEdges.length" class="diff-empty">无</div>
          </div>
          <div class="diff-group"><b>删除连线</b>
            <div v-for="e in diffResult.diff.removedEdges" :key="e.key" class="diff-line">- {{ e.key }}</div>
            <div v-if="!diffResult.diff.removedEdges.length" class="diff-empty">无</div>
          </div>
          <div class="diff-group"><b>变更连线</b>
            <div v-for="e in diffResult.diff.changedEdges" :key="e.key" class="diff-line">~ {{ e.key }}（{{ e.changedFields.join('、') }}）</div>
            <div v-if="!diffResult.diff.changedEdges.length" class="diff-empty">无</div>
          </div>
        </div>
      </template>
    </el-drawer>

    <el-drawer v-model="simVisible" title="试运行（只走流程、不写业务数据）" size="460px">
      <el-form label-position="top" size="small">
        <el-form-item label="测试变量（JSON）">
          <el-input v-model="simVars" type="textarea" :rows="6" placeholder='{"amount": 12000, "days": 30}' />
        </el-form-item>
      </el-form>
      <el-button size="small" type="primary" @click="runSimulate">按当前画布模拟</el-button>
      <div v-if="simResult" class="diff-box">
        <div class="diff-group"><b>到达节点</b>
          <div class="diff-line">{{ simResult.reached.join(' → ') }}</div>
        </div>
        <div class="diff-group"><b>路径与审批人解析</b>
          <div v-for="t in simResult.trace" :key="t.key" class="diff-line">
            {{ t.name }}（{{ t.type }}）<span v-if="t.assigneePreview?.length">：{{ t.assigneePreview.map((a: any) => a.label || a.code || a.userId).join('、') }}</span>
          </div>
        </div>
        <div class="diff-group" v-if="simResult.warnings?.length"><b>警告</b>
          <div v-for="w in simResult.warnings" :key="w" class="diff-line warn">⚠ {{ w }}</div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../api';

type NodeType = 'start' | 'approve' | 'condition' | 'parallelSplit' | 'parallelJoin' | 'end';
interface Node { id: string; type: NodeType; name: string; x: number; y: number; assigneeType?: string; assigneeValue?: string; multiMode?: string; joinKey?: string; timeoutHours?: number; timeoutAction?: string }
interface Edge { id: string; from: string; to: string; condition?: string; priority?: number; isDefault?: boolean }
interface Snapshot { nodes: Node[]; edges: Edge[] }

const palette = [
  { type: 'start', label: '开始', desc: '发起节点，唯一', color: 'var(--color-success)' },
  { type: 'approve', label: '审批', desc: '可配或签 / 会签 / 依次', color: 'var(--color-brand-800)' },
  { type: 'condition', label: '条件分支', desc: '按表达式路由', color: 'var(--color-warning)' },
  { type: 'parallelSplit', label: '并行分叉', desc: '同时推进多条分支', color: 'var(--color-info)' },
  { type: 'parallelJoin', label: '并行汇聚', desc: '所有分支到齐后继续', color: 'var(--color-info)' },
  { type: 'end', label: '结束', desc: '归档节点', color: 'var(--color-text-tertiary)' },
];
const TYPE_IN: Record<string, NodeType> = { START: 'start', END: 'end', APPROVE: 'approve', CONDITION: 'condition', PARALLEL_SPLIT: 'parallelSplit', PARALLEL_JOIN: 'parallelJoin' };
const TYPE_OUT: Record<string, string> = { start: 'START', approve: 'APPROVE', condition: 'CONDITION', parallelSplit: 'PARALLEL_SPLIT', parallelJoin: 'PARALLEL_JOIN', end: 'END' };

const billTypes = ref<any[]>([]);
const billType = ref('');
const canDesign = computed(() => store.can('engine:flow:update') || store.can('engine:flow:create') || store.can('engine:flow:publish'));
const canPublish = computed(() => store.can('engine:flow:publish') || store.can('engine:flow:create'));
const nodes = ref<Node[]>([]);
const edges = ref<Edge[]>([]);
const selected = ref<Node | null>(null);
const selectedEdge = ref<Edge | null>(null);
const canvasRef = ref<HTMLElement>();
const stageRef = ref<HTMLElement>();
const linking = ref(false);
const linkFrom = ref<Node | null>(null);
const mouse = ref({ x: 0, y: 0 });
const linkStart = ref({ x: 0, y: 0 });
const zoom = ref(1);
const jsonInput = ref<HTMLInputElement>();
const stageHeight = computed(() => Math.max(600, ...nodes.value.map((n) => n.y + 170), 600));
const layoutMode = ref<'vertical' | 'horizontal'>('vertical');
const preview = ref(false);

// 撤销 / 重做（≥20 步）
const past: Snapshot[] = [];
const future: Snapshot[] = [];
const HISTORY_MAX = 20;
const clone = () => JSON.parse(JSON.stringify({ nodes: nodes.value, edges: edges.value }));
function pushHistory() {
  past.push(clone());
  if (past.length > HISTORY_MAX) past.shift();
  future.length = 0;
}
function applySnapshot(s: Snapshot) {
  nodes.value = JSON.parse(JSON.stringify(s.nodes));
  edges.value = JSON.parse(JSON.stringify(s.edges));
  selected.value = null; selectedEdge.value = null;
}
function undo() { if (!past.length) return; future.push(clone()); applySnapshot(past.pop()!); }
function redo() { if (!future.length) return; past.push(clone()); applySnapshot(future.pop()!); }

let dragNode: Node | null = null;
let dragOffset = { x: 0, y: 0 };

const typeLabel = (t: string) => ({ start: '开始', approve: '审批', condition: '条件分支', parallelSplit: '并行分叉', parallelJoin: '并行汇聚', end: '结束' } as any)[t] ?? t;
/** 角色码 → 中文角色名：节点卡片上直接显示 PROJECT_MANAGER 这类码值对业务人员没有意义 */
const ROLE_ZH: Record<string, string> = {
  SUPER_ADMIN: '超级管理员', ADMIN: '系统管理员', SALES: '业务员', PROJECT_MANAGER: '项目经理',
  FINANCE: '财务', OPS_DIRECTOR: '运营总监', GM: '总经理',
  CUSTOMER_ADMIN: '客户管理员', CUSTOMER_OPERATOR: '客户经办人',
};
const roleText = (code: string) => ROLE_ZH[String(code).trim()] ?? String(code).trim();
const assigneeLabel = (n: Node) => {
  if (n.assigneeType === 'MULTI_ROLE') {
    const codes = String(n.assigneeValue ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    return `多角色 ${codes.map(roleText).join('、')}`;
  }
  if (n.assigneeType === 'SPECIFIC_USER') return '指定人员';
  if (n.assigneeType === 'INITIATOR_MANAGER') return '发起人上级';
  if (n.assigneeType === 'CUSTOMER_ADMIN') return '客户管理员';
  return n.assigneeValue ? roleText(n.assigneeValue) : '未设置';
};
const outgoing = (id: string) => edges.value.filter((e) => e.from === id);
const incoming = (id: string) => edges.value.filter((e) => e.to === id);
const conditionSummary = (n: Node) => {
  const out = outgoing(n.id);
  return `${out.filter((e) => !e.isDefault).length} 条件 · ${out.some((e) => e.isDefault) ? '有默认' : '缺默认'}`;
};
const nodeName = (id: string) => nodes.value.find((n) => n.id === id)?.name ?? id;
const snap10 = (v: number) => Math.round(v / 10) * 10;

const checks = computed(() => {
  const conditions = nodes.value.filter((n) => n.type === 'condition');
  const splits = nodes.value.filter((n) => n.type === 'parallelSplit');
  const joins = nodes.value.filter((n) => n.type === 'parallelJoin');
  const start = nodes.value.find((n) => n.type === 'start');
  const reachable = new Set<string>();
  if (start) {
    const queue = [start.id];
    while (queue.length) {
      const cur = queue.shift()!;
      if (reachable.has(cur)) continue;
      reachable.add(cur);
      outgoing(cur).forEach((e) => queue.push(e.to));
    }
  }
  return [
    { ok: nodes.value.filter((n) => n.type === 'start').length === 1, text: '有且仅有一个开始节点' },
    { ok: !!start && outgoing(start.id).length === 1, text: '开始节点有且仅有一条出线' },
    { ok: nodes.value.filter((n) => n.type === 'end').length >= 1, text: '至少一个结束节点' },
    { ok: nodes.value.filter((n) => n.type === 'end').every((n) => incoming(n.id).length > 0 && outgoing(n.id).length === 0), text: '结束节点有入线且无出线' },
    { ok: nodes.value.filter((n) => n.type === 'approve').length >= 1, text: '至少一个审批节点' },
    { ok: nodes.value.filter((n) => n.type === 'approve').every((n) => n.assigneeValue || ['INITIATOR_MANAGER', 'CUSTOMER_ADMIN'].includes(n.assigneeType ?? '')), text: '审批节点均已配置审批人' },
    { ok: conditions.every((n) => { const o = outgoing(n.id); return o.filter((e) => e.isDefault).length === 1 && o.filter((e) => !e.isDefault).every((e) => !!e.condition); }), text: '条件分支均有且仅有一条默认边，其他边已配表达式' },
    { ok: splits.every((n) => !!n.joinKey && joins.some((j) => j.id === n.joinKey)), text: '并行分叉均已关联汇聚节点' },
    { ok: splits.every((n) => { const j = nodes.value.find((x) => x.id === n.joinKey); return j && outgoing(n.id).length === incoming(j.id).length; }), text: '并行分支数与汇聚入边数一致' },
    { ok: nodes.value.length > 0 && reachable.size === nodes.value.length, text: '所有节点均可从开始节点到达（无孤立节点）' },
    { ok: edges.value.length >= Math.max(0, nodes.value.length - 1), text: '节点连线完整' },
  ];
});

function canvasRect() { return (stageRef.value ?? canvasRef.value)?.getBoundingClientRect() ?? ({ left: 0, top: 0 } as any); }

function onDragStart(e: DragEvent, p: any) { if (preview) { e.preventDefault(); return; } e.dataTransfer?.setData('type', p.type); }

function onDrop(e: DragEvent) {
  if (preview) return;
  const type = e.dataTransfer?.getData('type') as NodeType;
  if (!type) return;
  pushHistory();
  const r = canvasRect();
  const count = nodes.value.filter((n) => n.type === type).length + 1;
  const node: Node = {
    id: `n_${type}_${Date.now()}`, type,
    name: type === 'start' ? '发起' : type === 'end' ? '结束' : type === 'condition' ? `条件分支${count}` : type === 'parallelSplit' ? `并行分叉${count}` : type === 'parallelJoin' ? `并行汇聚${count}` : `审批节点${count}`,
    x: snap10(Math.max(8, (e.clientX - r.left) / zoom.value - 75)), y: snap10(Math.max(8, (e.clientY - r.top) / zoom.value - 26)),
  };
  if (type === 'approve') Object.assign(node, { assigneeType: 'ROLE', assigneeValue: 'SALES_MGR', multiMode: 'OR' });
  if (type === 'parallelSplit') {
    const join = nodes.value.filter((n) => n.type === 'parallelJoin').sort((a, b) => Math.hypot(a.x - node.x, a.y - node.y) - Math.hypot(b.x - node.x, b.y - node.y))[0];
    node.joinKey = join?.id ?? '';
  }
  if (type === 'parallelJoin') {
    node.joinKey = node.id;
    const pending = nodes.value.find((n) => n.type === 'parallelSplit' && !n.joinKey);
    if (pending) pending.joinKey = node.id;
  }
  nodes.value.push(node);
  selectNode(node);
}

function startDrag(e: MouseEvent, n: Node) {
  if (preview) return;
  dragNode = n;
  const r = canvasRect();
  dragOffset = { x: (e.clientX - r.left) / zoom.value - n.x, y: (e.clientY - r.top) / zoom.value - n.y };
  window.addEventListener('mousemove', onDrag);
  window.addEventListener('mouseup', endDrag, { once: true });
}
function onDrag(e: MouseEvent) {
  if (!dragNode) return;
  const r = canvasRect();
  dragNode.x = snap10(Math.max(0, (e.clientX - r.left) / zoom.value - dragOffset.x));
  dragNode.y = snap10(Math.max(0, (e.clientY - r.top) / zoom.value - dragOffset.y));
}
function endDrag() { dragNode = null; window.removeEventListener('mousemove', onDrag); }

const portOut = (id: string) => { const n = nodes.value.find((x) => x.id === id); return n ? { x: n.x + 75, y: n.y + 92 } : { x: 0, y: 0 }; };
const portIn = (id: string) => { const n = nodes.value.find((x) => x.id === id); return n ? { x: n.x + 75, y: n.y } : { x: 0, y: 0 }; };

function startLink(e: MouseEvent, n: Node) {
  if (preview) return;
  linking.value = true; linkFrom.value = n; linkStart.value = { x: n.x + 75, y: n.y + 92 };
  const r = canvasRect(); mouse.value = { x: (e.clientX - r.left) / zoom.value, y: (e.clientY - r.top) / zoom.value };
  window.addEventListener('mousemove', onLinkMove);
  window.addEventListener('mouseup', cancelLink, { once: true });
}
function onLinkMove(e: MouseEvent) { const r = canvasRect(); mouse.value = { x: (e.clientX - r.left) / zoom.value, y: (e.clientY - r.top) / zoom.value }; }
function cancelLink() { window.removeEventListener('mousemove', onLinkMove); }

function finishLink(target: Node) {
  if (!linking.value || !linkFrom.value) return;
  if (linkFrom.value.id === target.id) return;
  if (!edges.value.some((e) => e.from === linkFrom.value!.id && e.to === target.id)) {
    pushHistory();
    edges.value.push({ id: `e_${Date.now()}`, from: linkFrom.value.id, to: target.id, priority: outgoing(linkFrom.value.id).length + 1 });
  }
  linking.value = false; linkFrom.value = null;
  window.removeEventListener('mousemove', onLinkMove);
}

async function removeNode(id: string) {
  if (preview) return;
  try {
    await ElMessageBox.confirm('删除该节点会同时删除其全部连线，确认删除？', '二次确认', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  pushHistory();
  nodes.value = nodes.value.filter((n) => n.id !== id);
  edges.value = edges.value.filter((e) => e.from !== id && e.to !== id);
  if (selected.value?.id === id) selected.value = null;
  if (selectedEdge.value && (selectedEdge.value.from === id || selectedEdge.value.to === id)) selectedEdge.value = null;
}
async function removeEdge(id: string) {
  if (preview) return;
  try {
    await ElMessageBox.confirm('确认删除该连线？', '二次确认', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  pushHistory();
  edges.value = edges.value.filter((e) => e.id !== id);
  if (selectedEdge.value?.id === id) selectedEdge.value = null;
}
function clear() { pushHistory(); nodes.value = []; edges.value = []; selected.value = null; selectedEdge.value = null; }
function clearSelection() { selected.value = null; selectedEdge.value = null; }
function selectNode(n: Node) { selected.value = n; selectedEdge.value = null; }
function selectEdge(e: Edge) { selectedEdge.value = e; selected.value = null; }

function onNodeTypeChange() {
  if (!selected.value) return;
  if (selected.value.type === 'approve' && !selected.value.assigneeType) Object.assign(selected.value, { assigneeType: 'ROLE', assigneeValue: 'SALES_MGR', multiMode: 'OR' });
  if ((selected.value.type === 'parallelSplit' || selected.value.type === 'parallelJoin') && !selected.value.joinKey) selected.value.joinKey = selected.value.id;
}

const currentId = ref<string>('');
const versionsVisible = ref(false);
const versions = ref<any[]>([]);
const compareId = ref<string>('');
const diffResult = ref<any>(null);

function defaultTemplate() {
  return {
    nodes: [
      { id: 'n_start', type: 'start' as NodeType, name: '发起', x: 240, y: 40 },
      { id: 'n_a1', type: 'approve' as NodeType, name: '业务主管审核', x: 240, y: 180, assigneeType: 'ROLE', assigneeValue: 'SALES_MGR', multiMode: 'OR' },
      { id: 'n_a2', type: 'approve' as NodeType, name: '财务会签', x: 240, y: 320, assigneeType: 'MULTI_ROLE', assigneeValue: 'FIN,GM', multiMode: 'AND' },
      { id: 'n_end', type: 'end' as NodeType, name: '归档', x: 240, y: 460 },
    ],
    edges: [
      { id: 'e1', from: 'n_start', to: 'n_a1', priority: 1 },
      { id: 'e2', from: 'n_a1', to: 'n_a2', priority: 1 },
      { id: 'e3', from: 'n_a2', to: 'n_end', priority: 1 },
    ],
  };
}

async function loadTemplate() {
  const tpls = await api.get('/templates');
  const t = tpls.find((x: any) => x.bill_type === billType.value || x.code === `FLOW_${billType.value}`);
  currentId.value = t?.id ? String(t.id) : '';
  if (!t || !t.graph?.nodes?.length) {
    const d = defaultTemplate();
    nodes.value = d.nodes; edges.value = d.edges; layoutMode.value = 'vertical';
  } else {
    nodes.value = t.graph.nodes.map((n: any) => ({ ...n, type: TYPE_IN[String(n.type).toUpperCase()] ?? 'approve' }));
    edges.value = t.graph.edges ?? [];
  }
  selected.value = null; selectedEdge.value = null;
  await nextTick();
  fitNodes();
}

function setZoom(v: number) {
  zoom.value = Math.min(2, Math.max(0.1, Math.round(v * 10) / 10));
}

function relayout(mode: 'vertical' | 'horizontal') {
  layoutMode.value = mode;
  const list = nodes.value;
  if (!list.length) return;
  const w = canvasRef.value?.clientWidth ?? 880;
  if (mode === 'vertical') {
    const centerX = Math.max(20, Math.round((w - 150) / 2));
    list.forEach((n, i) => { n.x = centerX; n.y = 44 + i * 150; });
  } else {
    const centerY = Math.max(40, Math.round((stageRef.value?.clientHeight ?? 300) / 2));
    list.forEach((n, i) => { n.x = 40 + i * 200; n.y = centerY; });
  }
}

function fitNodes() {
  zoom.value = 1;
  relayout(layoutMode.value);
}

function togglePreview() {
  preview.value = !preview.value;
  ElMessage.info(preview.value ? '已进入只读预览' : '已退出只读预览');
}

async function openVersions() {
  versionsVisible.value = true;
  diffResult.value = null; compareId.value = '';
  if (!currentId.value) return;
  versions.value = await api.getRaw(`/engine/flow-schemas/${currentId.value}/versions`);
}

async function runDiff() {
  if (!currentId.value || !compareId.value) return;
  diffResult.value = await api.getRaw(`/engine/flow-schemas/${currentId.value}/diff?compare=${compareId.value}`);
}

async function doRollback() {
  if (!compareId.value) return;
  await ElMessageBox.confirm('回滚将基于所选历史版本复制为一个新的草稿版本，不覆盖在途实例，确认继续？', '回滚确认', { type: 'warning' });
  await api.postRaw(`/engine/flow-schemas/${compareId.value}/rollback`);
  ElMessage.success('已生成回滚草稿，请在列表中核对新版本');
  await openVersions();
}

function buildSchema() {
  return {
    code: `FLOW_${billType.value}`,
    name: `FLOW_${billType.value}`,
    version: 1,
    nodes: nodes.value.map((n) => {
      const node: any = { key: n.id, name: n.name, type: TYPE_OUT[n.type] ?? 'APPROVE', x: n.x, y: n.y };
      if (n.type === 'approve') {
        if (n.assigneeType === 'SPECIFIC_USER') node.assignee = { type: 'USER', userIds: [String(n.assigneeValue ?? '')] };
        else if (n.assigneeType === 'INITIATOR_MANAGER') node.assignee = { type: 'INITIATOR_LEADER' };
        else if (n.assigneeType === 'CUSTOMER_ADMIN') node.assignee = { type: 'CUSTOMER_ADMIN' };
        else node.assignee = { type: 'ROLE', code: String(n.assigneeValue ?? '') };
        node.multi = { mode: n.multiMode === 'AND' ? 'ALL' : n.multiMode === 'SEQ' ? 'SEQUENTIAL' : 'SINGLE' };
        if (n.timeoutHours) node.timeout = { hours: Number(n.timeoutHours), action: n.timeoutAction ?? 'REMIND' };
      }
      if (n.type === 'parallelSplit' || n.type === 'parallelJoin') node.joinKey = n.joinKey || n.id;
      return node;
    }),
    edges: edges.value.map((e, i) => ({ from: e.from, to: e.to, priority: e.priority ?? i + 1, ...(e.condition ? { condition: e.condition } : {}), ...(e.isDefault ? { isDefault: true } : {}) })),
    settings: { rejectTo: 'START', allowWithdraw: true, allowTransfer: true, allowAddSign: true },
  };
}

const simVisible = ref(false);
const simVars = ref('{\n  "amount": 12000,\n  "days": 30\n}');
const simResult = ref<any>(null);

async function runSimulate() {
  let variables: Record<string, unknown> = {};
  try { variables = simVars.value ? JSON.parse(simVars.value) : {}; } catch { return ElMessage.error('测试变量 JSON 格式非法'); }
  simResult.value = await api.postRaw('/engine/flow-schemas/simulate', { schema: buildSchema(), variables });
}

async function publish() {
  const fail = checks.value.find((c) => !c.ok);
  if (fail) return ElMessage.warning(`校验未通过：${fail.text}`);
  const t = billTypes.value.find((x) => x.code === billType.value);
  try {
    const r = await api.post('/templates', { billType: billType.value, name: t?.name ? `${t.name}流程` : '审批流程', graph: { nodes: nodes.value, edges: edges.value } });
    currentId.value = String(r.id ?? currentId.value);
    if (r.unchanged) ElMessage.info(`流程图与当前 v${r.version} 一致，未生成新版本`);
    else ElMessage.success(`已发布 v${r.version ?? ''}，新发起的单据立即生效`);
  } catch (e: any) {
    ElMessage.error(e?.message || '发布失败');
  }
}

function exportJson() {
  const payload = { format: 'equiphare-flow/1.0', billType: billType.value, nodes: nodes.value, edges: edges.value };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `flow-${billType.value || 'draft'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importJson(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  (ev.target as HTMLInputElement).value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new Error('文件缺少 nodes / edges');
    pushHistory();
    nodes.value = data.nodes.map((n: any) => ({ ...n, id: String(n.id ?? n.key ?? ''), type: TYPE_IN[String(n.type).toUpperCase()] ?? n.type }));
    edges.value = data.edges.map((e: any, i: number) => ({ ...e, id: e.id ?? `e${i + 1}`, from: String(e.from), to: String(e.to) }));
    selected.value = null; selectedEdge.value = null;
    await nextTick(); fitNodes();
    ElMessage.success('流程已导入，请核对后发布');
  } catch (e: any) {
    ElMessage.error(`导入失败：${e.message}`);
  }
}

function onKeydown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected.value) { e.preventDefault(); removeNode(selected.value.id); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEdge.value) { e.preventDefault(); removeEdge(selectedEdge.value.id); }
}
window.addEventListener('keydown', onKeydown);

function onWheel(e: WheelEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  setZoom(zoom.value + (e.deltaY < 0 ? 0.1 : -0.1));
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  canvasRef.value?.removeEventListener('wheel', onWheel);
});

onMounted(async () => {
  billTypes.value = await api.get('/bill-types');
  if (!billType.value || !billTypes.value.some((t) => t.code === billType.value)) {
    billType.value = billTypes.value[0]?.code ?? '';
  }
  await loadTemplate();
  canvasRef.value?.addEventListener('wheel', onWheel, { passive: false });
});
</script>

<style scoped>
.head-actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.page-head { flex-wrap: wrap; row-gap: var(--space-3); }
.page-head > div:first-child { min-width: 0; flex: 1 1 480px; }
.page-head .sub { max-width: 100%; }
.head-actions :deep(.el-button) { padding-left: var(--space-3); padding-right: var(--space-3); }
.preview-banner { margin: 0 0 var(--space-3); padding: var(--space-2) var(--space-3); background: var(--color-surface-muted); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.designer { display: grid; grid-template-columns: var(--dimension-220) minmax(0, 1fr) var(--dimension-290); gap: var(--space-3); height: calc(100vh - var(--dimension-150)); }
.palette, .props { background: var(--color-surface); border-radius: var(--radius-lg); padding: var(--space-4); box-shadow: var(--shadow-sm); overflow-y: auto; }
.pal-title { font-size: var(--font-size-xs); color: var(--color-text-tertiary); letter-spacing: var(--dimension-1); margin-bottom: var(--space-2); font-weight: 500; }
.pal-item { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-3); cursor: grab; background: var(--color-surface-muted); min-height: var(--dimension-52); }
.pal-item.disabled { opacity: 0.5; cursor: not-allowed; }
.pal-item:hover { border-color: var(--color-border-strong); background: var(--color-surface-hover); }
.pal-name { font-size: var(--font-size-sm); color: var(--color-text-primary); line-height: var(--line-height-base); }
.pal-desc { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-top: var(--dimension-2); line-height: var(--line-height-base); }
.dot { width: var(--dimension-8); height: var(--dimension-8); border-radius: 50%; margin-top: var(--dimension-4); flex: none; }
.tip { font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-relaxed); }
.canvas { position: relative; min-width: 0; background: var(--color-surface); border-radius: var(--radius-lg); overflow: auto; box-shadow: var(--shadow-sm); background-image: radial-gradient(var(--color-designer-grid) var(--dimension-1), transparent var(--dimension-1)); background-size: var(--dimension-18) var(--dimension-18); }
.zoom-bar { position: sticky; top: var(--space-2); z-index: 5; margin-left: auto; margin-right: var(--space-2); width: fit-content; display: flex; align-items: center; gap: var(--space-1); padding: var(--dimension-4); background: var(--color-surface-elevated); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-pill); box-shadow: var(--shadow-sm); font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.zoom-bar button { border: 0; background: transparent; color: var(--color-text-primary); width: var(--dimension-24); height: var(--dimension-24); border-radius: var(--radius-pill); cursor: pointer; font-size: var(--font-size-sm); }
.zoom-bar button:hover { background: var(--color-surface-hover); }
.zoom-bar button.active { background: var(--color-accent-overlay); color: var(--color-accent-strong); }
.zoom-bar .fit { width: auto; padding: 0 var(--space-2); font-size: var(--font-size-xs); }
.zoom-bar span { min-width: var(--dimension-38); text-align: center; font-variant-numeric: tabular-nums; }
.stage { position: relative; width: 100%; min-width: 100%; height: 100%; min-height: var(--dimension-600); }
.edges { position: absolute; inset: 0; width: 100%; height: 100%; }
.edge-label { font-size: var(--font-size-xs); fill: var(--color-text-secondary); }
.node { position: absolute; width: var(--dimension-150); box-sizing: border-box; background: var(--color-surface); border: var(--dimension-1) solid var(--color-border-strong); border-radius: var(--radius-md); padding: var(--space-2) var(--space-3) var(--space-3); cursor: move; box-shadow: var(--shadow-sm); user-select: none; }
.node.readonly { cursor: default; }
.node.active { border-color: var(--color-accent-strong); box-shadow: 0 0 0 var(--dimension-2) var(--color-accent-overlay); }
.node.start { border-left: var(--dimension-3) solid var(--color-success); }
.node.end { border-left: var(--dimension-3) solid var(--color-chart-axis); }
.node.approve { border-left: var(--dimension-3) solid var(--color-brand-800); }
.node.condition { border-left: var(--dimension-3) solid var(--color-warning); }
.node.parallelSplit, .node.parallelJoin { border-left: var(--dimension-3) solid var(--color-info); }
.node-head { display: flex; justify-content: space-between; align-items: center; }
.node-type { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.del { cursor: pointer; color: var(--color-border-strong); font-size: var(--font-size-xs); }
.node-name { font-size: var(--font-size-sm); color: var(--color-text-primary); margin-top: var(--dimension-2); font-weight: 500; }
.node-meta { font-size: var(--font-size-xs); color: var(--color-text-secondary); margin-top: var(--dimension-2); }
.port { position: absolute; width: var(--dimension-10); height: var(--dimension-10); border-radius: 50%; background: var(--color-surface); border: var(--dimension-2) solid var(--color-designer-edge); left: calc(50% - var(--dimension-5)); cursor: crosshair; }
.port.in { top: calc(var(--dimension-5) * -1); }
.port.out { top: auto; bottom: calc(var(--dimension-5) * -1); background: var(--color-accent-strong); border-color: var(--color-accent-strong); }
.hint-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--color-text-tertiary); font-size: var(--font-size-sm); pointer-events: none; }
.check { font-size: var(--font-size-xs); color: var(--color-danger); line-height: var(--line-height-relaxed); }
.check.ok { color: var(--color-success); }
.check span { display: inline-block; width: var(--dimension-16); }
.edge-title { font-size: var(--font-size-sm); font-weight: 500; margin-bottom: var(--space-3); }
.timeout-row { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); width: 100%; }
.diff-box { margin-top: var(--space-3); display: flex; flex-direction: column; gap: var(--space-3); }
.diff-summary { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.diff-group b { font-size: var(--font-size-xs); color: var(--color-text-primary); }
.diff-line { font-size: var(--font-size-xs); color: var(--color-text-secondary); line-height: var(--line-height-relaxed); }
.diff-line.warn { color: var(--color-warning); }
.diff-empty { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
@media (max-width: 1360px) { .designer { grid-template-columns: var(--dimension-190) minmax(0, 1fr) var(--dimension-250); } }
@media (max-width: 980px) { .designer { grid-template-columns: minmax(0, 1fr); height: auto; } .canvas { height: var(--dimension-500); } }
</style>
