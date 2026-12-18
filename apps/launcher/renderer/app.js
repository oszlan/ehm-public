const api = window.launcher;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

let state = null;
let activeView = 'overview';
let activeLog = 'api';
let connectionDirty = false;
let backupDirty = false;
let launcherLoaded = false;
let busy = false;
let toastSeq = 0;

const ICONS = {
  admin: '<path d="M4 5h16v12H4z"/><path d="M8 9h8M8 13h5"/><path d="M9 21h6"/>',
  mobile: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  lan: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  public: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a14 14 0 0 1 0 16M12 4a14 14 0 0 0 0 16"/>',
  backup: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  safety: '<path d="M12 3l7 3v6c0 4.2-2.9 7.3-7 9-4.1-1.7-7-4.8-7-9V6l7-3Z"/><path d="m9 12 2 2 4-4"/>',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatClock(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString('zh-CN', { hour12: false });
}

function formatUptime(startedAt) {
  if (!startedAt) return '—';
  const diff = Date.now() - new Date(startedAt).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '—';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '< 1 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return `${hours} 小时 ${rest} 分`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function toast(message, type = 'info', duration = 3200) {
  const item = document.createElement('div');
  item.className = `toast${type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : ''}`;
  item.textContent = message;
  const stack = $('#toastStack');
  stack.appendChild(item);
  const seq = ++toastSeq;
  setTimeout(() => {
    if (!item.isConnected) return;
    item.style.opacity = '0';
    item.style.transform = 'translateY(6px)';
    setTimeout(() => item.remove(), 180);
  }, duration + seq * 2);
}

function setBusy(value, label = '正在执行…') {
  busy = value;
  $('#busyText').textContent = label;
  $('#busyOverlay').classList.toggle('is-visible', value);
  $('#busyOverlay').setAttribute('aria-hidden', String(!value));
}

function confirmDialog(title, text, confirmLabel = '确认', danger = true) {
  return new Promise((resolve) => {
    const backdrop = $('#modalBackdrop');
    $('#modalTitle').textContent = title;
    $('#modalText').textContent = text;
    $('#modalConfirm').textContent = confirmLabel;
    $('#modalConfirm').className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    backdrop.classList.add('is-visible');
    backdrop.setAttribute('aria-hidden', 'false');

    const cleanup = () => {
      backdrop.classList.remove('is-visible');
      backdrop.setAttribute('aria-hidden', 'true');
      $('#modalCancel').removeEventListener('click', cancel);
      $('#modalConfirm').removeEventListener('click', accept);
      document.removeEventListener('keydown', onKey);
    };
    const cancel = () => { cleanup(); resolve(false); };
    const accept = () => { cleanup(); resolve(true); };
    const onKey = (event) => {
      if (event.key === 'Escape') cancel();
      if (event.key === 'Enter') accept();
    };
    $('#modalCancel').addEventListener('click', cancel);
    $('#modalConfirm').addEventListener('click', accept);
    document.addEventListener('keydown', onKey);
    setTimeout(() => $('#modalCancel').focus(), 30);
  });
}

async function run(label, task, options = {}) {
  if (busy) return null;
  setBusy(true, label);
  try {
    const result = await task();
    const skipped = result && result.skipped;
    if (options.success !== false && !skipped) toast(options.toast || `${label}完成`, 'success');
    if (result?.warning) toast(result.warning, 'info', 6500);
    if (skipped) toast(result.message || `${label}已跳过`);
    return result;
  } catch (error) {
    toast(error?.message || `${label}失败`, 'error', 5200);
    return null;
  } finally {
    setBusy(false);
    await refreshState();
  }
}

async function refreshState() {
  try {
    const next = await api.getState();
    render(next);
  } catch (error) {
    toast(`读取状态失败：${error.message}`, 'error');
  }
}

function totalServices(config = state?.config) {
  return config?.tunnel?.enabled === false ? 2 : 3;
}

function render(next) {
  if (!next) return;
  state = next;
  const cfg = next.config || {};
  const services = next.services || {};
  const mysql = services.mysql || {};
  const apiSvc = services.api || {};
  const tunnel = services.tunnel || {};

  const active = [mysql.running, apiSvc.healthy, tunnel.enabled !== false ? tunnel.running : null]
    .filter(Boolean).length;
  const total = totalServices(cfg);
  const allRunning = active === total;

  $('#navBadge').textContent = `${active}/${total}`;
  const topDot = $('#topStatusDot');
  const heroPulse = $('#heroPulse');
  const dotClass = next.busy ? 'is-warn' : allRunning ? 'is-running' : active > 0 ? 'is-warn' : 'is-idle';
  topDot.className = `status-dot ${dotClass}`;
  heroPulse.className = `pulse ${dotClass}`;
  $('#topStatusText').textContent = next.busy
    ? `正在${next.busy}`
    : allRunning ? '全部服务运行中' : active > 0 ? '部分服务运行中' : '服务未启动';
  $('#heroStateCount').textContent = `${active} / ${total}`;
  $('#heroStateText').textContent = next.busy
    ? `正在${next.busy}`
    : allRunning ? '运行稳定' : active > 0 ? '存在待启动服务' : '服务已停止';
  $('#heroStateHint').textContent = allRunning
    ? 'API、数据库与隧道均已就绪'
    : active > 0 ? '可点击「启动全部服务」补齐' : '点击下方按钮一键拉起';
  $('#actionMeta').textContent = next.now ? `状态更新于 ${formatClock(next.now)}` : '等待操作';

  renderService('mysql', {
    running: Boolean(mysql.running),
    status: mysql.running ? (mysql.external ? '运行中 · 已接管' : '运行中') : '已停止',
    stateClass: mysql.running ? 'is-running' : '',
    facts: [`${cfg.mysql?.port ?? '—'}`, mysql.external ? '外部' : '启动器', formatUptime(mysql.startedAt)],
    note: mysql.running
      ? `${cfg.mysql?.host || '127.0.0.1'}:${cfg.mysql?.port || '—'} · 数据库 ${cfg.mysql?.database || '—'}`
      : '数据库未启动，API 与备份功能不可用。',
  });

  renderService('api', {
    running: Boolean(apiSvc.healthy),
    status: apiSvc.healthy ? (apiSvc.external ? '健康 · 已接管' : '健康') : apiSvc.running ? '异常' : '已停止',
    stateClass: apiSvc.healthy ? 'is-running' : apiSvc.running ? 'is-error' : '',
    facts: [`${cfg.api?.port ?? '—'}`, apiSvc.healthy ? '通过' : apiSvc.running ? '失败' : '—', formatUptime(apiSvc.startedAt)],
    note: apiSvc.healthy
      ? `健康检查通过${apiSvc.version ? ` · v${apiSvc.version}` : ''}${apiSvc.external ? ' · 检测到外部进程' : ''}`
      : apiSvc.running ? '端口已占用，但 /api/v1/health 未返回正常。' : '后台、H5 与接口均不可访问。',
  });

  renderService('tunnel', {
    running: Boolean(tunnel.running),
    status: tunnel.enabled === false ? '未启用' : tunnel.running ? (tunnel.external ? '运行中 · 已接管' : '运行中') : tunnel.error ? '启动失败' : '已停止',
    stateClass: tunnel.enabled === false ? 'is-warn' : tunnel.running ? 'is-running' : tunnel.error ? 'is-error' : '',
    facts: [tunnel.running ? '在线' : tunnel.enabled === false ? '关闭' : '离线', tunnel.url ? '已分配' : '—', formatUptime(tunnel.startedAt)],
    note: tunnel.enabled === false
      ? '公网隧道未启用，仅本机与局域网可访问。'
      : tunnel.running
        ? `公网地址：${tunnel.url || '等待分配…'}`
        : tunnel.error
          ? `启动失败：${String(tunnel.error).split('\n')[0]}`
          : '未启动，异地客户暂时无法访问。',
  });

  renderAccess(next);
  renderPreview(next);
  renderConfig(cfg);

  if (activeView === 'backup') refreshBackups();
}

function renderService(name, view) {
  const card = document.querySelector(`.service-card[data-service="${name}"]`);
  if (!card) return;
  card.classList.toggle('is-running', Boolean(view.running));
  card.classList.toggle('is-error', view.stateClass === 'is-error');
  const pill = card.querySelector('[data-role="status"]');
  pill.textContent = view.status;
  pill.className = `status-pill ${view.stateClass}`;
  card.querySelectorAll('[data-role="port"]')[0].textContent = view.facts[0] || '—';
  card.querySelectorAll('[data-role="pid"]')[0].textContent = view.facts[1] || '—';
  card.querySelectorAll('[data-role="uptime"]')[0].textContent = view.facts[2] || '—';
  const note = card.querySelector('[data-role="note"]');
  note.textContent = view.note;
  note.title = view.note;
}

function renderAccess(next) {
  const running = Boolean(next.services?.api?.healthy);
  const urls = next.urls || {};
  const rows = [
    { key: 'localAdmin', icon: 'admin', title: '本机后台', hint: '管理员与业务人员后台' },
    { key: 'localMobile', icon: 'mobile', title: '本机手机 H5', hint: '随身工作台调试入口' },
    { key: 'lanAdmin', icon: 'lan', title: '局域网后台', hint: `手机与电脑同一网络 · ${next.lan || '—'}` },
    { key: 'publicAdmin', icon: 'public', title: '公网后台', hint: '异地客户访问 · 隧道启动后可用' },
  ];
  const list = $('#accessList');
  list.innerHTML = rows.map((row) => {
    const url = urls[row.key] || '';
    const disabled = !url || !running;
    return `
      <div class="access-row${disabled ? ' is-disabled' : ''}">
        <span class="access-icon"><svg viewBox="0 0 24 24">${ICONS[row.icon]}</svg></span>
        <div class="access-copy"><strong>${row.title}</strong><small title="${escapeHtml(url)}">${escapeHtml(url || '服务未启动')}</small></div>
        <button class="access-open" data-url="${escapeHtml(url)}" ${disabled ? 'disabled' : ''}>打开</button>
      </div>`;
  }).join('');
  list.querySelectorAll('.access-open').forEach((button) => {
    button.addEventListener('click', () => {
      const url = button.dataset.url;
      if (url) api.openUrl(url).catch((error) => toast(error.message, 'error'));
    });
  });
}

function renderPreview(next) {
  const logs = next.logs || {};
  const lines = String(logs.api || '').trim();
  const preview = lines ? lines.split(/\r?\n/).slice(-10).join('\n') : '等待服务操作…';
  $('#activityLog').textContent = preview;
}

function renderConfig(cfg) {
  if (!cfg || !cfg.api) return;
  if (!connectionDirty) fillConnection(cfg);
  if (!backupDirty) {
    $('#backupDir').value = cfg.backup?.dir || '';
    $('#backupKeep').value = cfg.backup?.keep ?? 10;
  }
  if (!launcherLoaded) {
    $('#minimizeToTray').checked = Boolean(cfg.launcher?.minimizeToTray);
    $('#autoStart').checked = Boolean(cfg.launcher?.autoStart);
    $('#startOnLaunch').checked = Boolean(cfg.launcher?.startOnLaunch);
    $('#projectRoot').value = cfg.projectRoot || '';
    $('#runtimeRoot').value = cfg.runtimeRoot || '';
    launcherLoaded = true;
  }
  if (activeView === 'connection') updateNetworkPreview();
}

function fillConnection(cfg) {
  $('#apiPort').value = cfg.api?.port ?? 3000;
  $('#apiHost').value = cfg.api?.host || '0.0.0.0';
  $('#tunnelEnabled').checked = cfg.tunnel?.enabled !== false;
  $('#tunnelBinary').value = cfg.tunnel?.binary || '';
  $('#mysqlHost').value = cfg.mysql?.host || '127.0.0.1';
  $('#mysqlPort').value = cfg.mysql?.port ?? 3307;
  $('#mysqlUser').value = cfg.mysql?.user || 'root';
  $('#mysqlPassword').value = '';
  $('#mysqlPassword').placeholder = cfg.mysql?.hasPassword ? '已保存，留空表示不修改' : '尚未保存密码';
  $('#mysqlDatabase').textContent = cfg.mysql?.database || '—';
  updateNetworkPreview();
}

function updateNetworkPreview() {
  const port = $('#apiPort').value || '3000';
  const host = $('#apiHost').value;
  const display = host === '127.0.0.1' ? '127.0.0.1' : (state?.lan || '本机局域网 IP');
  $('#networkPreview').innerHTML = `后台预览：<strong>http://${escapeHtml(display)}:${escapeHtml(port)}/admin/</strong> · 手机端：<strong>/m/</strong>`;
}

function switchView(name) {
  activeView = name;
  $$('.nav-item').forEach((item) => item.classList.toggle('is-active', item.dataset.view === name));
  $$('.view').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.panel === name));
  $('#main').scrollTop = 0;
  if (name === 'backup') refreshBackups();
  if (name === 'logs') refreshLog();
  if (name === 'connection') updateNetworkPreview();
  if (name === 'settings' && state) {
    launcherLoaded = false;
    renderConfig(state.config);
  }
}

