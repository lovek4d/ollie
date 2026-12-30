import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const src = 'engine/src'; const hash = createHash('sha256');
for (const f of fs.readdirSync(src).sort()) hash.update(f).update(fs.readFileSync(path.join(src, f)));
const define = { OLLIE_BUILD: JSON.stringify(hash.digest('hex').slice(0, 16)) };

const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', logLevel: 'warning', define, loader: { '.wasm': 'binary' } };
// The parser finds itself by import.meta.url, which CommonJS doesn't have
const cjs = { format: 'cjs', alias: { 'web-tree-sitter': path.resolve('node_modules/web-tree-sitter/web-tree-sitter.cjs'), 'web-tree-sitter/web-tree-sitter.wasm': path.resolve('node_modules/web-tree-sitter/web-tree-sitter.wasm') } };
await build({ ...common, entryPoints: ['engine/src/index.ts'], outfile: 'engine/dist/index.mjs' });
await build({ ...common, entryPoints: ['engine/src/cli.ts'], outfile: 'engine/dist/cli.mjs', banner: { js: '#!/usr/bin/env node' } });
await build({ ...common, ...cjs, entryPoints: ['vscode/src/extension.ts'], outfile: 'vscode/dist/extension.cjs', external: ['vscode'] });
// Tree-sitter's runtime is in every bundle, and its licence goes with it
for (const d of ['engine', 'vscode']) fs.copyFileSync('node_modules/web-tree-sitter/LICENSE', `${d}/dist/tree-sitter-LICENSE.txt`);
