// One repo's index, held in memory: every file and symbol with its words, and the search over them.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { header, readable, symbols, type Kind } from './extract';
import { queryWords, words } from './text';

const run = promisify(execFile);
const MAX_BYTES = 400_000;
const SKIP = /(^|\/)(node_modules|dist|build|out|vendor|\.next|coverage|\.git)\/|\.min\.|(^|\/)(package-lock|pnpm-lock|yarn)\b|\.d\.ts$/;
const TEST = /(^|\/)(tests?|__tests__|spec|fixtures?|e2e)\/|[.-](test|spec|bench|fixture)\.|(^|\/)(test_|fake-)|_test\./;
const DOC = /\.mdx?$|(^|\/)docs?\//;
const EXPORTED = /^(export|pub|public|open|func|def|class)\b/;
const W = { name: 5, file: 3, doc: 2, sig: 1, body: 1 };

export interface Entry { file: string; name: string; kind: Kind; line: number; sig: string; doc: string; tf: Map<string, number> }
export interface FileRec { file: string; test: boolean; docs: boolean; blurb: string; names: string[]; doc: string; imports: string[]; lines: number; entries: Entry[] }
export interface Hit { entry: Entry; score: number }

export class Repo {
  readonly files = new Map<string, FileRec>();
  private df = new Map<string, number>();
  private count = 0;
  private stale = true;
  constructor(readonly root: string) {}
  get name() { return path.basename(this.root); }

  async build() {
    const list = await this.list();
    this.files.clear();
    for (let i = 0; i < list.length; i += 64) await Promise.all(list.slice(i, i + 64).map((f) => this.read(f)));
    this.stale = true;
  }

  private async list(): Promise<string[]> {
    try {
      const { stdout } = await run('git', ['-C', this.root, 'ls-files', '-z', '-co', '--exclude-standard'], { maxBuffer: 64e6 });
      return [...new Set(stdout.split('\0'))].filter((f) => this.wants(f));
    } catch {
      const all = await fs.readdir(this.root, { recursive: true, withFileTypes: true });
      return all.filter((e) => e.isFile()).map((e) => path.relative(this.root, path.join(e.parentPath, e.name))).filter((f) => this.wants(f)).slice(0, 20_000);
    }
  }
  wants(file: string) { return Boolean(file) && !file.startsWith('..') && readable(file) && !SKIP.test(file); }

  // Reads one file again, or drops it when it is gone.
  async read(file: string) {
    this.stale = true;
    let text: string;
    try {
      const at = path.join(this.root, file);
      if ((await fs.stat(at)).size > MAX_BYTES) { this.files.delete(file); return; }
      text = await fs.readFile(at, 'utf8');
    } catch { this.files.delete(file); return; }
    const lines = text.split(/\r?\n/);
    const docs = DOC.test(file);
    const doc = header(file, lines);
    const syms = symbols(file, lines);
    const fileWords = words(file.replace(/\.\w+$/, '').split('/').slice(-2).join(' '));
    const entry = (e: Omit<Entry, 'tf' | 'file'>, body: string): Entry => {
      const tf = new Map<string, number>();
      const put = (ws: string[], w: number) => { for (const t of ws) tf.set(t, (tf.get(t) ?? 0) + w); };
      put(words(e.name), W.name); put(fileWords, e.kind === 'file' ? W.name : W.file); put(words(e.doc), W.doc); put(words(e.sig), W.sig);
      // A body counts each word once or so: a long file uses every word somewhere, and that says little
      const own = new Map<string, number>();
      for (const t of words(body)) own.set(t, (own.get(t) ?? 0) + 1);
      const long = Math.max(1, own.size / 60);
      for (const [t, n] of own) tf.set(t, (tf.get(t) ?? 0) + (W.body * Math.min(4, 1 + Math.log2(n))) / long);
      return { ...e, file, tf };
    };
    const entries = [entry({ name: path.basename(file), kind: 'file', line: 0, sig: '', doc: doc.slice(0, 1500) }, docs ? '' : text)];
    if (!docs) for (const s of syms) entries.push(entry({ name: s.name, kind: s.kind, line: s.line, sig: s.sig, doc: s.doc.slice(0, 800) }, lines.slice(s.line + 1, Math.min(s.end, s.line + 120)).join('\n')));
    const names = [...new Set([...syms.filter((s) => EXPORTED.test(s.sig)), ...syms.filter((s) => s.kind !== 'constant' && s.kind !== 'method')].map((s) => s.name))];
    this.files.set(file, {
      file, docs, doc, entries, lines: lines.length, test: TEST.test(file),
      blurb: firstSentence(doc), names: names.slice(0, 16),
      imports: importsOf(file, text),
    });
  }

