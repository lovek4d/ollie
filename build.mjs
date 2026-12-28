import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', logLevel: 'warning' };
await build({ ...common, entryPoints: ['engine/src/index.ts'], outfile: 'engine/dist/index.mjs' });
await build({ ...common, entryPoints: ['engine/src/cli.ts'], outfile: 'engine/dist/cli.mjs', banner: { js: '#!/usr/bin/env node' } });
await build({ ...common, entryPoints: ['vscode/src/extension.ts'], outfile: 'vscode/dist/extension.cjs', format: 'cjs', external: ['vscode'] });
