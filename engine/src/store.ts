// Where Ollie keeps things between runs: one index a repo, and the grammars every repo shares. All of it can be deleted at
// any time, and is made again.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { replaceFile } from './grammars';
import type { Entry, FileRec } from './repo';

// A hash of the engine's own source, put in by build.mjs: an index made by other code is made again
declare const OLLIE_BUILD: string;
const UNUSED_DAYS = 30;

export function cacheDir(env = process.env, platform = process.platform): string {
  const home = os.homedir();
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ollie');
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ollie', 'Cache');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ollie');
}
export const grammarsIn = (dir: string) => path.join(dir, 'grammars');

// A file as it was read: what tells whether it changed since, and what read it
export interface Seen { mtime: number; ctime: number; size: number; by: string }
export interface Kept { rec: FileRec; seen: Seen }

export class Store {
  readonly file: string;
  constructor(dir: string, private root: string) {
    this.file = path.join(dir, 'index', `${path.basename(root).replace(/[^\w.-]/g, '_')}-${createHash('sha256').update(root).digest('hex').slice(0, 12)}.json`);
  }

  // The repo's files as last saved, or none when there is no index this code can use.
  async load(): Promise<Map<string, Kept>> {
    const out = new Map<string, Kept>();
    try {
      const { build, root, words, files } = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (build !== OLLIE_BUILD || root !== this.root) return out;
      for (const { seen, entries, ...rec } of files) {
        rec.entries = entries.map(({ tf, ...e }: { tf: number[] }) => {
          const map = new Map<string, number>();
          for (let i = 0; i < tf.length; i += 2) map.set(words[tf[i]], tf[i + 1]);
          return { ...e, file: rec.file, tf: map };
        });
        out.set(rec.file, { rec, seen });
      }
      const now = new Date(); await fs.utimes(this.file, now, now).catch(() => {});
    } catch { out.clear(); }
    return out;
  }

  async save(files: Iterable<Kept>) {
    const ids = new Map<string, number>();
    const id = (w: string) => { let n = ids.get(w); if (n === undefined) ids.set(w, n = ids.size); return n; };
    const packed = [...files].map(({ rec, seen }) => ({ ...rec, seen, entries: rec.entries.map(({ tf, file: _, ...e }: Entry) => ({ ...e, tf: [...tf].flatMap(([w, n]) => [id(w), n]) })) }));
    await replaceFile(this.file, JSON.stringify({ build: OLLIE_BUILD, root: this.root, words: [...ids.keys()], files: packed }));
    await this.tidy();
  }

  // Indexes nobody has opened for a month go, such as those of deleted worktrees
  private async tidy() {
    const dir = path.dirname(this.file);
    for (const f of await fs.readdir(dir)) {
      const at = path.join(dir, f);
      if (Date.now() - (await fs.stat(at).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs > UNUSED_DAYS * 864e5) await fs.rm(at, { force: true });
    }
  }
}
