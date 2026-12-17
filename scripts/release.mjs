#!/usr/bin/env node
/**
 * Releases (M8 task 8; docs/project/releasing.md).
 *
 *   pnpm release 1.0.0 [--dry-run]   bump every version, move CHANGELOG's Unreleased notes under
 *                                    1.0.0, commit "Release v1.0.0" and tag v1.0.0 (not pushed)
 *   node scripts/release.mjs notes 1.0.0   print 1.0.0's notes (the release workflow uses this)
 *
 * Pushing the tag starts .github/workflows/release.yml, which waits for CI on that commit and
 * publishes the GitHub release with the Supernote APK and a self-hostable copy of the web app.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(root, p);
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const PACKAGES = [
  'package.json',
  'apps/web/package.json',
  'packages/app-core/package.json',
  'packages/schema/package.json',
  'packages/sketch/package.json',
];
const CRATES = ['kinematics-core', 'kinematics-wasm', 'project-model'];

function fail(msg) {
  console.error(`release: ${msg}`);
  process.exit(1);
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** -1, 0 or 1; a pre-release sorts before its release. */
function compare(a, b) {
  const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
  for (let i = 1; i <= 3; i++) if (+x[i] !== +y[i]) return +x[i] < +y[i] ? -1 : 1;
  if (x[4] === y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  return x[4] < y[4] ? -1 : 1;
}

/** The notes under `## [heading]`, up to the next `## ` heading. */
function section(changelog, heading) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${heading}]`));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

const [cmd, ...rest] = process.argv.slice(2);
const changelog = readFileSync(at('CHANGELOG.md'), 'utf8');

if (cmd === 'notes') {
  const v = rest[0];
  const notes = v && section(changelog, v);
  if (!notes) fail(`CHANGELOG.md has no notes for ${v ?? '(no version given)'}`);
  process.stdout.write(`${notes}\n`);
  process.exit(0);
}

const version = cmd;
const dry = rest.includes('--dry-run');
if (!version || !SEMVER.test(version)) fail('give the new version, e.g. pnpm release 1.0.0 (or 1.0.0-rc.1)');
const current = JSON.parse(readFileSync(at('package.json'), 'utf8')).version;
if (compare(version, current) <= 0) fail(`${version} is not after the current version ${current}`);
const notes = section(changelog, 'Unreleased');
if (!notes) fail('CHANGELOG.md has nothing under ## [Unreleased]: write what changed first');
if (git('tag', '--list', `v${version}`)) fail(`the tag v${version} already exists`);
if (!dry) {
  if (git('status', '--porcelain')) fail('the working tree has changes: commit or stash them first');
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('release from main');
}

const today = new Date().toISOString().slice(0, 10);
const plan = [
  `version ${current} → ${version} in ${PACKAGES.length} package.json files, the Cargo workspace and Cargo.lock`,
  `CHANGELOG.md: Unreleased → ## [${version}] - ${today}`,
  `commit "Release v${version}" and tag v${version} (annotated)`,
];
if (dry) {
  console.log(
    `Dry run, nothing written. Would:\n${plan.map((p) => `  - ${p}`).join('\n')}\n\nNotes:\n\n${notes}`,
  );
  process.exit(0);
}

for (const p of PACKAGES) {
  const text = readFileSync(at(p), 'utf8');
  const next = text.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text) fail(`no version field in ${p}`);
  writeFileSync(at(p), next);
}
const cargo = readFileSync(at('Cargo.toml'), 'utf8');
const cargoNext = cargo.replace(/(\[workspace\.package\][^[]*?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`);
if (cargoNext === cargo) fail('no [workspace.package] version in Cargo.toml');
writeFileSync(at('Cargo.toml'), cargoNext);
let lock = readFileSync(at('Cargo.lock'), 'utf8');
for (const c of CRATES)
  lock = lock.replace(new RegExp(`(name = "${c}"\\nversion = ")[^"]+(")`), `$1${version}$2`);
writeFileSync(at('Cargo.lock'), lock);
writeFileSync(
  at('CHANGELOG.md'),
  changelog.replace(
    `## [Unreleased]\n\n${notes}`,
    `## [Unreleased]\n\n## [${version}] - ${today}\n\n${notes}`,
  ),
);
git('add', '-A');
git('commit', '-q', '-m', `Release v${version}`);
git('tag', '-a', `v${version}`, '-m', `Mechanical Sketchbook ${version}`);
console.log(
  `Released v${version} locally:\n${plan.map((p) => `  - ${p}`).join('\n')}\n\nPublish it with:\n  git push origin main v${version}`,
);
