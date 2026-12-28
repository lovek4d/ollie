// The repos that can be searched, and their indexes: the open folders, and every repo directly inside a folder in ollie.roots.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { Repo } from '../../engine/src/index';

const home = (p: string) => p.replace(/^~(?=$|\/)/, os.homedir());

export class Repos {
  private held = new Map<string, { repo: Repo; ready: Promise<void> }>();
  current?: string;
  private changed = new vscode.EventEmitter<void>();
  readonly onChange = this.changed.event;

  async list(): Promise<string[]> {
    const open = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    const found: string[] = [];
    for (const root of vscode.workspace.getConfiguration('ollie').get<string[]>('roots', []).map(home)) {
      const inside = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
      for (const d of inside) if (d.isDirectory() && await fs.stat(path.join(root, d.name, '.git')).then(() => true, () => false)) found.push(path.join(root, d.name));
    }
    return [...new Set([...open, ...found])];
  }

  // The repo a search is about: the one picked last, else the open file's, else the first.
  async scope(): Promise<string | undefined> {
    const all = await this.list();
    if (this.current && all.includes(this.current)) return this.current;
    const file = vscode.window.activeTextEditor?.document.uri.fsPath;
    return all.filter((r) => file?.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0] ?? all[0];
  }
  choose(root: string) { this.current = root; this.changed.fire(); }

  open(root: string): { repo: Repo; ready: Promise<void> } {
    let h = this.held.get(root);
    if (!h) {
      const repo = new Repo(root);
      h = { repo, ready: repo.build().then(() => this.changed.fire()) };
      h.ready.catch(() => this.held.delete(root));
      this.held.set(root, h);
    }
    return h;
  }
  rebuild() { this.held.clear(); this.changed.fire(); }

  private late = new Set<string>();
  private timer?: NodeJS.Timeout;
  touched(file: string) {
    for (const [root, { repo }] of this.held) {
      const rel = path.relative(root, file).split(path.sep).join('/');
      if (repo.wants(rel)) this.late.add(`${root}\0${rel}`);
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const files = [...this.late]; this.late.clear();
      for (const f of files) { const [root, rel] = f.split('\0'); await this.held.get(root)?.repo.read(rel); }
      if (files.length) this.changed.fire();
    }, 500);
  }
}
