import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { brief, queryWords, readChoices, Repo, tree } from '../dist/index.mjs';

const files = {
  'src/backoff.ts': '// Waits longer after each failure before trying again.\nexport const MAX = 5;\n\n// How long to wait before the next try.\nexport function retryDelay(n: number) {\n  return 2 ** n;\n}\n',
  'src/login.ts': "import { retryDelay } from './backoff';\n// Signs a person in with a one-time code.\nexport class Session {\n  async signIn(code: string) {\n    return retryDelay(1);\n  }\n}\n",
  'src/login.test.ts': "// retry retry retry\nfunction retryDelayTest() {}\n",
  'tool.py': '#!/usr/bin/env python3\n"""Resizes images in bulk."""\ndef shrink_image(path):\n    pass\n',
  'docs/retry.md': '# Retry\nretry delay retry delay\n',
  'package-lock.json': '{}',
};
let dir; let repo;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ollie-'));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  repo = new Repo(dir); await repo.build();
});
after(() => fs.rmSync(dir, { recursive: true }));

test('finds a symbol and its line over tests and docs', () => {
  const [top] = repo.search('where is the retry delay');
  assert.equal(top.entry.name, 'retryDelay'); assert.equal(top.entry.line, 4);
});
test('finds by a comment when no name matches', () => assert.equal(repo.search('one-time code')[0].entry.file, 'src/login.ts'));
test('a word being typed matches what it starts', () => assert.equal(repo.search('shrin')[0].entry.name, 'shrink_image'));
test('words and filler', () => { assert.deepEqual(queryWords('Where is the retryDelay defined?'), ['retry', 'delay']); assert.deepEqual(queryWords(''), []); });
test('the map lists source only, with blurbs and names', () => {
  const { text, ids } = brief(repo);
  assert.deepEqual(ids, ['tool.py', 'src/backoff.ts', 'src/login.ts']);
  assert.match(text, /backoff\.ts: Waits longer after each failure before trying again\. \{.*retryDelay/);
  assert.match(text, /tool\.py: Resizes images in bulk\./);
});
test('an answer becomes ranked places, and unknown ids are dropped', () => {
  const candidates = repo.search('retry delay').map((h) => h.entry); const { ids } = brief(repo);
  const got = readChoices('F2#retryDelay strong, C1 likely, F99 strong, C99 maybe, F3#nope maybe', repo, candidates, ids);
  assert.deepEqual(got.map((c) => `${c.confidence} ${c.entry.file}:${c.entry.line}`), ['strong src/backoff.ts:4', 'maybe src/login.ts:0']);
  assert.equal(got[0].why, 'How long to wait before the next try.');
  assert.deepEqual(readChoices('Nothing fits.', repo, candidates, ids), []);
});
test('a file read again or deleted moves the index', async () => {
  fs.writeFileSync(path.join(dir, 'src/new.ts'), 'export function zebraCrossing() {}\n');
  await repo.read('src/new.ts'); assert.equal(repo.search('zebra')[0].entry.name, 'zebraCrossing');
  fs.rmSync(path.join(dir, 'src/new.ts')); await repo.read('src/new.ts'); assert.equal(repo.search('zebra').length, 0);
});
test('the tree holds every source file once', () => {
  const all = (m) => [...m.files, ...m.modules.flatMap(all)]; assert.equal(all(tree(repo)).length, repo.source().length);
});
