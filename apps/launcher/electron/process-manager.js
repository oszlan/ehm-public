const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowIso = () => new Date().toISOString();

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 20000, ...options }, (error, stdout, stderr) => {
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

function requestJson(url, timeout = 1800) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

class ProcessManager extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.children = {};
    this.detached = {};
    this.startedAt = {};
    this.logStreams = {};
    this.busy = '';
    this.lastError = '';
    this.tunnelUrl = '';
    this.lastTunnelError = '';
  }

  logFile(name) {
    return path.join(this.store.logDir(), `${name}.log`);
  }

  pidFile(name) {
    return path.join(this.store.logDir(), `${name}.pid`);
  }

  readPid(name) {
    try {
      const value = Number(fs.readFileSync(this.pidFile(name), 'utf8').trim());
      return Number.isInteger(value) && value > 0 ? value : null;
    } catch {
      return null;
    }
  }

  clearPid(name) {
    try { fs.unlinkSync(this.pidFile(name)); } catch { /* 进程号文件可能不存在 */ }
  }

  append(name, text) {
    try {
      fs.appendFileSync(this.logFile(name), text, 'utf8');
    } catch {
      // 日志写入失败不阻断服务控制
    }
  }

  tail(name, lines = 80) {
    try {
      const file = this.logFile(name);
      if (!fs.existsSync(file)) return '';
      const buffer = fs.readFileSync(file);
      const text = buffer.subarray(Math.max(0, buffer.length - 64 * 1024)).toString('utf8');
      return text.split(/\r?\n/).slice(-lines).join('\n');
    } catch {
      return '';
    }
  }

  openLogStream(name) {
    try {
      if (!this.logStreams[name]) {
        this.logStreams[name] = fs.createWriteStream(this.logFile(name), { flags: 'a' });
      }
      return this.logStreams[name];
    } catch {
      return null;
    }
  }

  spawnService(name, file, args, options) {
    this.append(name, `\n[${nowIso()}] launch: ${file} ${args.join(' ')}\n`);
    const child = spawn(file, args, {
      windowsHide: true,
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stream = this.openLogStream(name);
    child.stdout.on('data', (data) => {
      stream?.write(data);
      this.captureTunnelUrl(name, data.toString());
    });
    child.stderr.on('data', (data) => {
      stream?.write(data);
      this.captureTunnelUrl(name, data.toString());
    });
    child.on('error', (error) => {
      this.append(name, `[${nowIso()}] spawn error: ${error.message}\n`);
      this.lastError = error.message;
    });
    child.on('exit', (code, signal) => {
      this.append(name, `[${nowIso()}] exited code=${code} signal=${signal || ''}\n`);
      if (this.children[name] === child) {
        this.children[name] = null;
        this.startedAt[name] = null;
      }
    });
    this.children[name] = child;
    this.startedAt[name] = nowIso();
    return child;
  }

  /**
   * 通过 WMI 创建脱离启动器作业对象的服务进程。
   * Node 的 detached 仍会继承父进程 Job，启动器退出时可能被一起结束；
   * WMI 由系统服务创建进程，可确保「退出启动器但保留服务」真实生效。
   */
  ensureDetachScript() {
    const file = path.join(this.store.logDir(), 'spawn-detached.ps1');
    const script = [
      "param([Parameter(Mandatory=$true)][string]$ConfigPath)",
      "$ErrorActionPreference = 'Stop'",
      '$cfg = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json',
      '$quoted = @()',
      'foreach ($a in $cfg.args) { $quoted += \'"\' + ([string]$a).Replace(\'"\',\'\\"\') + \'"\' }',
      "$argLine = $quoted -join ' '",
      "$prefix = ''",
      "if ($cfg.envName) { $prefix = 'set ' + $cfg.envName + '=' + $cfg.envValue + '&& ' }",
      '$line = \'cmd.exe /d /s /c "\' + $prefix + \'"\' + $cfg.exe + \'" \' + $argLine + \' >> "\' + $cfg.log + \'" 2>&1"\'',
      '$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $line; CurrentDirectory = [string]$cfg.cwd }',
      "if ($res.ReturnValue -ne 0) { throw ('Win32_Process.Create failed: ' + $res.ReturnValue) }",
      '@{ pid = [int]$res.ProcessId; commandLine = $line } | ConvertTo-Json -Compress',
    ].join('\r\n');
    fs.writeFileSync(file, script, 'utf8');
    return file;
  }

  ensureBootstrapScript() {
    const file = path.join(this.store.logDir(), 'service-bootstrap.js');
    const script = [
      "'use strict';",
      "const fs = require('fs');",
      'const configFile = process.argv[2];',
      "const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));",
      'Object.assign(process.env, cfg.env || {});',
      'if (cfg.cwd) process.chdir(cfg.cwd);',
      'require(cfg.entry);',
    ].join('\n');
    fs.writeFileSync(file, script, 'utf8');
    return file;
  }

  writeServiceEnv(name, entry, cwd, env) {
    const file = path.join(this.store.logDir(), `service-${name}.json`);
    fs.writeFileSync(file, JSON.stringify({ entry, cwd, env }), { encoding: 'utf8', mode: 0o600 });
    return file;
  }

  async spawnDetached(name, file, args, options = {}) {
    if (!fs.existsSync(file)) throw new Error(`未找到可执行文件：${file}`);
    const script = this.ensureDetachScript();
    const configFile = path.join(this.store.logDir(), `spawn-${name}.json`);
    fs.writeFileSync(configFile, JSON.stringify({
      exe: file,
      args: args.map(String),
      cwd: options.cwd || path.dirname(file),
      log: this.logFile(name),
      envName: options.envName || '',
      envValue: options.envValue || '',
    }), 'utf8');
    try {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', script, '-ConfigPath', configFile,
      ], { timeout: 25000 });
      const text = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      const parsed = JSON.parse(text);
      if (!parsed.pid) throw new Error('未能获取服务进程号');
      this.detached[name] = parsed.pid;
      try {
        fs.writeFileSync(this.pidFile(name), String(parsed.pid), 'utf8');
      } catch { /* 进程号文件写入失败不影响启动 */ }
      this.append(name, `[${nowIso()}] detached launch pid=${parsed.pid}: ${parsed.commandLine}\n`);
      return parsed.pid;
    } finally {
      try { fs.unlinkSync(configFile); } catch { /* 临时文件可忽略 */ }
    }
  }

  tunnelUrlFromText(text) {
    const match = String(text || '').match(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/i);
    return match ? match[0] : '';
  }

  noteTunnelUrl(url) {
    if (!url || this.tunnelUrl === url) return;
    this.tunnelUrl = url;
    this.store.updateTunnelUrl(url);
    this.emit('tunnel-url', url);
  }

  captureTunnelUrl(name, text) {
    if (name !== 'tunnel') return;
    this.noteTunnelUrl(this.tunnelUrlFromText(text));
  }

  async portOpen(port, host = '127.0.0.1') {
    return new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (value) => { socket.destroy(); resolve(value); };
      socket.setTimeout(900);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
  }

  async waitPort(port, timeoutMs = 30000, host = '127.0.0.1') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.portOpen(port, host)) return true;
      await sleep(400);
    }
    return false;
  }

  async waitClosed(port, timeoutMs = 15000, host = '127.0.0.1') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await this.portOpen(port, host))) return true;
      await sleep(400);
    }
    return false;
  }

  healthUrl() {
    return `http://127.0.0.1:${this.store.get().api.port}/api/v1/health`;
  }

  async health() {
    const data = await requestJson(this.healthUrl());
    return data?.data?.status === 'UP' ? data : null;
  }

  async netstatPid(port) {
    try {
      const { stdout } = await execFileAsync('netstat.exe', ['-ano', '-p', 'TCP']);
      for (const line of stdout.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5 || cols[3] !== 'LISTENING') continue;
        if (!cols[1]?.endsWith(`:${port}`)) continue;
        const pid = Number(cols[4]);
        if (Number.isInteger(pid) && pid > 0) return pid;
      }
    } catch {
      // netstat 不可用时改用 PowerShell 查询
    }
    try {
      const script = `(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      const value = Number(String(stdout).trim());
      if (Number.isInteger(value) && value > 0) return value;
    } catch {
      // 两条路径都不可用时只依赖子进程句柄
    }
    return null;
  }

  async processInfo(pid) {
    if (!pid) return null;
    try {
      const script = `Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" | Select-Object ProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      const text = stdout.replace(/^\uFEFF/, '').trim();
      if (text) {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed[0] : parsed;
      }
    } catch {
      // CIM 失败时改用 wmic 读取
    }
    try {
      const { stdout } = await execFileAsync('wmic.exe', [
        'process', 'where', `processid=${Number(pid)}`,
        'get', 'ProcessId,Name,ExecutablePath,CommandLine', '/format:list',
      ]);
      const row = {};
      for (const line of String(stdout).split(/\r?\n/)) {
        const index = line.indexOf('=');
        if (index > 0) row[line.slice(0, index).trim()] = line.slice(index + 1).trim();
      }
      if (row.Name || row.ProcessId) {
        return {
          ProcessId: Number(row.ProcessId || pid),
          Name: row.Name || '',
          ExecutablePath: row.ExecutablePath || '',
          CommandLine: row.CommandLine || '',
        };
      }
    } catch {
      // 两条路径都不可用时返回空，调用方会拒绝结束未知进程
    }
    return null;
  }

  async tunnelProcess() {
    const exeName = path.basename(this.store.get().tunnel.binary || 'cloudflared2.exe');
    try {
      const script = `Get-CimInstance Win32_Process -Filter "Name='${exeName.replace(/'/g, "''")}'" | Select-Object ProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      const text = stdout.replace(/^\uFEFF/, '').trim();
      if (!text) return null;
      const rows = JSON.parse(text);
      const list = Array.isArray(rows) ? rows : [rows];
      return list.find((row) => String(row.CommandLine || '').includes(`:${this.store.get().api.port}`)) || list[0] || null;
    } catch {
      return null;
    }
  }

  tunnelUrlFromLog() {
    try {
      const text = this.tail('tunnel', 400);
      if (!text) return '';
      const matches = [...text.matchAll(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/gi)];
      return matches.length ? matches[matches.length - 1][0] : '';
    } catch {
      return '';
    }
  }

  async killTree(pid) {
    if (!pid) return;
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { timeout: 10000 });
    } catch {
      // 进程可能已退出
    }
  }

  async terminateChild(name) {
    const child = this.children[name];
    if (!child || child.exitCode !== null) {
      this.children[name] = null;
      this.startedAt[name] = null;
      return;
    }
    try { child.kill(); } catch { /* 继续 taskkill */ }
    await sleep(1200);
    if (child.exitCode === null) await this.killTree(child.pid);
    this.children[name] = null;
    this.startedAt[name] = null;
  }

  async startMysql() {
    const cfg = this.store.get();
    if (await this.portOpen(cfg.mysql.port, cfg.mysql.host)) {
      return { ok: true, already: true, message: 'MySQL 已在运行' };
    }
    const exe = this.store.mysqlBin('mysqld.exe');
    if (!fs.existsSync(exe)) throw new Error(`未找到 MySQL：${exe}`);
    if (!fs.existsSync(cfg.mysql.myIni)) throw new Error(`未找到 MySQL 配置：${cfg.mysql.myIni}`);
    this.spawnService('mysql', exe, [`--defaults-file=${cfg.mysql.myIni}`], { cwd: path.dirname(exe) });
    if (!(await this.waitPort(cfg.mysql.port, 35000, cfg.mysql.host))) {
      const detail = this.tail('mysql', 25);
      throw new Error(`MySQL 启动超时。${detail ? `\n${detail}` : ''}`);
    }
    return { ok: true, message: 'MySQL 已启动' };
  }

  mysqlEnv() {
    const password = this.store.getMysqlPassword();
    return password ? { ...process.env, MYSQL_PWD: password } : { ...process.env };
  }

  async stopMysql() {
    const cfg = this.store.get();
    if (!(await this.portOpen(cfg.mysql.port, cfg.mysql.host))) {
      await this.terminateChild('mysql');
      return { ok: true, already: true, message: 'MySQL 未运行' };
    }
    const listeningPid = await this.netstatPid(cfg.mysql.port);
    const admin = this.store.mysqlBin('mysqladmin.exe');
    if (fs.existsSync(admin)) {
      try {
        await execFileAsync(admin, [
          '--protocol=tcp', `--host=${cfg.mysql.host}`, `--port=${cfg.mysql.port}`,
          `--user=${cfg.mysql.user}`, '--connect-timeout=5', 'shutdown',
        ], { env: this.mysqlEnv(), timeout: 15000 });
      } catch {
        // 认证或连接失败时走受控进程终止
      }
    }
    if (await this.waitClosed(cfg.mysql.port, 15000, cfg.mysql.host)) {
      // 端口关闭不代表 InnoDB 已释放 ibdata1。必须等旧进程真正退出，
      // 否则紧接着的启动会报 "ibdata1 must be writable"。
      await this.waitProcessExit(listeningPid, 12000);
      await this.terminateChild('mysql');
      return { ok: true, message: 'MySQL 已停止' };
    }
    const pid = await this.netstatPid(cfg.mysql.port);
    const info = await this.processInfo(pid);
    const command = String(info?.CommandLine || '');
    if (!pid || !command.includes(cfg.mysql.myIni) && !command.includes('mysqld')) {
      throw new Error('MySQL 仍在运行，且无法确认进程归属，已拒绝强制结束');
    }
    await this.killTree(pid);
    if (!(await this.waitClosed(cfg.mysql.port, 8000, cfg.mysql.host))) throw new Error('MySQL 停止失败');
    await this.waitProcessExit(pid, 8000);
    this.children.mysql = null;
    this.startedAt.mysql = null;
    return { ok: true, message: 'MySQL 已停止' };
  }

  async waitProcessExit(pid, timeoutMs = 12000) {
    if (!pid) return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await this.processInfo(pid))) return true;
      await sleep(500);
    }
    return false;
  }

  async startMysqlWithRetry() {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.startMysql();
      } catch (error) {
        lastError = error;
        // 上一次关闭还未完全释放数据文件时，等待后重试。
        if (!/ibdata1|另一个程序|being used|in use/i.test(error.message)) throw error;
        await sleep(2500);
      }
    }
    throw lastError;
  }

  resolveNode() {
    const configured = this.store.get().api.nodePath;
    if (configured && configured !== 'node' && fs.existsSync(configured)) return configured;
    // 优先复用启动器自身的 Electron 运行时（ELECTRON_RUN_AS_NODE），
    // 这样交付到没有安装 Node 的电脑上也能拉起 API。
    if (process.execPath && fs.existsSync(process.execPath)) return process.execPath;
    return 'node';
  }

  async startApi() {
    const cfg = this.store.get();
    if (await this.health()) return { ok: true, already: true, message: 'API 已在运行' };
    if (await this.portOpen(cfg.api.port)) {
      throw new Error(`端口 ${cfg.api.port} 已被其他程序占用，请先在连接设置中更换端口`);
    }
    const entry = this.store.apiEntry();
    if (!fs.existsSync(entry)) throw new Error(`未找到 API 构建产物：${entry}`);
    const apiDir = path.dirname(entry);
    const origin = `http://localhost:${cfg.api.port},http://127.0.0.1:${cfg.api.port}`;
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NO_COLOR: '1',
      PORT: String(cfg.api.port),
      HOST: cfg.api.host,
      CORS_ORIGINS: origin,
      DATABASE_URL: this.store.databaseUrl(),
      MYSQL_HOST: cfg.mysql.host,
      MYSQL_PORT: String(cfg.mysql.port),
      MYSQL_USER: cfg.mysql.user,
      MYSQL_PASSWORD: this.store.getMysqlPassword(),
      MYSQL_DATABASE: cfg.mysql.database,
      UPLOAD_DIR: path.join(cfg.runtimeRoot, 'uploads'),
    };
    const bootstrap = this.ensureBootstrapScript();
    const envFile = this.writeServiceEnv('api', entry, apiDir, env);
    try {
      await this.spawnDetached('api', this.resolveNode(), [bootstrap, envFile], {
        cwd: apiDir,
        envName: 'ELECTRON_RUN_AS_NODE',
        envValue: '1',
      });
      this.startedAt.api = nowIso();
      if (!(await this.waitPort(cfg.api.port, 35000))) {
        const detail = this.tail('api', 30);
        await this.stopApi();
        throw new Error(`API 启动超时。${detail ? `\n${detail}` : ''}`);
      }
      if (!(await this.health())) {
        const detail = this.tail('api', 30);
        await this.stopApi();
        throw new Error(`API 端口已监听但健康检查失败。${detail ? `\n${detail}` : ''}`);
      }
      const actualPid = await this.netstatPid(cfg.api.port);
      if (actualPid) {
        try { fs.writeFileSync(this.pidFile('api'), String(actualPid), 'utf8'); } catch { /* 忽略 */ }
      }
      return { ok: true, message: 'API 已启动' };
    } finally {
      try { fs.unlinkSync(envFile); } catch { /* 临时环境文件可忽略 */ }
    }
  }

  async stopApi() {
    const cfg = this.store.get();
    if (!(await this.portOpen(cfg.api.port))) {
      await this.terminateChild('api');
      this.detached.api = null;
      this.startedAt.api = null;
      this.clearPid('api');
      return { ok: true, already: true, message: 'API 未运行' };
    }
    const childPid = this.children.api?.pid;
    const recordedPid = this.readPid('api');
    const portPid = await this.netstatPid(cfg.api.port);
    let target = null;
    let reason = '';
    if (childPid) {
      target = childPid;
      reason = '启动器子进程';
    } else if (recordedPid && portPid && recordedPid === portPid) {
      target = recordedPid;
      reason = '进程号文件';
    } else {
      const pid = portPid || recordedPid;
      const info = await this.processInfo(pid);
      const command = String(info?.CommandLine || '');
      const name = String(info?.Name || '').toLowerCase();
      const looksApi = /dist[\\/]main\.js/i.test(command)
        || /service-api\.json/i.test(command)
        || (/main\.js/i.test(command) && /api/i.test(command));
      const looksRuntime = name === 'node.exe'
        || name === 'electron.exe'
        || name === 'equiphare-launcher.exe'
        || name === 'equiphare launcher.exe';
      if (pid && looksApi && looksRuntime) {
        target = pid;
        reason = `进程校验(${name})`;
      }
    }
    if (!target) {
      throw new Error(`API 端口被其他程序占用，已拒绝结束非本系统进程（端口=${cfg.api.port}，PID=${portPid || recordedPid || '未知'}）`);
    }
    await this.killTree(target);
    this.children.api = null;
    if (!(await this.waitClosed(cfg.api.port, 12000))) throw new Error(`API 停止失败（${reason}，PID=${target}）`);
    this.detached.api = null;
    this.startedAt.api = null;
    this.clearPid('api');
    return { ok: true, message: 'API 已停止' };
  }

  async tunnelRunning() {
    if (this.children.tunnel?.exitCode === null) return true;
    const info = await this.tunnelProcess();
    if (info) {
      const fromLog = this.tunnelUrlFromLog();
      if (fromLog) {
        this.noteTunnelUrl(fromLog);
      } else if (!this.tunnelUrl) {
        this.tunnelUrl = this.store.get().tunnel.lastUrl || '';
      }
      return true;
    }
    return false;
  }

  async startTunnel() {
    const cfg = this.store.get();
    if (!cfg.tunnel.enabled) return { ok: true, skipped: true, message: '公网隧道未启用' };
    if (await this.tunnelRunning()) {
      return { ok: true, already: true, message: '隧道已在运行', url: this.tunnelUrl };
    }
    if (!fs.existsSync(cfg.tunnel.binary)) throw new Error(`未找到隧道程序：${cfg.tunnel.binary}`);
    await this.spawnDetached('tunnel', cfg.tunnel.binary, ['tunnel', '--url', `http://127.0.0.1:${cfg.api.port}`, '--no-autoupdate'], {
      cwd: path.dirname(cfg.tunnel.binary),
    });
    this.startedAt.tunnel = nowIso();
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const url = this.tunnelUrlFromText(this.tail('tunnel', 120));
      if (url) {
        this.noteTunnelUrl(url);
        return { ok: true, message: '公网隧道已启动', url };
      }
      await sleep(500);
    }
    const detail = this.tail('tunnel', 20);
    await this.stopTunnel();
    throw new Error(`公网隧道启动超时。${detail ? `\n${detail}` : ''}`);
  }

  async stopTunnel() {
    if (this.children.tunnel) await this.terminateChild('tunnel');
    const info = await this.tunnelProcess();
    if (info?.ProcessId) {
      const executable = String(info.ExecutablePath || '');
      if (executable && !executable.toLowerCase().includes('cloudflared')) {
        throw new Error('隧道进程归属不明，已拒绝结束');
      }
      await this.killTree(info.ProcessId);
    }
    this.tunnelUrl = '';
    this.detached.tunnel = null;
    this.startedAt.tunnel = null;
    this.store.updateTunnelUrl('');
    return { ok: true, message: '公网隧道已停止' };
  }

  async startAll() {
    return this.runExclusive('启动全部服务', async () => {
      const result = await this.startAllInternal();
      return { ok: true, ...result };
    });
  }

  async stopAll() {
    return this.runExclusive('停止全部服务', async () => {
      const steps = [];
      steps.push({ service: 'tunnel', ...(await this.stopTunnel()) });
      steps.push({ service: 'api', ...(await this.stopApi()) });
      steps.push({ service: 'mysql', ...(await this.stopMysql()) });
      return { ok: true, steps };
    });
  }

  async restartAll() {
    return this.runExclusive('重启全部服务', async () => {
      const stopped = await this.stopAllInternal();
      const started = await this.startAllInternal();
      return { ok: true, stopped, started: started.steps, warning: started.warning };
    });
  }

  async startAllInternal() {
    const steps = [];
    steps.push({ service: 'mysql', ...(await this.startMysqlWithRetry()) });
    steps.push({ service: 'api', ...(await this.startApi()) });
    let warning = '';
    try {
      const tunnel = await this.startTunnel();
      steps.push({ service: 'tunnel', ...tunnel });
      this.lastTunnelError = '';
    } catch (error) {
      // 隧道依赖外部 Cloudflare，失败不应拖垮数据库与 API。
      this.lastTunnelError = error.message;
      steps.push({ service: 'tunnel', ok: false, error: error.message });
      warning = `公网隧道未启动：${error.message.split('\n')[0]}`;
    }
    return { steps, warning };
  }

  async stopAllInternal() {
    const steps = [];
    steps.push({ service: 'tunnel', ...(await this.stopTunnel()) });
    steps.push({ service: 'api', ...(await this.stopApi()) });
    steps.push({ service: 'mysql', ...(await this.stopMysql()) });
    return steps;
  }

  async runExclusive(label, task) {
    if (this.busy) throw new Error(`正在执行「${this.busy}」，请稍候`);
    this.busy = label;
    this.lastError = '';
    try {
      const result = await task();
      return result;
    } catch (error) {
      this.lastError = error.message || String(error);
      throw error;
    } finally {
      this.busy = '';
    }
  }

  lanIp() {
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const item of entries || []) {
        if (item.family === 'IPv4' && !item.internal) return item.address;
      }
    }
    return '127.0.0.1';
  }

  async getStatus() {
    const cfg = this.store.get();
    const mysqlUp = await this.portOpen(cfg.mysql.port, cfg.mysql.host);
    const apiHealth = await this.health();
    const apiPortUp = await this.portOpen(cfg.api.port);
    const tunnelUp = await this.tunnelRunning();
    const lan = this.lanIp();
    const publicUrl = tunnelUp ? (this.tunnelUrl || cfg.tunnel.lastUrl || '') : '';
    const urls = {
      localAdmin: `http://127.0.0.1:${cfg.api.port}/admin/`,
      localMobile: `http://127.0.0.1:${cfg.api.port}/m/`,
      lanAdmin: `http://${lan}:${cfg.api.port}/admin/`,
      publicAdmin: publicUrl ? `${publicUrl}/admin/` : '',
      publicMobile: publicUrl ? `${publicUrl}/m/` : '',
    };
    return {
      busy: this.busy,
      lastError: this.lastError,
      now: nowIso(),
      lan,
      urls,
      services: {
        mysql: {
          running: mysqlUp,
          healthy: mysqlUp,
          port: cfg.mysql.port,
          startedAt: this.startedAt.mysql || null,
          external: mysqlUp && !this.children.mysql,
        },
        api: {
          running: Boolean(apiHealth) && apiPortUp,
          healthy: Boolean(apiHealth),
          port: cfg.api.port,
          startedAt: this.startedAt.api || null,
          external: Boolean(apiHealth) && !this.children.api && !this.detached.api,
          managed: Boolean(this.detached.api),
          version: apiHealth?.data?.version || '',
        },
        tunnel: {
          enabled: cfg.tunnel.enabled,
          running: tunnelUp,
          url: publicUrl,
          startedAt: this.startedAt.tunnel || null,
          external: tunnelUp && !this.children.tunnel && !this.detached.tunnel,
          managed: Boolean(this.detached.tunnel),
          error: tunnelUp ? '' : this.lastTunnelError,
        },
      },
      config: this.store.getPublic(),
      logs: {
        api: this.tail('api', 12),
        mysql: this.tail('mysql', 8),
        tunnel: this.tail('tunnel', 8),
      },
    };
  }

  async shutdown() {
    await this.terminateChild('api');
    await this.terminateChild('tunnel');
    // 启动器退出不默认停止 MySQL；由「停止全部服务」显式执行。
    for (const stream of Object.values(this.logStreams)) stream?.end();
  }
}

module.exports = { ProcessManager };
