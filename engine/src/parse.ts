// A file's symbols from its syntax tree: every declaration, nested ones too, with its exact lines, what it sits in and
// the names it calls. The queries say what a declaration is, and this says the rest.
import { createHash } from 'node:crypto';
import { Language as Loaded, Parser, Query, type Node } from 'web-tree-sitter';
import runtime from 'web-tree-sitter/web-tree-sitter.wasm';
import { commentAbove, type Found, type Kind, type Sym } from './extract';
import { GRAMMARS, grammarFile, type Language } from './grammars';
import { QUERIES } from './queries';

const SLOW_MS = 3000;
const RANK: Record<string, number> = { function: 5, class: 5, method: 5, type: 5, scope: 5, field: 3, constant: 2, loose: 1 };
let started: Promise<void> | undefined;
const start = () => started ??= Parser.init({ wasmBinary: runtime }).catch((e) => { started = undefined; throw e; });

export class Parsers {
  private ready = new Map<Language, { parser: Parser; query: Query }>();
  // Why a language has no parser, for a caller that wants to say so
  readonly missing = new Map<Language, string>();
  constructor(private dir: string, private get?: typeof fetch) {}

  // Loads the parsers these languages need, downloading what isn't on disk. One that can't be had is left out.
  async prepare(languages: Iterable<Language>) {
    await Promise.all([...new Set(languages)].filter((l) => !this.ready.has(l)).map(async (l) => {
      try {
        const bytes = await grammarFile(l, this.dir, this.get);
        await start();
        const language = await Loaded.load(bytes);
        this.ready.set(l, { parser: new Parser().setLanguage(language), query: new Query(language, QUERIES[l]) });
        this.missing.delete(l);
      } catch (e) { this.missing.set(l, e instanceof Error ? e.message : String(e)); }
    }));
  }

  // What reads this language now. An index made by anything else is out of date.
  by(l: Language | undefined): string { return l && this.ready.has(l) ? KEY[l] : ''; }

  // The file's symbols, or undefined when it has no parser or takes too long.
  symbols(l: Language, text: string, lines: string[]): Found | undefined {
    const { parser, query } = this.ready.get(l) ?? {};
    if (!parser || !query) return undefined;
    const end = performance.now() + SLOW_MS;
    const tree = parser.parse(text, null, { progressCallback: () => performance.now() > end });
    if (!tree) { parser.reset(); return undefined; }
    try { return read(l, tree.rootNode, query, text, lines); } finally { tree.delete(); }
  }
}
const KEY = Object.fromEntries((Object.keys(GRAMMARS) as Language[]).map((l) =>
  [l, `${l}@${GRAMMARS[l].version}#${createHash('sha256').update(QUERIES[l]).digest('hex').slice(0, 8)}`])) as Record<Language, string>;

interface Def { node: Node; name: Node; kind: string; from: number; to: number }

