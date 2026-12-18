const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 30000, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

class BackupManager {
  constructor(store, processes) {
    this.store = store;
    this.processes = processes;
  }

  dir() {
    const dir = this.store.get().backup.dir;
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  env() {
    const password = this.store.getMysqlPassword();
    return password ? { ...process.env, MYSQL_PWD: password } : { ...process.env };
  }

  list() {
    const dir = this.dir();
    return fs.readdirSync(dir)
      .filter((name) => /^equiphare_.*\.sql$/i.test(name))
      .map((name) => {
        const file = path.join(dir, name);
        const stat = fs.statSync(file);
        return {
          name,
          path: file,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          safety: name.includes('pre-restore'),
        };
      })
      .sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  }

  async dump(reason = 'manual') {
    const cfg = this.store.get();
    const dir = this.dir();
    const prefix = reason === 'pre-restore' ? 'equiphare_pre-restore_' : 'equiphare_';
    const file = path.join(dir, `${prefix}${stamp()}.sql`);
    const dump = this.store.mysqlBin('mysqldump.exe');
    if (!fs.existsSync(dump)) throw new Error(`未找到 mysqldump：${dump}`);
    if (!(await this.processes.portOpen(cfg.mysql.port, cfg.mysql.host))) {
      throw new Error('MySQL 未运行，无法备份');
    }
    const args = [
      '--protocol=tcp', `--host=${cfg.mysql.host}`, `--port=${cfg.mysql.port}`,
      `--user=${cfg.mysql.user}`, '--single-transaction', '--routines', '--events',
      '--triggers', '--default-character-set=utf8mb4', '--databases', cfg.mysql.database,
    ];
    const stream = fs.createWriteStream(file, { flags: 'w' });
    await new Promise((resolve, reject) => {
      const child = spawn(dump, args, { env: this.env(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stdout.pipe(stream);
      child.stderr.on('data', (data) => { stderr += data.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(stderr.trim() || `mysqldump 退出码 ${code}`));
        else resolve();
      });
    }).catch((error) => {
      try { fs.unlinkSync(file); } catch { /* 清理空文件 */ }
      throw error;
    });
    const size = fs.statSync(file).size;
    if (!size) {
      fs.unlinkSync(file);
      throw new Error('备份文件为空，已删除');
    }
    this.prune();
    return { file, name: path.basename(file), size, reason };
  }

  prune() {
    const keep = this.store.get().backup.keep;
    const files = this.list().filter((item) => !item.safety);
    for (const item of files.slice(keep)) {
      try { fs.unlinkSync(item.path); } catch { /* 忽略占用中的旧备份 */ }
    }
  }

  validFile(file) {
    const resolved = path.resolve(String(file || ''));
    const root = path.resolve(this.dir());
    if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('只允许还原备份目录中的文件');
    if (!/\.sql$/i.test(resolved) || !fs.existsSync(resolved)) throw new Error('备份文件不存在');
    return resolved;
  }

  async restore(file) {
    const target = this.validFile(file);
    const cfg = this.store.get();
    if (!(await this.processes.portOpen(cfg.mysql.port, cfg.mysql.host))) {
      await this.processes.startMysql();
    }
    const apiWasRunning = await this.processes.health();
    const safety = await this.dump('pre-restore');
    if (apiWasRunning) await this.processes.stopApi();
    const mysql = this.store.mysqlBin('mysql.exe');
    if (!fs.existsSync(mysql)) throw new Error(`未找到 mysql 客户端：${mysql}`);
    let importError = null;
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(mysql, [
          '--protocol=tcp', `--host=${cfg.mysql.host}`, `--port=${cfg.mysql.port}`,
          `--user=${cfg.mysql.user}`, '--default-character-set=utf8mb4', cfg.mysql.database,
        ], { env: this.env(), windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (data) => { stderr += data.toString(); });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code !== 0) reject(new Error(stderr.trim() || `mysql 退出码 ${code}`));
          else resolve();
        });
        const source = fs.createReadStream(target);
        source.on('error', reject);
        source.pipe(child.stdin);
      });
    } catch (error) {
      importError = error;
    }
    let restartError = null;
    if (apiWasRunning) {
      try {
        await this.processes.startApi();
      } catch (error) {
        restartError = error;
      }
    }
    if (importError) {
      const suffix = restartError ? `；API 恢复失败：${restartError.message}` : '';
      throw new Error(`数据库还原失败：${importError.message}${suffix}`);
    }
    if (restartError) throw new Error(`数据库已还原，但 API 恢复失败：${restartError.message}`);
    return { file: target, safety: safety.file, apiRestarted: Boolean(apiWasRunning) };
  }

  delete(file) {
    const target = this.validFile(file);
    fs.unlinkSync(target);
    return { ok: true };
  }

  openDir() {
    return this.dir();
  }
}

module.exports = { BackupManager };
