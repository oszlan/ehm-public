import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * DTO 必须以运行时导入进入控制器：若用 `import type` 引入，emitDecoratorMetadata 会把 design:type 退化为 Object，
 * 全局 ValidationPipe 将跳过校验，非法入参直接 500（评审 P0-9 的根因之一）。
 * 本测试扫描所有含 `@Body() dto: XxxDto` 的源文件，禁止对其 DTO 使用 type-only 导入。
 */
const SRC = join(__dirname, '..', 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.ts') && !full.endsWith('.dto.ts')) out.push(full);
  }
  return out;
}

function dtoNames(body: string): Set<string> {
  const names = new Set<string>();
  for (const m of body.matchAll(/@Body\(\)\s+\w+:\s*([A-Z]\w*Dto)\b/g)) names.add(m[1]!);
  for (const m of body.matchAll(/@Query\(\)\s+\w+:\s*([A-Z]\w*Dto)\b/g)) names.add(m[1]!);
  return names;
}

describe('控制器 DTO 运行时导入', () => {
  const files = walk(SRC).filter((f) => /@(Body|Query)\(\)/.test(readFileSync(f, 'utf8')));

  it('扫描到使用 DTO 的源文件', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file.slice(SRC.length + 1)} 中作为 @Body/@Query 类型的 DTO 不是 type-only 导入`, () => {
      const body = readFileSync(file, 'utf8');
      const used = dtoNames(body);
      const typeOnly = new Set<string>();
      for (const m of body.matchAll(/import\s+type\s*\{([^}]*)\}\s*from/g)) {
        for (const name of m[1]!.split(',')) typeOnly.add(name.trim().split(/\s+as\s+/)[0]!.trim());
      }
      const bad = [...used].filter((n) => typeOnly.has(n));
      expect(bad, `以下 DTO 被声明为 import type，ValidationPipe 将失效：${bad.join(', ')}`).toEqual([]);
    });
  }
});
