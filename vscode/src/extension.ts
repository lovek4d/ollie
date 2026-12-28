// Ollie in VS Code: the hotkey opens a box and starts Haiku behind it, Enter opens the first choice, and the panel holds
// the rest and takes follow-ups.
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { claude, Search, type Answer, type Choice, type Entry } from '../../engine/src/index';
import { MapView } from './map';
import { Panel, type Shown } from './panel';
import { Repos } from './repos';

const said = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  if (/not logged in|\/login/i.test(m)) return 'Claude Code is signed out. Run claude in a terminal and sign in.';
  if (/not found/i.test(m)) return 'Claude Code was not found. Install it, or set ollie.claudePath.';
  return m;
};

class Finder {
  readonly panel: Panel;
  // The search the panel shows, and one whose box is still open
  private search?: Search;
  private turns: Answer[] = [];
  private current: [number, number] | null = null;
  private busy = '';
  private problem = '';
  private asking?: AbortController;
  private opening = false;
  private lit = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground') });
  private box?: { hide(): void };

  constructor(private repos: Repos, files: vscode.Uri) {
    this.panel = new Panel(files, {
      open: ([t, i]) => void this.open([t, i], true),
      ask: (phrase) => void this.followUp(phrase),
      stop: () => this.asking?.abort(),
      hidden: () => this.hidden(),
    });
  }

  // The hotkey: always a new search. The one in the panel stays until the new one has an answer.
  async start(root?: string, typed = '') {
    this.box?.hide();
    root ??= await this.repos.scope();
    if (!root) { vscode.window.showInformationMessage('Ollie: open a repo, or list the folder that holds yours in ollie.roots.'); return; }
    const { repo, ready } = this.repos.open(root);
    const open = this.openFile(root);
    const box = vscode.window.createInputBox();
    const cancel = new AbortController();
    let search: Search | undefined; let kept = false;
    this.box = box;
    box.title = `Ollie · ${repo.name}`;
    box.placeholder = 'A phrase or a question';
    box.value = typed;
    box.buttons = [{ iconPath: new vscode.ThemeIcon('repo'), tooltip: 'Search another repo' }];
    // Haiku starts now, behind the typing
    const begun = ready.then(() => {
      if (cancel.signal.aborted) throw new Error('closed');
      search = new Search(repo, claude({ bin: vscode.workspace.getConfiguration('ollie').get<string>('claudePath') || undefined }));
      search.ready.catch((e) => { if (!cancel.signal.aborted) box.validationMessage = said(e); });
      return search;
    });
    begun.catch(() => {});
    box.onDidChangeValue(() => { box.validationMessage = undefined; });
    box.onDidHide(() => { cancel.abort(); if (!kept) search?.close(); if (this.box === box) this.box = undefined; box.dispose(); });
    box.onDidTriggerButton(async () => { const to = await this.pickRepo(); if (to) void this.start(to, box.value); });
    box.onDidAccept(async () => {
      const phrase = box.value.trim();
      if (!phrase || !box.enabled) return;
      box.enabled = false; box.busy = true; box.title = `Ollie · ${repo.name} · finding it…`; box.validationMessage = undefined;
      try {
        const answer = await (await begun).ask(phrase, { open, signal: cancel.signal });
        if (cancel.signal.aborted) return;
        if (!answer.choices.length) { box.validationMessage = 'Haiku found nothing that fits. Try other words.'; return; }
        kept = true;
        this.asking?.abort(); this.search?.close();
        this.search = search; this.turns = [answer]; this.busy = ''; this.problem = '';
        box.hide();
        await this.open([0, 0], false);
      } catch (e) {
        if (!cancel.signal.aborted) box.validationMessage = said(e);
      } finally {
        if (!cancel.signal.aborted) { box.enabled = true; box.busy = false; box.title = `Ollie · ${repo.name}`; }
      }
    });
    box.show();
  }

  private async pickRepo(): Promise<string | undefined> {
    const all = await this.repos.list();
    const to = await vscode.window.showQuickPick(all.map((r) => ({ label: path.basename(r), description: r.replace(os.homedir(), '~'), root: r })), { title: 'Ollie · search which repo?' });
    if (to) this.repos.choose(to.root);
    return to?.root;
  }