  private settle() {
    if (!this.stale) return;
    this.df = new Map(); this.count = 0;
    for (const f of this.files.values()) {
      if (f.docs) continue;
      for (const e of f.entries) { this.count++; for (const t of e.tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1); }
    }
    this.stale = false;
  }

  search(question: string, { limit = 30, perFile = 3 } = {}): Hit[] {
    this.settle();
    const typed = queryWords(question);
    if (!typed.length) return [];
    const wantTests = /\b(tests?|spec|fixtures?)\b/i.test(question);
    const wantDocs = /\b(docs?|adr|decisions?|readme|markdown file)\b/i.test(question);
    // A word still being typed counts as every word it starts
    const last = typed.at(-1)!;
    const terms = typed.map((t) => {
      let any = [t];
      if (t === last && t.length > 2 && !this.df.has(t)) any = [...this.df.keys()].filter((k) => k.startsWith(t)).sort((a, b) => a.length - b.length).slice(0, 6);
      return { any, idf: Math.log(1 + this.count / (1 + Math.max(0, ...any.map((k) => this.df.get(k) ?? 0)))) };
    });
    const total = terms.reduce((n, t) => n + t.idf, 0);
    const of = (e: Entry) => {
      let score = 0; let met = 0;
      for (const t of terms) {
        let tf = 0;
        for (const k of t.any) tf = Math.max(tf, e.tf.get(k) ?? 0);
        if (!tf) continue;
        score += t.idf * (tf / (tf + 2.5));
        met += t.idf * Math.min(1, tf);
      }
      return score * (0.4 + 0.6 * (met / total));
    };
    const hits: Hit[] = [];
    for (const f of this.files.values()) {
      const weight = (f.test && !wantTests ? 0.45 : 1) * (f.docs && !wantDocs ? 0.35 : 1);
      const whole = of(f.entries[0]);
      if (!whole && f.docs) continue;
      const own: Hit[] = [];
      f.entries.forEach((entry, i) => {
        const s = i ? of(entry) : whole;
        if (s > 0) own.push({ entry, score: (i ? s + 0.6 * whole : 1.45 * s) * weight });
      });
      own.sort((a, b) => b.score - a.score);
      hits.push(...own.slice(0, perFile));
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // A place in a file by name: that symbol, or the file's top when it has none so named.
  place(file: string, name?: string): Entry | undefined {
    const f = this.files.get(file);
    return f && ((name && f.entries.find((e) => e.kind !== 'file' && e.name === name)) || f.entries[0]);
  }

  // The files a person would call the code: no tests, no docs. In a steady order, so the prompt's cached start stays the same.
  source(): FileRec[] { return [...this.files.values()].filter((f) => !f.test && !f.docs).sort((a, b) => (a.file < b.file ? -1 : 1)); }
}

function firstSentence(doc: string): string {
  const s = doc.replace(/^[^\w[(`]*/, '');
  const cut = /^.{25,}?[.:;](?=\s|$)/.exec(s)?.[0] ?? s;
  const long = cut.length < 60 && s.length > cut.length ? s.slice(0, 150) : cut;
  return long.length > 150 ? `${long.slice(0, 149).replace(/\s+\S*$/, '')}…` : long;
}

function importsOf(file: string, text: string): string[] {
  const from = path.posix.dirname(file);
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:from|import|require)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]/g)) out.add(path.posix.normalize(path.posix.join(from, m[1])));
  return [...out];
}
