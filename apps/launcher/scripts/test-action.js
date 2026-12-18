/**
 * 启动器服务控制自测脚本。
 * 用法：electron scripts/test-action.js --action=status|start-api|stop-api|restart-api|start-mysql|stop-mysql|backup|restore-latest
 * 仅用于本机验收，不参与打包。
 */
const { app } = require('electron');
const { ConfigStore } = require('../electron/config-store');
const { ProcessManager } = require('../electron/process-manager');
const { BackupManager } = require('../electron/backup-manager');

const action = (process.argv.find((item) => item.startsWith('--action=')) || '').slice(9) || 'status';

async function main() {
  await app.whenReady();
  const store = new ConfigStore();
  const processes = new ProcessManager(store);
  const backups = new BackupManager(store, processes);
  let result;

  if (action === 'status') result = await processes.getStatus();
  else if (action === 'start-api') result = await processes.startApi();
  else if (action === 'stop-api') result = await processes.stopApi();
  else if (action === 'restart-api') {
    await processes.stopApi();
    result = await processes.startApi();
  } else if (action === 'start-mysql') result = await processes.startMysql();
  else if (action === 'stop-mysql') result = await processes.stopMysql();
  else if (action === 'start-all') result = await processes.startAll();
  else if (action === 'stop-all') result = await processes.stopAll();
  else if (action === 'restart-all') result = await processes.restartAll();
  else if (action === 'backup') result = await backups.dump('manual');
  else if (action === 'restore-latest') {
    const latest = backups.list().find((item) => !item.safety);
    if (!latest) throw new Error('没有可还原的备份');
    result = await backups.restore(latest.path);
  } else {
    throw new Error(`未知动作：${action}`);
  }

  console.log(`ACTION_RESULT ${JSON.stringify({ action, ok: true, result }, null, 2)}`);
  if (['start-all', 'restart-all', 'start-api', 'start-mysql'].includes(action)) {
    const status = await processes.getStatus();
    console.log(`POST_STATUS ${JSON.stringify({
      services: status.services,
      urls: status.urls,
      logs: { api: status.logs.api ? status.logs.api.slice(-800) : '' },
    }, null, 2)}`);
  }
}

main()
  .then(() => app.quit())
  .catch((error) => {
    console.error(`ACTION_RESULT ${JSON.stringify({ action, ok: false, error: error.message, stack: error.stack }, null, 2)}`);
    app.exit(1);
  });
