const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const ROOT_CANDIDATES = [
  process.env.EQUIPHARE_ROOT,
  'D:\\CodeTest\\EquipHire',
  path.resolve(app.getAppPath(), '..', '..'),
];

function firstExisting(candidates) {
  return candidates.find((item) => item && fs.existsSync(item)) || candidates.find(Boolean);
}

function readEnv(file) {
  const result = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      result[match[1]] = value;
    }
  } catch {
    // .env 不存在时使用保守默认值
  }
  return result;
}

function encryptSecret(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return `v1:${safeStorage.encryptString(plain).toString('base64')}`;
    }
  } catch {
    // 降级到本机编码存储，至少不把明文直接写入配置
  }
  return `b64:${Buffer.from(plain, 'utf8').toString('base64')}`;
}

function decryptSecret(cipher) {
  if (!cipher) return '';
  try {
    if (cipher.startsWith('v1:')) {
      return safeStorage.decryptString(Buffer.from(cipher.slice(3), 'base64'));
    }
    if (cipher.startsWith('b64:')) {
      return Buffer.from(cipher.slice(4), 'base64').toString('utf8');
    }
  } catch {
    return '';
  }
  return '';
}

class ConfigStore {
  constructor() {
    const projectRoot = firstExisting(ROOT_CANDIDATES);
    const runtimeCandidates = [
      process.env.EQUIPHARE_RUNTIME,
      path.resolve(projectRoot, '.runtime'),
      path.resolve(projectRoot, 'runtime'),
    ];
    const runtimeRoot = firstExisting(runtimeCandidates);
    const env = readEnv(path.join(projectRoot, 'apps', 'api', '.env'));
    this.file = path.join(app.getPath('userData'), 'launcher-config.json');
    this.data = {
      version: 1,
      projectRoot,
      runtimeRoot,
      api: {
        host: env.HOST || '0.0.0.0',
        port: Number(env.PORT || 3000),
        nodePath: env.NODE_EXE || 'node',
        entry: 'apps/api/dist/main.js',
      },
      mysql: {
        host: env.MYSQL_HOST || '127.0.0.1',
        port: Number(env.MYSQL_PORT || 3307),
        user: env.MYSQL_USER || 'root',
        database: env.MYSQL_DATABASE || 'equiphare',
        passwordCipher: encryptSecret(env.MYSQL_PASSWORD || ''),
        baseDir: path.join(runtimeRoot, 'mysql-extract', 'PFiles64', 'MySQL', 'MySQL Server 8.4'),
        myIni: path.join(runtimeRoot, 'mysql', 'my.ini'),
      },
      tunnel: {
        // 公网隧道属于可选远程协助能力，客户现场默认不启动，避免外网依赖影响一键启动。
        enabled: false,
        binary: path.join(runtimeRoot, 'cloudflared2.exe'),
        lastUrl: '',
      },
      backup: {
        dir: path.join(runtimeRoot, 'backups'),
        keep: 10,
      },
      launcher: {
        autoStart: false,
        startOnLaunch: false,
        minimizeToTray: true,
      },
    };
    this.load();
    this.migrateLegacyRuntimePath(projectRoot);
    this.ensureDirs();
  }