async function refreshBackups() {
  try {
    const items = await api.listBackups();
    const list = $('#backupList');
    if (!items.length) {
      list.innerHTML = '<div class="empty">还没有备份。点击「立即备份」生成第一份快照。</div>';
      return;
    }
    list.innerHTML = items.map((item) => `
      <div class="backup-row">
        <div class="backup-name">
          <span class="backup-badge${item.safety ? ' is-safety' : ''}"><svg viewBox="0 0 24 24">${item.safety ? ICONS.safety : ICONS.backup}</svg></span>
          <div><strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong><small>${item.safety ? '还原前自动安全快照' : '普通备份'}</small></div>
        </div>
        <span class="backup-size">${formatSize(item.size)}</span>
        <span class="backup-time">${formatTime(item.mtime)}</span>
        <div class="backup-actions">
          <button class="btn btn-small" data-restore="${escapeHtml(item.path)}">还原</button>
          <button class="btn btn-small btn-danger-ghost" data-delete="${escapeHtml(item.path)}">删除</button>
        </div>
      </div>`).join('');
    list.querySelectorAll('[data-restore]').forEach((button) => {
      button.addEventListener('click', () => void restoreBackup(button.dataset.restore));
    });
    list.querySelectorAll('[data-delete]').forEach((button) => {
      button.addEventListener('click', () => void deleteBackup(button.dataset.delete));
    });
  } catch (error) {
    $('#backupList').innerHTML = `<div class="empty">读取备份失败：${escapeHtml(error.message)}</div>`;
  }
}

