import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { claude, Repo, Search } from '../dist/index.mjs';

const bin = path.join(import.meta.dirname, 'fake-claude.mjs');
let dir; let repo; let search; let opened = [];
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ollie-test-'));
  fs.writeFileSync(path.join(dir, 'log.ts'), '// Writes lines to a file.\nexport function setLogger(l) {}\nexport function clearLogger() {}\n');
  repo = new Repo(dir); await repo.build();
});
afterEach(() => { for (const s of opened.splice(0)) s.close(); fs.rmSync(dir, { recursive: true }); });

const logFile = () => path.join(dir, 'claude.jsonl');
const log = () => fs.readFileSync(logFile(), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const asked = () => log().filter((l) => l.asked).map((l) => l.asked);
const open = (env = {}, options = {}) => { search = new Search(repo, claude({ bin, env: { ...process.env, FAKE_LOG: logFile(), ANTHROPIC_API_KEY: 'k', ...env }, ...options })); opened.push(search); return search; };

test('the session starts with the map, before anything is asked, and never with an API key', async () => {
  await open().ready;
  const { start } = log()[0];
  assert.match(start.system, /F1 log\.ts: Writes lines to a file\. \{setLogger clearLogger\}/);
  assert.equal(start.key, null);
  assert.notEqual(start.cwd, dir);
  assert.equal(asked().length, 1);
});
test('a phrase asked before the session is ready waits for it', async () => {
  const at = performance.now();
  const a = await open({ FAKE_START: '400' }).ask('set logger');
  assert.ok(performance.now() - at >= 390);
  assert.equal(a.choices[0].entry.name, 'setLogger');
  assert.equal(a.reply.usage.cached, 95);
});
test('a follow-up goes to the same session, marked as one', async () => {
  open(); await search.ask('set logger'); await search.ask('and clearing it');
  assert.equal(log().filter((l) => l.start).length, 1);
  assert.match(asked()[1], /<search>set logger<\/search>/);
  assert.match(asked()[2], /<follow-up>and clearing it<\/follow-up>/);
  assert.doesNotMatch(asked()[2], /Searched before/);
});
test('an idle session closes, and a later follow-up starts one that knows the search so far', async () => {
  open({}, { idle: 50 }); await search.ask('set logger');
  await new Promise((r) => setTimeout(r, 120));
  await search.ask('and clearing it');
  assert.equal(log().filter((l) => l.start).length, 2);
  assert.match(asked().at(-1), /Searched before: "set logger"/);
});
test('stopping an answer keeps the session for the next phrase', async () => {
  open(); await search.ready;
  const stop = new AbortController();
  const slow = search.ask('never', { signal: stop.signal });
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(slow, { name: 'AbortError' });
  assert.equal((await search.ask('set logger')).choices.length, 1);
  assert.equal(log().filter((l) => l.start).length, 1);
});
test('what went wrong is said, and the next ask can still work', async () => {
  await assert.rejects(open().ask('signed out'), /Not logged in/);
  await assert.rejects(search.ask('crash'), /it broke/);
  assert.equal((await search.ask('set logger')).choices.length, 1);
  await assert.rejects(open({}, { timeout: 300 }).ask('never'), /took too long/);
  search = new Search(repo, claude({ bin: '/nowhere/claude' }));
  await assert.rejects(search.ready, /not found/);
});
test('closing leaves no files behind', async () => {
  await open().ready; const { cwd } = log()[0].start;
  assert.ok(fs.existsSync(cwd)); search.close(); assert.ok(!fs.existsSync(cwd));
});
