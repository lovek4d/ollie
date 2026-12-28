// The choices panel: every phrase of the search with its ranked choices, the open one marked, and a box for follow-ups.
// It draws what it is given; vscode/media/panel.js is the page's side.
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { Confidence } from '../../engine/src/index';

export interface Row { name: string; why: string; at: string; confidence: Confidence }
export interface Shown { repo: string; turns: { phrase: string; rows: Row[] }[]; current: [number, number] | null; busy: string; problem: string }
type FromPage = { type: 'ready' } | { type: 'open'; at: [number, number] } | { type: 'ask'; phrase: string } | { type: 'stop' };

export class Panel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private shown: Shown | null = null;
  constructor(private files: vscode.Uri, private on: { open(at: [number, number]): void; ask(phrase: string): void; stop(): void; hidden(): void }) {}

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    const { webview } = view;
    webview.options = { enableScripts: true, localResourceRoots: [this.files] };
    webview.onDidReceiveMessage((m: FromPage) => {
      if (m.type === 'ready') this.post();
      else if (m.type === 'open') this.on.open(m.at);
      else if (m.type === 'ask') this.on.ask(m.phrase);
      else this.on.stop();
    });
    view.onDidChangeVisibility(() => { if (!view.visible) this.on.hidden(); });
    view.onDidDispose(() => { this.view = undefined; this.on.hidden(); });
    const nonce = randomBytes(16).toString('base64');
    const at = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.files, f));
    webview.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${at('panel.css')}"></head><body>
<main id="turns"></main>
<form id="follow" hidden><input id="phrase" aria-label="Follow up" placeholder="Follow up" autocomplete="off" spellcheck="false"></form>
<p id="say" role="status"></p>
<script nonce="${nonce}" src="${at('panel.js')}"></script></body></html>`;
  }

  // Shown in the place the person last left it: on the right at first, and it can be dragged to the bottom
  async reveal() { if (this.view?.visible) return; await vscode.commands.executeCommand('ollie.choices.focus'); }
  show(shown: Shown) { this.shown = shown; this.post(); }
  private post() { void this.view?.webview.postMessage(this.shown); }
}
