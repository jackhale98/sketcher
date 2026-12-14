// Generates src/generated/project.ts from the canonical JSON Schema.
// Run via `pnpm gen:types`; CI fails if the committed output differs (`pnpm check:generated`).
import { compileFromFile } from 'json-schema-to-typescript';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, '../schema/project.v1.schema.json');
const outPath = resolve(here, '../src/generated/project.ts');

const ts = await compileFromFile(schemaPath, {
  bannerComment:
    '/* eslint-disable */\n/**\n * GENERATED from schema/project.v1.schema.json by scripts/generate-types.mjs.\n * Do not edit by hand. Run `pnpm gen:types`.\n */',
  additionalProperties: false,
  unreachableDefinitions: true,
  strictIndexSignatures: true,
  style: { singleQuote: true, printWidth: 110 },
});
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, ts);
console.log(`wrote ${outPath}`);
