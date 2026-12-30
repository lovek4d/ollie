// The open folders and their indexes. A search is about one: the folder that holds the active file, else the first.
import path from 'node:path';
import * as vscode from 'vscode';
import { Repo } from '../../engine/src/index';

export class Repos {
  private held = new Map<string, { repo: Repo; ready: Promise<void> }>();
  private changed = new vscode.EventEmitter<void>();
  readonly onChange = this.changed.event;

  scope(): string | undefined {
    const all = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    const file = vscode.window.activeTextEditor?.document.uri.fsPath;
    return all.filter((r) => file?.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0] ?? all[0];
  }

  open(root: string): { repo: Repo; ready: Promise<void> } {
    let h = this.held.get(root);
    if (!h) {
      const repo = new Repo(root);
      const build = repo.build({ fresh: this.fresh.delete(root) }).then(() => this.changed.fire());
      h = { repo, ready: build };
      // The first time takes a few seconds, later ones about one
      vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Ollie: indexing ${repo.name}` }, () => build.catch(() => {}));
      h.ready.catch(() => this.held.delete(root));
      this.held.set(root, h);
    }
    return h;
  }
  // Reads every file again, not the saved index
  private fresh = new Set<string>();
  rebuild() { for (const root of this.held.keys()) this.fresh.add(root); this.held.clear(); this.changed.fire(); }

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
