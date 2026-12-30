import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Repo } from '../dist/index.mjs';
import { makeRepo } from './helpers.mjs';

const files = {
  'a.js': `// The file.
const fs = require('fs');
// Swaps the logger.
const setLogger = wrap(async (next) => {
  current = next;
});
export const LIMIT = 5, OTHER = 6;
const NAMES = [1].map((n) => n);
class Queue {
  #held = [];
  // Runs it all.
  async run(
    first,
    second,
  ) {
    const local = 3;
    const helper = (x) => retry(x);
    return helper(this.#next());
  }
  #next() { return new Job(); }
}
const actions = { stop() {}, 'card-bump': (tap) => tap, go: wrap(() => 1) };
Queue.prototype.clear = function () {};
const text = 'function fake() {}';
function late() {}
export { late as later };
(() => {
  const inside = 1;
  function handler() {}
})();
start();
`,
  'b.ts': `export interface Options { a: number }
export type Id = string;
enum Colour { Red }
export function over(a: string): void;
export function over(a: number): void;
export function over(a: unknown) { go(a); }
export abstract class Base<T> {
  private size = 1;
  handle = (e: Event) => { };
  abstract act(): void;
}
namespace Deep { export const x = () => 1; }
`,
  'c.tsx': 'export const View = () => <div onClick={() => go()}>hi</div>;\n',
  'd.py': `"""The module."""
LIMIT = 5
@cache
def shrink(
    path,
):
    """Makes it small."""
    def inner():
        return save(path)
    return inner()

class Box(Base):
    size = 1
    async def open(self):
        self.lid.lift()
_hidden = lambda x: x
`,
  'e.go': 'package a\n\nconst Max = 1\n\ntype Queue struct{}\n\n// Runs it.\nfunc (q *Queue) Run(a int) error {\n\treturn q.next()\n}\n\nfunc helper() {}\n',
  'f.rs': 'pub struct Queue;\nimpl Queue {\n    /// Runs it.\n    #[inline]\n    pub fn run(&self) { self.next(); }\n}\nfn helper() {}\nconst MAX: u8 = 1;\n',
  'G.java': 'public class G {\n  private int size;\n  @Override\n  public void run() { next(); }\n}\n',
  'h.c': '#define MAX 1\nstruct point { int x; };\ntypedef struct { int y; } Pair;\nstatic char *name_of(int a)\n{\n  return find(a);\n}\n',
  'i.cpp': 'namespace app {\nclass Queue { public: void run(); int size() { return 1; } };\nvoid Queue::run() { next(); }\n}\n',
  'i.h': 'class Header { void go(); };\n',
  'J.cs': 'namespace A;\npublic class J {\n  public int Size { get; set; }\n  public void Run() { Next(); }\n}\n',
  'k.rb': 'module A\n  class Queue\n    MAX = 1\n    def run\n      go(1)\n    end\n    def self.make; end\n    def ready?; end\n  end\nend\n',
  'l.php': '<?php\nfunction helper() {}\nclass L {\n  private $size;\n  const MAX = 1;\n  public function run() { $this->next(); }\n}\n',
  'm.sh': '#!/bin/bash\nMAX=1\nrun() {\n  helper a\n}\n',
  'n.swift': 'public struct Queue {\n  var size = 1\n  public func run() { next() }\n}\nextension Queue { func more() {} }\nfunc helper() {}\n',
};
let made; let repo;
before(async () => { made = makeRepo(files); repo = new Repo(made.root, { cache: made.cache }); await repo.build(); });
after(() => made.remove());

const all = (f) => repo.files.get(f).entries.slice(1);
const list = (f) => all(f).map((e) => `${e.kind} ${e.parent ? `${e.parent}.` : ''}${e.name}`);
const one = (f, name) => all(f).find((e) => e.name === name);

test('every language here has its parser', () => assert.deepEqual([...repo.parsers.missing], []));