async function restoreBackup(file) {
  const name = file.split(/[\\/]/).pop();
  const accepted = await confirmDialog('还原数据库', `将用 ${name} 覆盖当前数据库。\n还原前会自动生成 pre-restore 安全备份，API 会短暂停止。`, '继续还原');
  if (!accepted) return;
  const result = await run('还原数据库', () => api.restoreBackup(file), { toast: '数据库已还原' });
  if (result) await refreshBackups();
}

async function deleteBackup(file) {
  const name = file.split(/[\\/]/).pop();
  const accepted = await confirmDialog('删除备份', `确认删除 ${name}？此操作不可撤销。`, '删除');
  if (!accepted) return;
  try {
    await api.deleteBackup(file);
    toast('备份已删除', 'success');
    await refreshBackups();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function refreshLog() {
  try {
    const text = await api.readLog(activeLog, 200);
    const view = $('#logView');
    view.textContent = text || '暂无日志输出。服务启动后这里会出现运行信息。';
    view.scrollTop = view.scrollHeight;
    $$('#logTabs .tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.log === activeLog));
  } catch (error) {
    $('#logView').textContent = `读取日志失败：${error.message}`;
  }
}

function bind() {
  $$('.nav-item').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.view)));
  $('#btnMinimize').addEventListener('click', () => api.hide());
  $('#btnClose').addEventListener('click', () => api.close());

  $('#btnStartAll').addEventListener('click', () => void run('启动全部服务', () => api.startAll(), { toast: '全部服务已启动' }));
  $('#btnStopAll').addEventListener('click', async () => {
    const accepted = await confirmDialog('停止全部服务', '后台、手机 H5、接口与数据库都会停止，已打开的页面将无法继续使用。', '停止全部');
    if (accepted) await run('停止全部服务', () => api.stopAll(), { toast: '全部服务已停止' });
  });
  $('#btnRestartAll').addEventListener('click', async () => {
    const accepted = await confirmDialog('重启全部服务', '服务会短暂中断，正在填报的页面可能提交失败。', '重启');
    if (accepted) await run('重启全部服务', () => api.restartAll(), { toast: '全部服务已重启' });
  });

  $$('.service-card').forEach((card) => {
    const name = card.dataset.service;
    card.querySelector('[data-action="start"]').addEventListener('click', () => {
      void run(`启动 ${name}`, () => api.startService(name), { toast: `${name} 已启动` });
    });
    card.querySelector('[data-action="stop"]').addEventListener('click', async () => {
      const accepted = await confirmDialog('停止服务', `确认停止 ${name}？相关功能会立即不可用。`, '停止');
      if (accepted) await run(`停止 ${name}`, () => api.stopService(name), { toast: `${name} 已停止` });
    });
    card.querySelector('[data-action="log"]').addEventListener('click', () => {
      activeLog = name;
      switchView('logs');
    });
  });

  $('#btnQuickBackup').addEventListener('click', () => void run('备份数据库', () => api.createBackup(), { toast: '数据库备份完成' }).then(() => refreshBackups()));
  $('#btnQuickFolder').addEventListener('click', () => api.openBackupFolder().catch((error) => toast(error.message, 'error')));
  $('#btnQuickLogs').addEventListener('click', () => switchView('logs'));
  $('#btnPreviewLogs').addEventListener('click', () => switchView('logs'));

  $('#connectionForm').addEventListener('input', () => {
    connectionDirty = true;
    updateNetworkPreview();
  });
  $('#connectionForm').addEventListener('change', () => { connectionDirty = true; });
  $('#apiHost').addEventListener('change', updateNetworkPreview);
  $('#apiPort').addEventListener('input', updateNetworkPreview);
  $('#btnConnectionReset').addEventListener('click', () => {
    connectionDirty = false;
    if (state?.config) fillConnection(state.config);
    toast('已撤销未保存的修改');
  });
  $('#connectionForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void saveConnection(false);
  });
  $('#btnConnectionSaveRestart').addEventListener('click', () => void saveConnection(true));

  $('#backupForm').addEventListener('input', () => { backupDirty = true; });
  $('#backupForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void saveBackupSettings();
  });
  $('#btnChooseBackupDir').addEventListener('click', async () => {
    const dir = await api.chooseBackupFolder();
    if (dir) {
      $('#backupDir').value = dir;
      backupDirty = true;
    }
  });
  $('#btnOpenBackupDir').addEventListener('click', () => api.openBackupFolder().catch((error) => toast(error.message, 'error')));
  $('#btnBackupNow').addEventListener('click', () => void run('备份数据库', () => api.createBackup(), { toast: '数据库备份完成' }).then(() => refreshBackups()));
  $('#btnRefreshBackups').addEventListener('click', () => void refreshBackups());

  $$('#logTabs .tab').forEach((tab) => tab.addEventListener('click', () => {
    activeLog = tab.dataset.log;
    void refreshLog();
  }));
  $('#btnRefreshLog').addEventListener('click', () => void refreshLog());
  $('#btnOpenLog').addEventListener('click', () => api.openLog(activeLog).catch((error) => toast(error.message, 'error')));

  $('#launcherForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api.saveLauncherSettings({
        minimizeToTray: $('#minimizeToTray').checked,
        autoStart: $('#autoStart').checked,
        startOnLaunch: $('#startOnLaunch').checked,
      });
      toast('启动器设置已保存', 'success');
      await refreshState();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  $('#btnQuitLauncher').addEventListener('click', async () => {
    const accepted = await confirmDialog('退出启动器', '退出后服务继续在后台运行，可再次打开启动器管理。', '退出启动器', false);
    if (accepted) await api.quit();
  });
  $('#btnQuitAndStop').addEventListener('click', async () => {
    const accepted = await confirmDialog('退出并停止全部服务', '启动器退出前会停止 API、MySQL 与隧道，所有用户将立即断开。', '停止并退出');
    if (accepted) await api.quitAndStop();
  });
}

