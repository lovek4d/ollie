// One repo's index: every file and symbol with its words, and the search over them. It is held in memory and saved on disk,
// so opening a repo again reads only the files that changed.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { byRegex, header, readable, type Found, type Sym } from './extract';
import { languageOf, type Language } from './grammars';
import { Parsers } from './parse';
import { cacheDir, grammarsIn, Store, type Kept, type Seen } from './store';
import { queryWords, words } from './text';

const run = promisify(execFile);
const MAX_BYTES = 400_000;
const SKIP = /(^|\/)(node_modules|dist|build|out|vendor|\.next|coverage|\.git)\/|\.min\.|(^|\/)(package-lock|pnpm-lock|yarn)\b|\.d\.ts$/;
const TEST = /(^|\/)(tests?|__tests__|spec|fixtures?|e2e)\/|[.-](test|spec|bench|fixture)\.|(^|\/)(test_|fake-)|_test\./;
const DOC = /\.mdx?$|(^|\/)docs?\//;
// Languages where a value is exported by where it is or how it is named, which says too little to list it
const SCRIPT = /\.(?:[mc]?[jt]sx?|vue|svelte)$/;
const UNSAID = /\.(py|go|c|h|cc|cpp|hpp|rb|php|sh|bash)$/;
const W = { name: 5, file: 3, doc: 2, sig: 1, body: 1 };

// A place to land on. Lines are as in Sym (extract.ts), and a file's own entry comes first with the names it calls at its top.
export interface Entry extends Sym { file: string; tf: Map<string, number> }
export interface FileRec { file: string; test: boolean; docs: boolean; blurb: string; names: string[]; doc: string; imports: string[]; lines: number; entries: Entry[] }
// cache is where the index and grammars are kept, fetch what downloads a grammar
export interface RepoOptions { cache?: string; fetch?: typeof fetch }
export interface Hit { entry: Entry; score: number }

export class Repo {
  readonly files = new Map<string, FileRec>();
  private df = new Map<string, number>();
  private count = 0;
  private stale = true;
  private seen = new Map<string, Seen>();
  private store: Store;
  readonly parsers: Parsers;
  constructor(readonly root: string, { cache = cacheDir(), fetch }: RepoOptions = {}) {
    this.store = new Store(cache, root);
    this.parsers = new Parsers(grammarsIn(cache), fetch);
  }
  get name() { return path.basename(this.root); }
  get savedAt() { return this.store.file; }

  // Reads the repo, taking from disk what hasn't changed since. fresh reads every file again.
  async build({ fresh = false } = {}): Promise<{ read: number }> {
    const [found, kept] = await Promise.all([this.list(), fresh ? new Map<string, Kept>() : this.store.load()]);
    const list = found.sort();
    await this.prepare(list);
    this.files.clear(); this.seen.clear();
    let read = 0;
    // A few at a time, so an editor stays responsive in between
    for (let i = 0; i < list.length; i += 16) {
      await Promise.all(list.slice(i, i + 16).map(async (f) => {
        const old = kept.get(f); const now = old && await this.look(f);
        if (old && now && (Object.keys(now) as (keyof Seen)[]).every((k) => now[k] === old.seen[k])) { this.files.set(f, old.rec); this.seen.set(f, old.seen); }
        else { await this.read(f); if (this.files.has(f)) read++; }
      }));
    }
    // In a steady order, however the reads finished
    const held = new Map(this.files); this.files.clear();
    for (const f of list) { const rec = held.get(f); if (rec) this.files.set(f, rec); }
    this.stale = true;
    // The index works without being saved, on a full disk say
    if (read || kept.size !== this.files.size) await this.store.save([...this.files].map(([f, rec]) => ({ rec, seen: this.seen.get(f)! }))).catch(() => {});
    return { read };
  }

  private prepare(files: string[]) {
    const all = new Set(files.map((f) => this.language(f)).filter((l) => l !== undefined));
    // A .h file may be C++, whose grammar reads C too
    this.headers = all.has('cpp') ? 'cpp' : 'c';
    if (this.headers === 'cpp' && !files.some((f) => /\.c$/.test(f))) all.delete('c');
    return this.parsers.prepare(all);
  }
  private headers: Language = 'c';
  private language(file: string) { return file.endsWith('.h') ? this.headers : languageOf(file); }

