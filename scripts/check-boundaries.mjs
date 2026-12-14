#!/usr/bin/env node
// Enforces architecture boundaries that TypeScript alone does not (plan §7.2, AGENTS.md rules 2 and 8).
//  - app-core and sketch: no DOM/Canvas/Svelte imports or globals (tsconfig also omits the DOM lib).
//  - No app code imports from /spikes.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const failures = [];

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const domFree = ['packages/app-core/src', 'packages/sketch/src'];
const forbidden = [
  [/from\s+['"]svelte(\/[^'"]*)?['"]/, 'imports svelte'],
  [/from\s+['"]konva['"]/, 'imports konva'],
  [/(?<![\w./'"`$])(document|window|navigator|localStorage|indexedDB)\s*\./, 'uses a browser global'],
  [
    /\b(HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|OffscreenCanvas|Path2D)\b/,
    'uses a DOM/Canvas type',
  ],
];
for (const dir of domFree) {
  for (const file of walk(join(root, dir), ['.ts'])) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      // Ignore string literals (module paths, messages).
      const code = line.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''");
      for (const [re, why] of forbidden) {
        if (re.test(code)) failures.push(`${relative(root, file)}:${i + 1} ${why}: ${line.trim()}`);
      }
    });
  }
}

for (const dir of ['apps', 'packages']) {
  for (const file of walk(join(root, dir), ['.ts', '.svelte', '.js'])) {
    const text = readFileSync(file, 'utf8');
    if (/from\s+['"][^'"]*\/spikes\//.test(text) || /from\s+['"]@mechsketch\/spike-/.test(text)) {
      failures.push(`${relative(root, file)} imports spike code`);
    }
  }
}

if (failures.length) {
  console.error('Boundary violations:\n' + failures.map((f) => `  ${f}`).join('\n'));
  process.exit(1);
}
console.log('boundaries ok');