async function saveConnection(restart) {
  const port = Number($('#apiPort').value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    toast('API 端口必须是 1024-65535 的整数', 'error');
    $('#apiPort').focus();
    return;
  }
  const payload = {
    apiPort: port,
    apiHost: $('#apiHost').value,
    tunnelEnabled: $('#tunnelEnabled').checked,
    tunnelBinary: $('#tunnelBinary').value.trim(),
    mysqlHost: $('#mysqlHost').value.trim(),
    mysqlPort: Number($('#mysqlPort').value),
    mysqlUser: $('#mysqlUser').value.trim(),
  };
  const password = $('#mysqlPassword').value;
  if (password) payload.mysqlPassword = password;

  if (restart) {
    const accepted = await confirmDialog('保存并重启服务', '保存连接配置后会重启 API、MySQL 与隧道，当前访问会短暂中断。', '保存并重启', false);
    if (!accepted) return;
  }
  try {
    setBusy(true, restart ? '正在保存并重启服务…' : '正在保存连接设置…');
    await api.saveConnection(payload);
    connectionDirty = false;
    toast('连接设置已保存', 'success');
    if (restart) {
      await api.restartAll();
      toast('全部服务已重启', 'success');
    }
    await refreshState();
  } catch (error) {
    toast(error.message, 'error', 5200);
  } finally {
    setBusy(false);
  }
}

async function saveBackupSettings() {
  const keep = Number($('#backupKeep').value);
  if (!Number.isInteger(keep) || keep < 1 || keep > 60) {
    toast('保留份数必须是 1-60 的整数', 'error');
    $('#backupKeep').focus();
    return;
  }
  try {
    await api.saveBackupSettings({ dir: $('#backupDir').value, keep });
    backupDirty = false;
    toast('备份策略已保存', 'success');
    await refreshState();
    await refreshBackups();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function boot() {
  bind();
  api.onState((next) => render(next));
  await refreshState();
  await refreshBackups();
  await refreshLog();
  setInterval(() => {
    if (activeView === 'logs' && !busy) void refreshLog();
  }, 4000);
}

boot().catch((error) => {
  toast(`启动器界面初始化失败：${error.message}`, 'error', 8000);
});