  private async followUp(phrase: string) {
    const { search } = this;
    if (!search || this.busy) return;
    const asking = this.asking = new AbortController();
    this.busy = 'Finding it…'; this.problem = ''; this.draw();
    try {
      const answer = await search.ask(phrase, { open: this.openFile(search.repo.root), signal: asking.signal });
      if (this.search !== search) return;
      this.turns.push(answer); this.busy = '';
      if (answer.choices.length) await this.open([this.turns.length - 1, 0], true); else this.draw();
    } catch (e) {
      if (this.search !== search) return;
      this.busy = ''; this.problem = asking.signal.aborted ? '' : said(e); this.draw();
    }
  }

  // Opens a choice at its line. stay keeps the keyboard where it is, for browsing in the panel.
  private async open([t, i]: [number, number], stay: boolean) {
    const { search } = this; const choice = this.turns[t]?.choices[i];
    if (!search || !choice) return;
    this.current = [t, i]; this.draw();
    if (!stay) { this.opening = true; try { await this.panel.reveal(); } finally { this.opening = false; } }
    try {
      const doc = await vscode.workspace.openTextDocument(path.join(search.repo.root, choice.entry.file));
      const at = new vscode.Position(lineNow(doc, choice.entry), 0);
      const editor = await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at), preserveFocus: stay, preview: true });
      editor.revealRange(new vscode.Range(at, at), at.line ? vscode.TextEditorRevealType.InCenter : vscode.TextEditorRevealType.AtTop);
      for (const e of vscode.window.visibleTextEditors) if (e !== editor) e.setDecorations(this.lit, []);
      editor.setDecorations(this.lit, at.line ? [new vscode.Range(at, at)] : []);
    } catch (e) { this.problem = said(e); this.draw(); }
  }

  private draw() {
    const row = ({ entry: e, why, confidence }: Choice) => ({ name: e.name, why, confidence, at: `${e.file}:${e.line + 1}` });
    const shown: Shown = { repo: this.search?.repo.name ?? '', turns: this.turns.map((a) => ({ phrase: a.phrase, rows: a.choices.map(row) })), current: this.current, busy: this.busy, problem: this.problem };
    this.panel.show(shown);
  }

  // Closing the panel ends the session. Its choices stay, and a follow-up on them starts a new one that is told the search so far.
  private hidden() {
    if (this.opening) return;
    this.asking?.abort(); this.search?.close();
    for (const e of vscode.window.visibleTextEditors) e.setDecorations(this.lit, []);
  }

  private openFile(root: string): string | undefined {
    const file = vscode.window.activeTextEditor?.document.uri.fsPath;
    return file?.startsWith(root + path.sep) ? path.relative(root, file) : undefined;
  }
  dispose() { this.box?.hide(); this.search?.close(); this.lit.dispose(); }
}

// The symbol's line in the document as it stands, which may have edits the index hasn't read
function lineNow(doc: vscode.TextDocument, e: Entry): number {
  if (e.kind === 'file') return 0;
  const is = (n: number) => n >= 0 && n < doc.lineCount && doc.lineAt(n).text.trim().slice(0, 160) === e.sig;
  for (let d = 0; d < 400; d++) { if (is(e.line + d)) return e.line + d; if (is(e.line - d)) return e.line - d; }
  return Math.min(e.line, doc.lineCount - 1);
}

export function activate(ctx: vscode.ExtensionContext) {
  const repos = new Repos();
  const finder = new Finder(repos, vscode.Uri.joinPath(ctx.extensionUri, 'media'));
  const map = new MapView(repos);
  map.view = vscode.window.createTreeView('ollie.map', { treeDataProvider: map, showCollapseAll: true });
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const touched = (u: vscode.Uri) => repos.touched(u.fsPath);
  ctx.subscriptions.push(finder, map.view, watcher, watcher.onDidChange(touched), watcher.onDidCreate(touched), watcher.onDidDelete(touched),
    vscode.window.registerWebviewViewProvider('ollie.choices', finder.panel),
    vscode.commands.registerCommand('ollie.search', () => finder.start()),
    vscode.commands.registerCommand('ollie.reindex', () => repos.rebuild()));
  // Indexed ahead of the first search
  void repos.scope().then((root) => root && repos.open(root));
}
