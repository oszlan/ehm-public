#!/usr/bin/env node
/**
 * 生成 THIRD-PARTY-NOTICES.md（第三方开源组件许可清单）。
 *
 * 用法（仓库根目录执行）：
 *   pnpm licenses list --prod --json | node scripts/third-party-notices.mjs > THIRD-PARTY-NOTICES.md
 *
 * 仅统计生产依赖（--prod）；开发/构建依赖不随制品分发，不在本清单内。
 * 运行时基础设施（MySQL、MinIO、Redis、nginx 等）以独立进程/容器方式部署，
 * 未与本项目代码链接或派生，其许可见各自官方发行说明。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { argv, env } from 'node:process';

const input = argv[2] && argv[2] !== '-' ? readFileSync(argv[2], 'utf8') : readFileSync(0, 'utf8');
const groups = JSON.parse(input);

const LICENSE_TITLE = {
  'MIT': 'MIT License',
  'Apache-2.0': 'Apache License 2.0',
  'BSD-3-Clause': 'BSD 3-Clause License',
  'BSD-2-Clause': 'BSD 2-Clause License',
  'ISC': 'ISC License',
  '0BSD': 'Zero-Clause BSD License',
  'BlueOak-1.0.0': 'Blue Oak Model License 1.0.0',
  'Python-2.0': 'Python License 2.0',
};

const licenses = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length || a.localeCompare(b));
const total = licenses.reduce((n, k) => n + groups[k].length, 0);
const generated = new Date().toISOString().slice(0, 10);

const lines = [];
lines.push('# THIRD-PARTY-NOTICES');
lines.push('');
lines.push(`本项目（EquipHire Management, EHM）随制品分发的第三方生产依赖共 **${total}** 个，许可分类如下。`);
lines.push('各依赖的完整许可文本可在对应包的仓库或 `node_modules` 目录中查阅。');
lines.push('');
lines.push('## 许可分类');
lines.push('');

for (const lic of licenses) {
  const pkgs = groups[lic]
    .map((p) => ({ name: p.name, version: p.version }))
    .sort((a, b) => a.name.localeCompare(b.name));
  lines.push(`### ${LICENSE_TITLE[lic] ?? lic} (\`${lic}\`) — ${pkgs.length} 个`);
  lines.push('');
  for (const p of pkgs) {
    lines.push(`- \`${p.name}@${p.version}\``);
  }
  lines.push('');
}

lines.push('## 运行时基础设施');
lines.push('');
lines.push('下列组件以独立进程或容器方式部署，未与本项目代码链接、派生或静态打包，其许可条款以各自官方发行说明为准：');
lines.push('');
lines.push('- MySQL 8（GPLv2，或商业授权）');
lines.push('- MinIO（AGPLv3）');
lines.push('- Redis（BSD-3-Clause / RSALv2，视发行版本而定）');
lines.push('- nginx（BSD-2-Clause）');
lines.push('');
lines.push(`_本清单由 \`scripts/third-party-notices.mjs\` 于 ${generated} 依据 \`pnpm licenses list --prod --json\` 生成。_`);
lines.push('');

const out = argv[3] && argv[3] !== '-' ? argv[3] : null;
const content = lines.join('\n');
if (out) {
  writeFileSync(out, content, 'utf8');
} else {
  process.stdout.write(content);
}