  migrateLegacyRuntimePath(projectRoot) {
    const oldRoot = 'D:\\CodeTest\\EquipHire-runtime';
    const newRoot = path.resolve(projectRoot, '.runtime');
    if (!fs.existsSync(newRoot)) return;
    const replace = (value) => {
      if (typeof value !== 'string') return value;
      if (value === oldRoot) return newRoot;
      if (value.startsWith(oldRoot + '\\') || value.startsWith(oldRoot + '/')) {
        return path.join(newRoot, value.slice(oldRoot.length + 1));
      }
      return value;
    };
    let changed = false;
    const nextRuntime = replace(this.data.runtimeRoot);
    if (nextRuntime !== this.data.runtimeRoot) { this.data.runtimeRoot = nextRuntime; changed = true; }
    const fields = [
      ['mysql', 'baseDir'],
      ['mysql', 'myIni'],
      ['tunnel', 'binary'],
      ['backup', 'dir'],
    ];
    for (const [group, key] of fields) {
      const next = replace(this.data[group] && this.data[group][key]);
      if (next !== (this.data[group] && this.data[group][key])) {
        this.data[group][key] = next;
        changed = true;
      }
    }
    if (changed) this.save();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = this.merge(this.data, saved);
    } catch (error) {
      this.lastLoadError = error.message;
    }
  }

  merge(base, patch) {
    const out = { ...base };
    for (const [key, value] of Object.entries(patch || {})) {
      if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object') {
        out[key] = { ...base[key], ...value };
      } else if (value !== undefined) {
        out[key] = value;
      }
    }
    return out;
  }

  ensureDirs() {
    for (const dir of [this.data.backup.dir, path.join(this.data.runtimeRoot, 'logs')]) {
      try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 路径失效时由界面提示 */ }
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }

  get() {
    return this.data;
  }

  getPublic() {
    return {
      ...this.data,
      mysql: {
        ...this.data.mysql,
        passwordCipher: undefined,
        hasPassword: Boolean(this.getMysqlPassword()),
      },
    };
  }

  getMysqlPassword() {
    return decryptSecret(this.data.mysql.passwordCipher);
  }

  updateConnection(payload) {
    const port = Number(payload.apiPort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('API 端口必须是 1024-65535 的整数');
    if (!['0.0.0.0', '127.0.0.1'].includes(payload.apiHost)) throw new Error('监听地址只支持 0.0.0.0 或 127.0.0.1');
    this.data.api.port = port;
    this.data.api.host = payload.apiHost;
    this.data.tunnel.enabled = Boolean(payload.tunnelEnabled);
    if (payload.tunnelBinary) this.data.tunnel.binary = payload.tunnelBinary;
    if (payload.mysqlHost) this.data.mysql.host = payload.mysqlHost;
    if (payload.mysqlPort !== undefined && payload.mysqlPort !== null && payload.mysqlPort !== '') {
      const mysqlPort = Number(payload.mysqlPort);
      if (!Number.isInteger(mysqlPort) || mysqlPort < 1 || mysqlPort > 65535) throw new Error('MySQL 端口不合法');
      this.data.mysql.port = mysqlPort;
    }
    if (payload.mysqlUser) this.data.mysql.user = payload.mysqlUser;
    if (payload.mysqlPassword) this.data.mysql.passwordCipher = encryptSecret(payload.mysqlPassword);
    this.save();
    return this.getPublic();
  }

  updateBackup(payload) {
    if (payload.dir) {
      const dir = path.resolve(payload.dir);
      fs.mkdirSync(dir, { recursive: true });
      this.data.backup.dir = dir;
    }
    const keep = Number(payload.keep);
    if (!Number.isInteger(keep) || keep < 1 || keep > 60) throw new Error('保留份数必须是 1-60 的整数');
    this.data.backup.keep = keep;
    this.save();
    return this.getPublic();
  }

  updateLauncher(payload) {
    if (typeof payload.autoStart === 'boolean') this.data.launcher.autoStart = payload.autoStart;
    if (typeof payload.startOnLaunch === 'boolean') this.data.launcher.startOnLaunch = payload.startOnLaunch;
    if (typeof payload.minimizeToTray === 'boolean') this.data.launcher.minimizeToTray = payload.minimizeToTray;
    this.save();
    return this.getPublic();
  }

  updateTunnelUrl(url) {
    this.data.tunnel.lastUrl = url || '';
    this.save();
  }

  resolve(...parts) {
    return path.resolve(this.data.projectRoot, ...parts);
  }

  apiEntry() {
    return path.isAbsolute(this.data.api.entry)
      ? this.data.api.entry
      : path.join(this.data.projectRoot, this.data.api.entry);
  }

  mysqlBin(name) {
    return path.join(this.data.mysql.baseDir, 'bin', name);
  }

  logDir() {
    const dir = path.join(this.data.runtimeRoot, 'logs', 'launcher');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  databaseUrl() {
    const { host, port, user, database } = this.data.mysql;
    const password = encodeURIComponent(this.getMysqlPassword());
    return `mysql://${encodeURIComponent(user)}:${password}@${host}:${port}/${database}?charset=utf8mb4&connection_limit=20&pool_timeout=20`;
  }
}

module.exports = { ConfigStore, encryptSecret, decryptSecret, readEnv };
