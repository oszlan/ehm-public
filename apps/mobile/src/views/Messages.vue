<template>
  <div class="m-page">
    <section class="msg-head">
      <div class="msg-head-icon"><MIcon name="chat" :size="24" /></div>
      <div class="m-grow">
        <h1>消息与提醒</h1>
        <p>审批待办、业务预警和系统通知集中在这里</p>
      </div>
      <span class="msg-count">{{ rows.length }}</span>
    </section>

    <div class="msg-tools">
      <div class="chip-row">
        <button v-for="f in filters" :key="f.key" class="chip" :class="{ on: filter === f.key }" @click="filter = f.key">{{ f.label }}<em>{{ f.count }}</em></button>
      </div>
    </div>

    <section class="m-section">
      <div class="m-list">
        <button v-for="(m, i) in filtered" :key="i" class="msg-card" @click="go(m)">
          <span class="msg-mark" :class="m.type === 'TODO' ? 'is-todo' : m.level === 'DANGER' ? 'is-danger' : 'is-alert'">
            <MIcon :name="m.type === 'TODO' ? 'check' : 'alert'" :size="18" />
          </span>
          <span class="m-grow">
            <span class="msg-top">
              <StatusPill :tone="m.type === 'TODO' ? 'accent' : m.level === 'DANGER' ? 'danger' : 'warning'" :dot="false">{{ m.type === 'TODO' ? '待办' : '提醒' }}</StatusPill>
              <span class="m-meta">{{ shortTime(m.at) }}</span>
            </span>
            <strong>{{ m.title || '业务提醒' }}</strong>
            <span class="msg-desc">{{ m.desc || '点击查看详情' }}</span>
          </span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <div v-if="!filtered.length" class="m-empty">
          <span class="m-empty-icon"><MIcon name="chat" :size="28" /></span>
          <strong>暂无消息</strong>
          <span>审批任务和业务预警到达后，会集中展示在这里。</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api } from '../api';

const router = useRouter();
const rows = ref<any[]>([]);
const filter = ref('all');

const filters = computed(() => [
  { key: 'all', label: '全部', count: rows.value.length },
  { key: 'todo', label: '待办', count: rows.value.filter((m) => m.type === 'TODO').length },
  { key: 'alert', label: '提醒', count: rows.value.filter((m) => m.type !== 'TODO').length },
]);
const filtered = computed(() => rows.value.filter((m) => {
  if (filter.value === 'todo') return m.type === 'TODO';
  if (filter.value === 'alert') return m.type !== 'TODO';
  return true;
}));

function shortTime(v: string) {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function go(m: any) { if (m.route) router.push(m.route); }

onMounted(async () => {
  try { rows.value = await api.get('/messages'); } catch (e: any) { showToast(e.message); }
});
</script>

<style scoped>
.msg-head {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  display: flex;
  align-items: center;
  gap: var(--m-space-3);
  border-radius: var(--m-radius-card);
  background: var(--m-card-gradient);
  border: var(--m-border-width) solid var(--m-border);
  box-shadow: var(--m-shadow-raised);
}
.msg-head-icon { width: var(--m-space-9); height: var(--m-space-9); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); }
.msg-head h1 { margin: 0; font-size: var(--m-font-lg); color: var(--m-text-primary); }
.msg-head p { margin: var(--m-space-1) 0 0; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.msg-count { flex: none; width: var(--m-space-9); height: var(--m-space-9); display: grid; place-items: center; border-radius: 50%; background: var(--m-accent-soft); color: var(--m-accent-text); font-size: var(--m-font-md); font-weight: var(--m-weight-bold); font-variant-numeric: tabular-nums; }
.msg-tools { padding: var(--m-space-3) var(--m-page-padding) 0; }
.chip-row { display: flex; gap: var(--m-space-2); overflow-x: auto; padding-bottom: var(--m-space-1); }
.chip { flex: none; display: inline-flex; align-items: center; gap: var(--m-space-1); height: var(--m-space-8); padding: 0 var(--m-space-3); border-radius: var(--m-radius-pill); border: var(--m-border-width) solid var(--m-border); background: var(--m-surface-muted); color: var(--m-text-tertiary); font-size: var(--m-font-xs); font-weight: var(--m-weight-medium); }
.chip.on { background: var(--m-accent); border-color: transparent; color: var(--m-on-accent); box-shadow: var(--m-shadow-accent); }
.chip em { font-style: normal; font-size: var(--m-font-2xs); opacity: 0.75; }
.msg-card { width: 100%; display: flex; align-items: flex-start; gap: var(--m-space-3); padding: var(--m-space-4); text-align: left; border-radius: var(--m-radius-metric); background: var(--m-card-gradient); border: var(--m-border-width) solid var(--m-border); box-shadow: var(--m-shadow-card); }
.msg-mark { width: var(--m-space-8); height: var(--m-space-8); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); }
.msg-mark.is-todo { background: var(--m-accent-soft); color: var(--m-accent-text); }
.msg-mark.is-alert { background: var(--m-warning-soft); color: var(--m-warning); }
.msg-mark.is-danger { background: var(--m-danger-soft); color: var(--m-danger); }
.msg-card .m-grow { min-width: 0; display: flex; flex-direction: column; gap: var(--m-space-1); }
.msg-top { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); }
.msg-card strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); line-height: var(--m-line); }
.msg-desc { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); line-height: var(--m-line); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.msg-card > .m-icon { color: var(--m-text-weak); margin-top: var(--m-space-2); }
</style>