function read(l: Language, root: Node, query: Query, text: string, lines: string[]): Found {
  // One symbol a name: the capture that says most wins
  const defs = new Map<number, Def>(); const calls: { name: string; at: number }[] = []; const exported = new Set<string>();
  for (const { captures } of query.matches(root)) {
    let name: Node | undefined; let node: Node | undefined; let kind = '';
    for (const c of captures) {
      if (c.name === 'call') calls.push({ name: c.node.text, at: c.node.startIndex });
      else if (c.name === 'exported') exported.add(c.node.text);
      else if (c.name === 'name') name = c.node;
      else { node = c.node; kind = c.name; }
    }
    if (!name || !node) continue;
    if ((defs.get(name.startIndex) && RANK[defs.get(name.startIndex)!.kind] >= RANK[kind])) continue;
    defs.set(name.startIndex, { node, name, kind, from: node.startIndex, to: node.endIndex });
  }

  const out: Sym[] = []; const top = new Set<string>();
  // The declarations around where the walk is. index is -1 for one that isn't a symbol itself, such as a Rust impl.
  const open: { to: number; index: number; path: string; kind: string }[] = [];
  const calledAt = calls.sort((a, b) => a.at - b.at); let next = 0;
  const heard = (until: number) => {
    for (; next < calledAt.length && calledAt[next].at < until; next++) {
      const { at, name } = calledAt[next];
      while (open.length && open.at(-1)!.to <= at) open.pop();
      const index = open.findLast((o) => o.index >= 0)?.index;
      if (index === undefined) top.add(name); else if (!out[index].calls.includes(name)) out[index].calls.push(name);
    }
  };
  for (const d of [...defs.values()].sort((a, b) => a.from - b.from || b.to - a.to)) {
    heard(d.from);
    while (open.length && open.at(-1)!.to <= d.from) open.pop();
    const within = open.at(-1);
    const kind = d.kind === 'loose' ? loose(d.node) : d.kind;
    if (!kind) continue;
    let { name, of } = named(d.name);
    if (!name) continue;
    // Go says what a method belongs to in its receiver: (q *Queue)
    of ||= /(\w+)\s*(?:\[[^\]]*\])?\s*\)$/.exec(d.node.childForFieldName('receiver')?.text ?? '')?.[1] ?? '';
    const qualified = Boolean(of);
    if (within) of = of ? `${within.path}.${of}` : within.path;
    const path = of ? `${of}.${name}` : name;
    if (kind === 'scope') { open.push({ to: d.to, index: -1, path, kind }); continue; }
    // typedef struct Point {…} Point, and an overload before the function itself, are one symbol
    if (within?.kind === 'type' && within.path === name && kind === 'type') continue;
    const last = out.at(-1);
    if (last && d.node.type === 'function_signature' && last.name === name && last.parent === of) continue;

    const { row } = d.name.startPosition; const whole = outer(d.node); const first = whole.startPosition.row;
    const alone = !lines[first].slice(0, whole.startPosition.column).trim();
    const until = bodyOf(d.node)?.startIndex ?? 0;
    const lineFrom = d.name.startIndex - d.name.startPosition.column;
    const from = alone ? lineFrom : d.from;
    const sig = squash(text.slice(from, Math.max(from, alone ? lineFrom + lines[row].length : Math.min(d.to, lineFrom + lines[row].length), until)));
    const sym: Sym = {
      name, sig, line: row, start: first, end: Math.max(row, whole.endPosition.column ? whole.endPosition.row : whole.endPosition.row - 1),
      kind: kind === 'function' && (within?.kind === 'class' || within?.kind === 'scope' || qualified) ? 'method' : kind as Kind,
      parent: of, calls: [], exported: false,
      doc: [alone ? commentAbove(lines, first, HASH.has(l)) : '', l === 'python' ? docstring(d.node) : ''].filter(Boolean).join(' '),
    };
    sym.exported = isExported(l, sym, d.node, exported);
    const overloaded = last?.name === name && last.parent === of && last.sig.endsWith(';') && d.node.type === 'function_declaration';
    if (overloaded) { sym.doc ||= last.doc; sym.start = last.start; out.pop(); }
    out.push(sym);
    open.push({ to: d.to, index: out.length - 1, path, kind });
  }
  heard(Infinity);
  return { symbols: out, calls: [...top] };
}

// Where # starts a comment. In JavaScript it starts a private name.
const HASH = new Set<Language>(['python', 'ruby', 'bash', 'php']);
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160);

