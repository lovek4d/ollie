// Haiku through the Claude Code installed on this machine, on its own sign-in. No API key is read or passed on.
//
// A session is one `claude -p` held open for one search and its follow-ups. It starts by reading the repo's map, which is
// the slow part, so an app starts it when the search box opens and the wait hides behind the typing.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Reply { text: string; ms: number; usage: { input: number; cached: number; output: number } }
// The model call the engine needs. An app may bring its own.
export interface Session {
  ask(text: string, signal?: AbortSignal): Promise<Reply>;
  close(): void;
  readonly gone: boolean;
  // Settles once the map is read, with how long that took. An ask before then waits for it.
  readonly ready: Promise<number>;
}
export type StartSession = (system: string) => Session;

export interface ClaudeOptions {
  bin?: string;
  model?: string;
  effort?: string;
  timeout?: number;
  // How long an open session may go unused
  idle?: number;
  env?: NodeJS.ProcessEnv;
}

// VS Code opened from the Dock may not have the shell's PATH, so the usual install folders are looked in too.
export function findClaude(env = process.env, home = os.homedir()): string {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const dirs = [...(env.PATH ?? '').split(path.delimiter), path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.filter((d) => path.isAbsolute(d)).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) ?? name;
}

// Claude Code prefers an API key to its own sign-in, and inside another Claude Code session it takes on that session's
// settings, so neither is passed on.
function claudeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([k]) => !/^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDECODE|CLAUDE_CODE_(?!OAUTH_TOKEN$).*)$/.test(k));
  return { ...Object.fromEntries(kept), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
}

interface Result { type: string; is_error?: boolean; result?: string; usage?: Record<string, number> }

export class ClaudeSession implements Session {
  // Its own temp folder is where it runs, so it reads no project's files, hooks or CLAUDE.md
  private dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ollie-'));
  private child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private errors = '';
  private waiting?: { done(r: Result): void; fail(e: Error): void };
  private last: Promise<unknown> = Promise.resolve();
  private idle?: NodeJS.Timeout;
  private ended?: Error;
  readonly ready: Promise<number>;
  private options: Required<Omit<ClaudeOptions, 'bin' | 'env'>>;

  constructor(system: string, { bin, env = process.env, ...options }: ClaudeOptions = {}) {
    this.options = { model: 'haiku', effort: 'low', timeout: 30_000, idle: 5 * 60_000, ...options };
    const file = path.join(this.dir, 'system.txt');
    fs.writeFileSync(file, system, { mode: 0o600 });
    const at = performance.now();
    this.child = spawn(bin || findClaude(env), ['-p', '--model', this.options.model, '--effort', this.options.effort, '--tools', '', '--strict-mcp-config',
      '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt-file', file,
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: this.dir, env: claudeEnv(env) });
    this.child.stdout.setEncoding('utf8').on('data', (d: string) => this.read(d));
    this.child.stderr.setEncoding('utf8').on('data', (d: string) => { this.errors = (this.errors + d).slice(-2000); });
    this.child.stdin.on('error', () => {});
    this.child.on('error', (e: NodeJS.ErrnoException) => this.end(e.code === 'ENOENT' ? 'Claude Code was not found' : e.message));
    this.child.on('close', (code) => this.end(this.errors.trim().split('\n').at(-1) || `Claude Code stopped (${code})`));
    // Claude Code sends nothing until a first message, so this one has the map read, and cached, before it is needed
    this.ready = this.ask('Read the map. A search comes next. Reply with only: ready').then(() => Math.round(performance.now() - at));
    this.ready.catch(() => {});
  }

  get gone() { return Boolean(this.ended); }

  // One at a time, in order: a session holds one conversation. Aborting ends that answer and keeps the session.
  ask(text: string, signal?: AbortSignal): Promise<Reply> {
    const run = this.last.then(() => {}, () => {}).then(() => this.one(text, signal));
    this.last = run;
    return run;
  }

  private async one(text: string, signal?: AbortSignal): Promise<Reply> {
    signal?.throwIfAborted();
    const at = performance.now();
    const interrupt = () => {
      this.write({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
      setTimeout(() => { if (this.waiting === mine) this.stop('Claude Code did not stop'); }, 2000).unref();
    };
    const late = setTimeout(() => this.stop('Haiku took too long'), this.options.timeout);
    let mine: typeof this.waiting;
    clearTimeout(this.idle);
    try {
      const answer = new Promise<Result>((done, fail) => { mine = { done, fail }; });
      if (this.ended) throw this.ended;
      this.waiting = mine;
      this.write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' });
      signal?.addEventListener('abort', interrupt, { once: true });
      const r = await answer;
      signal?.throwIfAborted();
      if (r.is_error) throw new Error(r.result || 'Claude Code reported an error');
      const u = r.usage ?? {}; const cached = u.cache_read_input_tokens ?? 0;
      return { text: r.result ?? '', ms: Math.round(performance.now() - at), usage: { input: (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0), cached, output: u.output_tokens ?? 0 } };
    } finally {
      clearTimeout(late);
      signal?.removeEventListener('abort', interrupt);
      this.rest();
    }
  }

  private write(message: object) { this.child.stdin.write(`${JSON.stringify(message)}\n`); }

  private read(data: string) {
    this.buffer += data;
    for (let at; (at = this.buffer.indexOf('\n')) >= 0;) {
      const line = this.buffer.slice(0, at); this.buffer = this.buffer.slice(at + 1);
      let message: Result;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.type === 'result') { const w = this.waiting; this.waiting = undefined; w?.done(message); }
    }
  }

  private rest() {
    clearTimeout(this.idle);
    if (!this.ended) this.idle = setTimeout(() => this.close(), this.options.idle).unref();
  }
  private end(why: string) {
    if (this.ended) return;
    this.ended = new Error(why);
    clearTimeout(this.idle);
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.waiting?.fail(this.ended); this.waiting = undefined;
  }
  private stop(why: string) { this.end(why); this.child.kill(); }
  close() { this.stop('the search was closed'); }
}

export const claude = (options: ClaudeOptions = {}): StartSession => (system) => new ClaudeSession(system, options);
