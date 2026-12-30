import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { cacheDir, Repo } from '../dist/index.mjs';
import { makeRepo, offline } from './helpers.mjs';

const files = { 'a.js': '// Tries again.\nexport function retry() {\n  function inner() {}\n}\n', 'b.js': 'export const go = () => 1;\n' };
let made;
beforeEach(() => { made = makeRepo(files); });
afterEach(() => made.remove());
const open = (o = {}) => new Repo(made.root, { cache: made.cache, ...o });
const shape = (r) => [...r.files.values()].map((f) => ({ ...f, entries: f.entries.map((e) => ({ ...e, tf: [...e.tf] })) }));

test('opening a repo again reads only what changed, and gives the same index', async () => {
  const first = open(); assert.equal((await first.build()).read, 2);
  const again = open(); assert.equal((await again.build()).read, 0);
  assert.deepEqual(shape(again), shape(first)); assert.deepEqual(again.search('retry').map((h) => h.score), first.search('retry').map((h) => h.score));
  made.put('b.js', 'export const no = () => 1;\n'); made.put('c.js', ''); fs.rmSync(path.join(made.root, 'a.js'));
  const later = open(); assert.equal((await later.build()).read, 2);
  assert.deepEqual([...later.files.keys()], ['b.js', 'c.js']); assert.ok(later.place('b.js', 'no').name === 'no');
  assert.equal((await open().build({ fresh: true })).read, 2);
});
test('an index that is broken or gone is made again', async () => {
  const r = open(); await r.build();
  fs.writeFileSync(r.savedAt, '{"build":'); assert.equal((await open().build()).read, 2);
  fs.rmSync(path.dirname(r.savedAt), { recursive: true }); assert.equal((await open().build()).read, 2);
});
test('the index is outside the repo, for this user only', { skip: process.platform === 'win32' }, async () => {
  const r = open(); await r.build();
  assert.ok(r.savedAt.startsWith(made.cache)); assert.equal(fs.statSync(r.savedAt).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(made.root).sort(), ['a.js', 'b.js']);
  assert.match(cacheDir({}, 'darwin'), /Library\/Caches\/ollie$/);
});
test('offline, the regexes stand in, and the parser takes over once it can be had', async () => {
  fs.rmSync(path.join(made.cache, 'grammars'));
  const off = open({ fetch: offline }); await off.build();
  assert.equal(off.parsers.missing.get('javascript'), 'offline');
  assert.equal(off.place('a.js', 'retry').line, 1); assert.equal(off.place('a.js', 'inner').parent, '');
  assert.equal((await open({ fetch: offline }).build()).read, 0);
  const on = open(); assert.equal((await on.build()).read, 2); assert.equal(on.place('a.js', 'inner').parent, 'retry');
});
test('a download that is not the pinned file is refused and not kept', async () => {
  fs.rmSync(path.join(made.cache, 'grammars'));
  const head = Buffer.alloc(512); head.write('package/tree-sitter-javascript.wasm'); head.write('00000000004', 124);
  const tgz = gzipSync(Buffer.concat([head, Buffer.from('evil'), Buffer.alloc(508)]));
  const r = open({ fetch: async () => new Response(tgz) }); await r.build();
  assert.match(r.parsers.missing.get('javascript'), /not the file Ollie expects/);
  assert.ok(!fs.existsSync(path.join(made.cache, 'grammars'))); assert.ok(r.place('a.js', 'retry').name);
});
test('a damaged grammar on disk is downloaded again', async () => {
  fs.rmSync(path.join(made.cache, 'grammars'));
  await open().build();
  const [f] = fs.readdirSync(path.join(made.cache, 'grammars')); fs.writeFileSync(path.join(made.cache, 'grammars', f), 'x');
  const r = open(); await r.build(); assert.equal(r.parsers.missing.size, 0);
});