test('JavaScript: methods, private ones, object methods, nested helpers and wrapped functions', () => {
  assert.deepEqual(list('a.js'), ['function setLogger', 'constant LIMIT', 'constant OTHER', 'constant NAMES', 'class Queue', 'field Queue.#held', 'method Queue.run',
    'function Queue.run.helper', 'method Queue.#next', 'constant actions', 'method actions.stop', 'method actions.card-bump', 'method actions.go', 'function clear', 'constant text', 'function late', 'constant inside', 'function handler']);
});
test('a symbol has its exact lines, whole signature, comment, exports and calls', () => {
  const run = one('a.js', 'run');
  assert.deepEqual([run.start, run.line, run.end], [11, 11, 18]);
  assert.equal(run.sig, 'async run( first, second, )'); assert.equal(run.doc, 'Runs it all.');
  assert.deepEqual(run.calls, ['helper', '#next']); assert.deepEqual(one('a.js', 'helper').calls, ['retry']); assert.deepEqual(one('a.js', '#next').calls, ['Job']);
  assert.equal(one('a.js', 'setLogger').doc, 'Swaps the logger.');
  assert.deepEqual(all('a.js').filter((e) => e.exported).map((e) => e.name), ['LIMIT', 'OTHER', 'late']);
  assert.ok(repo.files.get('a.js').entries[0].calls.includes('start'));
});
test('a symbol\'s words are its own, not those of what is nested in it', () => {
  assert.ok(!one('a.js', 'run').tf.has('retry')); assert.ok(one('a.js', 'run').tf.has('local'));
});
test('TypeScript', () => {
  assert.deepEqual(list('b.ts'), ['type Options', 'type Id', 'type Colour', 'function over', 'class Base', 'field Base.size', 'method Base.handle', 'method Base.act', 'type Deep', 'function Deep.x']);
  assert.equal(one('b.ts', 'over').line, 5);
  assert.deepEqual(list('c.tsx'), ['function View']); assert.ok(one('c.tsx', 'View').exported);
});
test('Python', () => {
  assert.deepEqual(list('d.py'), ['constant LIMIT', 'function shrink', 'function shrink.inner', 'class Box', 'field Box.size', 'method Box.open', 'function _hidden']);
  const s = one('d.py', 'shrink');
  assert.deepEqual([s.start, s.line, s.end, s.sig, s.doc], [2, 3, 9, 'def shrink( path, ):', 'Makes it small.']);
  assert.deepEqual(one('d.py', 'open').calls, ['lift']); assert.equal(one('d.py', '_hidden').exported, false);
});
test('the other languages', () => {
  assert.deepEqual(list('e.go'), ['constant Max', 'type Queue', 'method Queue.Run', 'function helper']);
  assert.deepEqual(list('f.rs'), ['type Queue', 'method Queue.run', 'function helper', 'constant MAX']); assert.equal(one('f.rs', 'run').doc, 'Runs it.');
  assert.deepEqual(list('G.java'), ['class G', 'field G.size', 'method G.run']);
  assert.equal(one('G.java', 'run').line, 3); assert.equal(one('G.java', 'run').start, 2);
  assert.deepEqual(list('h.c'), ['constant MAX', 'type point', 'type Pair', 'function name_of']); assert.equal(one('h.c', 'name_of').exported, false);
  assert.deepEqual(list('i.cpp'), ['type app', 'class app.Queue', 'method app.Queue.run', 'method app.Queue.size', 'method app.Queue.run']);
  assert.deepEqual(list('i.h'), ['class Header', 'method Header.go']);
  assert.deepEqual(list('J.cs'), ['class J', 'field J.Size', 'method J.Run']);
  assert.deepEqual(list('k.rb'), ['class A', 'class A.Queue', 'constant A.Queue.MAX', 'method A.Queue.run', 'method A.Queue.make', 'method A.Queue.ready?']);
  assert.deepEqual(list('l.php'), ['function helper', 'class L', 'field L.size', 'constant L.MAX', 'method L.run']);
  assert.deepEqual(list('m.sh'), ['constant MAX', 'function run']); assert.deepEqual(one('m.sh', 'run').calls, ['helper']);
  assert.deepEqual(list('n.swift'), ['class Queue', 'field Queue.size', 'method Queue.run', 'class Queue', 'method Queue.more', 'function helper']);
});
test('the map keeps to what a file has at its top', () => {
  assert.deepEqual(repo.files.get('a.js').names, ['LIMIT', 'OTHER', 'late', 'setLogger', 'Queue', 'clear', 'handler']);
  assert.deepEqual(repo.outline('a.js').map((e) => e.name), ['setLogger', 'LIMIT', 'OTHER', 'Queue', 'run', '#next', 'clear', 'late', 'handler']);
  assert.deepEqual(repo.files.get('d.py').names, ['shrink', 'Box', 'open', '_hidden']);
  assert.deepEqual(repo.files.get('k.rb').names, ['A', 'Queue', 'run', 'make', 'ready?']);
});
test('a name leads to the outermost symbol so named, with or without its marks', () => {
  assert.equal(repo.place('a.js', 'next').name, '#next'); assert.equal(repo.place('i.cpp', 'run').line, 1); assert.equal(repo.place('a.js', 'nope').kind, 'file');
});