// A name as a person writes it. C and C++ put it inside its declarator, and may say what it belongs to: Queue::run
function named(n: Node): { name: string; of: string } {
  for (let d = n.childForFieldName('declarator'); d; d = n.childForFieldName('declarator')) n = d;
  if (n.type === 'reference_declarator' || n.type === 'parenthesized_declarator') return n.namedChild(0) ? named(n.namedChild(0)!) : { name: '', of: '' };
  const parts = n.text.split('::');
  const text = parts.pop()!.trim().replace(/^(['"`])(.*)\1$/, '$2');
  return { name: text.length > 80 || /\s/.test(text) && !/^operator/.test(text) ? '' : text, of: parts.join('.') };
}

const ONE_OF = new Set(['lexical_declaration', 'variable_declaration', 'type_declaration', 'const_declaration', 'var_declaration', 'field_declaration']);
const WRAPS = new Set(['export_statement', 'decorated_definition', 'template_declaration', 'expression_statement', 'ambient_declaration', 'declaration_command', ...ONE_OF]);
// The whole statement a declaration is: with its export, decorators and keyword
function outer(n: Node): Node {
  for (let p = n.parent; p && WRAPS.has(p.type) && (!ONE_OF.has(p.type) || p.namedChildCount === 1); p = n.parent) n = p;
  return n;
}

const isFunction = (n: Node | null | undefined) => n?.type === 'arrow_function' || n?.type === 'function_expression' || n?.type === 'generator_function';
// Where the code of a function or class starts, through a value and a call that wraps it
function bodyOf(n: Node): Node | null {
  const body = n.childForFieldName('body');
  if (body) return body;
  const value = n.childForFieldName('value') ?? n.childForFieldName('right');
  if (!value) return null;
  if (value.type === 'call_expression') return value.childForFieldName('arguments')?.namedChildren.find(isFunction)?.childForFieldName('body') ?? null;
  return isFunction(value) || value.type === 'class' ? value.childForFieldName('body') : null;
}

// JavaScript's const, let and var. A function wrapped in a call, wrap(async () => …), is a function. A plain value counts
// at the top of a file only, or it would be every local variable.
const OVER = /^(map|filter|find\w*|some|every|reduce\w*|sort|toSorted|flatMap|forEach|from|then|catch|finally|replace\w*)$/;
const TIMER = /^(setTimeout|setInterval|setImmediate|requestAnimationFrame|queueMicrotask)$/;
function loose(n: Node): Kind | '' {
  const value = n.childForFieldName('value');
  const top = isTop(n);
  if (value?.type === 'call_expression') {
    const callee = value.childForFieldName('function');
    if (callee?.type === 'identifier' && callee.text === 'require') return '';
    const args = value.childForFieldName('arguments')?.namedChildren ?? [];
    if (callee?.type === 'identifier' && isFunction(args[0]) && !TIMER.test(callee.text)) return 'function';
    if (top && callee?.type === 'member_expression' && args.some(isFunction) && !OVER.test(callee.childForFieldName('property')?.text ?? '')) return 'function';
  }
  return top ? 'constant' : '';
}
// At the top of its file, or of a function that is only there to be run at once: (() => { … })()
function isTop(n: Node): boolean {
  let p = n.parent?.parent;
  if (p?.type === 'export_statement') p = p.parent;
  if (p?.type === 'program') return true;
  if (p?.type !== 'statement_block' || !isFunction(p.parent)) return false;
  p = p.parent!.parent;
  let called = false;
  while (p && ['parenthesized_expression', 'call_expression', 'unary_expression', 'await_expression'].includes(p.type)) { called ||= p.type === 'call_expression'; p = p.parent; }
  return called && p?.type === 'expression_statement' && p.parent?.type === 'program';
}

function docstring(n: Node): string {
  const first = n.childForFieldName('body')?.namedChild(0);
  const s = first?.type === 'string' ? first : first?.type === 'expression_statement' ? first.namedChild(0) : null;
  return s?.type === 'string' ? squashDoc(s.text) : '';
}
const squashDoc = (s: string) => s.replace(/^[a-zA-Z]*("""|'''|"|')/, '').replace(/("""|'''|"|')$/, '').replace(/\s+/g, ' ').trim();

function isExported(l: Language, s: Sym, node: Node, names: Set<string>): boolean {
  switch (l) {
    case 'javascript': case 'typescript': case 'tsx': {
      if (s.kind === 'method' || s.kind === 'field') return false;
      for (let n = node.parent; n && WRAPS.has(n.type); n = n.parent) if (n.type === 'export_statement') return true;
      if (node.type === 'assignment_expression') return /^(module\.)?exports$/.test(node.childForFieldName('left')?.childForFieldName('object')?.text ?? '') || s.name === 'exports';
      return !s.parent && names.has(s.name);
    }
    case 'python': return !s.parent && !s.name.startsWith('_');
    case 'go': return /^\p{Lu}/u.test(s.name);
    case 'rust': return /^pub\b/.test(s.sig);
    case 'c': case 'cpp': return !s.parent && !/\bstatic\b/.test(s.sig);
    case 'php': return /\bpublic\b/.test(s.sig) || !s.parent;
    case 'ruby': case 'bash': return !s.parent;
    default: return /\b(public|open)\b/.test(s.sig);
  }
}
