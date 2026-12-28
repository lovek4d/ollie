// The map: the repo's modules, files and symbols as a tree, the same ones Haiku reads.
import path from 'node:path';
import * as vscode from 'vscode';
import { tree, type Entry, type FileRec, type Module } from '../../engine/src/index';
import type { Repos } from './repos';

const ICON: Record<Entry['kind'], string> = { function: 'symbol-function', method: 'symbol-method', class: 'symbol-class', constant: 'symbol-constant', type: 'symbol-interface', file: 'file', heading: 'markdown' };

type Node = { module: Module } | { file: FileRec } | { entry: Entry };
export class MapView implements vscode.TreeDataProvider<Node> {
  private event = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.event.event;
  private root = '';
  view?: vscode.TreeView<Node>;
  constructor(private repos: Repos) { repos.onChange(() => this.event.fire()); }

  // Draws again when the active file is in another open folder
  follow() { if (this.root && this.repos.scope() !== this.root) this.event.fire(); }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!node) {
      const root = this.repos.scope();
      if (!root) return [];
      this.root = root;
      const { repo, ready } = this.repos.open(root);
      await ready;
      if (this.view) this.view.description = repo.name;
      return this.inside(tree(repo));
    }
    if ('module' in node) return this.inside(node.module);
    if ('file' in node) return node.file.entries.filter((e) => e.kind !== 'file' && e.kind !== 'constant' || /^export\b/.test(e.sig)).filter((e) => e.kind !== 'file').map((entry) => ({ entry }));
    return [];
  }
  private inside(m: Module): Node[] { return [...m.modules.map((module) => ({ module })), ...m.files.map((file) => ({ file }))]; }

  getTreeItem(node: Node): vscode.TreeItem {
    const { Collapsed, None } = vscode.TreeItemCollapsibleState;
    if ('module' in node) {
      const t = new vscode.TreeItem(node.module.name, Collapsed);
      t.description = node.module.blurb; t.tooltip = node.module.blurb;
      t.iconPath = new vscode.ThemeIcon(node.module.group ? 'symbol-module' : 'folder');
      return t;
    }
    const e = 'file' in node ? node.file.entries[0] : node.entry;
    const t = new vscode.TreeItem(e.name, 'file' in node && node.file.entries.length > 1 ? Collapsed : None);
    const about = 'file' in node ? node.file.blurb : e.doc;
    t.description = about; t.tooltip = 'file' in node ? node.file.doc || about : e.sig;
    t.iconPath = new vscode.ThemeIcon(ICON[e.kind]);
    t.command = { command: 'vscode.open', title: 'Open', arguments: [vscode.Uri.file(path.join(this.root, e.file)), { selection: new vscode.Range(e.line, 0, e.line, 0), preview: true }] };
    return t;
  }
}