  private async look(file: string): Promise<Seen | undefined> {
    const s = await fs.stat(path.join(this.root, file)).catch(() => undefined);
    return s && { mtime: s.mtimeMs, ctime: s.ctimeMs, size: s.size, by: this.parsers.by(this.language(file)) };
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
    const drop = () => { this.files.delete(file); this.seen.delete(file); };
    // Looked at before it is read, so a change in between is seen next time
    const seen = await this.look(file);
    if (!seen || seen.size > MAX_BYTES) { drop(); return; }
    let text: string;
    try { text = await fs.readFile(path.join(this.root, file), 'utf8'); } catch { drop(); return; }
    const lines = text.split(/\r?\n/);
    const docs = DOC.test(file);
    const doc = header(file, lines);
    const language = this.language(file);
    let found: Found | undefined;
    // A parser that broke leaves the file to be tried again next time
    try { found = language && this.parsers.symbols(language, text, lines); } catch { seen.by = 'failed'; }
    const { symbols: syms, calls } = found ?? byRegex(file, lines);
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
      for (const [t, n] of tf) tf.set(t, Math.round(n * 100) / 100);
      return { ...e, file, tf };
    };
    const top = { name: path.basename(file), kind: 'file' as const, line: 0, start: 0, end: lines.length - 1, parent: '', sig: '', doc: doc.slice(0, 1500), exported: false, calls };
    const entries = [entry(top, docs ? '' : text)];
    if (!docs) {
      // Each line's words belong to the innermost symbol around it
      const owner = new Array<number>(lines.length).fill(-1);
      syms.forEach((s, i) => owner.fill(i, s.start, s.end + 1));
      const own: string[][] = syms.map(() => []);
      owner.forEach((i, row) => { if (i >= 0 && row > syms[i].line) own[i].push(lines[row]); });
      syms.forEach((s, i) => entries.push(entry({ ...s, doc: s.doc.slice(0, 800) }, own[i].slice(0, 120).join('\n'))));
    }
    // What the map shows: what the file exports, then what else is in the open in it. JavaScript's classes stand for their methods.
    const main = inTheOpen(syms).filter((s) => s.kind !== 'field' && (s.kind !== 'method' || !SCRIPT.test(file)) && (s.kind !== 'constant' || (s.exported && !UNSAID.test(file))));
    const names = [...new Set([...main.filter((s) => s.exported), ...main].map((s) => s.name))];
    this.seen.set(file, seen);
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

  // A place in a file by name: the outermost symbol so named, or the file's top when it has none.
  place(file: string, name?: string): Entry | undefined {
    const f = this.files.get(file);
    if (!f) return undefined;
    const plain = (n: string) => n.replace(/[#?!]/g, '');
    const depth = (e: Entry) => (e.parent ? e.parent.split('.').length : 0);
    const named = name ? f.entries.filter((e) => e.kind !== 'file' && plain(e.name) === plain(name)) : [];
    return named.sort((a, b) => depth(a) - depth(b))[0] ?? f.entries[0];
  }

  // A file's symbols worth listing when it is opened up: those in the open in it, and values only when they are exported.
  outline(file: string): Entry[] {
    const [, ...entries] = this.files.get(file)?.entries ?? [];
    return inTheOpen(entries).filter((e) => e.kind !== 'field' && (e.kind !== 'constant' || (e.exported && !UNSAID.test(file))));
  }

  // The files a person would call the code: no tests, no docs. In a steady order, so the prompt's cached start stays the same.
  source(): FileRec[] { return [...this.files.values()].filter((f) => !f.test && !f.docs).sort((a, b) => (a.file < b.file ? -1 : 1)); }
}

// The symbols that aren't inside a function or a value: at the top of the file, or only in classes, modules and the like.
function inTheOpen<T extends Sym>(syms: T[]): T[] {
  const closed = new Set<string>();
  return syms.filter((s) => {
    const open = !closed.has(s.parent);
    if (!open || !['class', 'type'].includes(s.kind)) closed.add(s.parent ? `${s.parent}.${s.name}` : s.name);
    return open;
  });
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
