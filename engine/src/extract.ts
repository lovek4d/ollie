// A file's symbols, by one regex a line. No parser: it is fast, works on any language listed here, and misses are cheap
// because the file itself is always indexed too.
import path from 'node:path';

export type Kind = 'function' | 'class' | 'constant' | 'type' | 'method' | 'file' | 'heading';
export interface Sym { name: string; kind: Kind; line: number; sig: string; doc: string; end: number }

type Rule = [RegExp, Kind];
const JS: Rule[] = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/, 'function'],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/, 'class'],
  [/^(?:\s{0,4})(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>|\($|\(\{)/, 'function'],
  [/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=/, 'constant'],
  [/^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum|namespace)\s+([\w$]+)/, 'type'],
  [/^\s{2,8}(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?(?!if\b|for\b|while\b|switch\b|catch\b|return\b|function\b|with\b)([\w$#]+)\s*\([^;]*\)\s*(?::[^{=]+)?\{\s*$/, 'method'],
];
const PY: Rule[] = [[/^\s*(?:async\s+)?def\s+(\w+)/, 'function'], [/^\s*class\s+(\w+)/, 'class'], [/^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/, 'constant']];
const GO: Rule[] = [[/^func\s+(?:\([^)]*\)\s*)?(\w+)/, 'function'], [/^type\s+(\w+)/, 'type'], [/^(?:var|const)\s+(\w+)/, 'constant']];
const RUST: Rule[] = [[/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+|async\s+|unsafe\s+)*fn\s+(\w+)/, 'function'], [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type|mod)\s+(\w+)/, 'type'], [/^\s*(?:pub\s+)?(?:const|static)\s+(\w+)/, 'constant']];
const SWIFT: Rule[] = [[/^\s*(?:@\w+\s+)*(?:(?:public|private|fileprivate|internal|open|static|override|final|class|mutating)\s+)*func\s+(\w+)/, 'function'], [/^\s*(?:(?:public|private|fileprivate|internal|open|final|indirect)\s+)*(?:class|struct|enum|protocol|extension|actor)\s+(\w+)/, 'class']];
const C: Rule[] = [[/^(?:[\w*&:<>,]+\s+)+[*&]*([\w:~]+)\s*\([^;]*$/, 'function'], [/^\s*(?:typedef\s+)?(?:class|struct|enum|union)\s+(\w+)[^;]*$/, 'type'], [/^#define\s+(\w+)/, 'constant']];
const JAVA: Rule[] = [[/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|data|open)\s+)*(?:class|interface|enum|record|object)\s+(\w+)/, 'class'], [/^\s*(?:(?:public|private|protected|internal|static|final|override|suspend|open|async|virtual)\s+)+(?:fun\s+|[\w<>\[\],?]+\s+)(\w+)\s*\(/, 'function'], [/^\s*fun\s+(\w+)/, 'function']];
const RUBY: Rule[] = [[/^\s*def\s+(?:self\.)?([\w?!]+)/, 'function'], [/^\s*(?:class|module)\s+([\w:]+)/, 'class']];
const SH: Rule[] = [[/^\s*(?:function\s+)?([\w-]+)\s*\(\)\s*\{?/, 'function'], [/^\s*alias\s+([\w-]+)=/, 'function']];
const MD: Rule[] = [[/^#{1,4}\s+(.+?)\s*#*$/, 'heading']];

const RULES: Record<string, Rule[]> = {};
const add = (exts: string, rules: Rule[]) => { for (const e of exts.split(' ')) RULES[`.${e}`] = rules; };
add('js mjs cjs jsx ts tsx mts cts vue svelte', JS); add('py', PY); add('go', GO); add('rs', RUST); add('swift', SWIFT);
add('c h cc cpp hpp m mm', C); add('java kt kts cs', JAVA); add('rb', RUBY); add('sh bash zsh', SH); add('md mdx', MD);
add('css scss html yml yaml toml sql', []);

export const readable = (file: string) => path.extname(file) in RULES;

const COMMENT = /^\s*(?:\/\/+|#(?!!|define|include|if|endif|else)|\/\*+|\*+\/?|--|<!--)\s?/;
const isComment = (l: string) => COMMENT.test(l) && l.trim() !== '';
// A comment as prose: its markers, links' targets, doc paths and JSDoc type lines gone.
export const prose = (lines: string[]) => lines.map((l) => l.replace(COMMENT, '').replace(/\*\/\s*$/, '').replace(/-->\s*$/, '').trim())
  .map((l) => l.replace(/^\[([^\]]+)\]\([^)]*\)$/, '$1.'))
  .filter((l) => l && !/^@(?:type|param|typedef|ts-|returns?)\b/.test(l) && !/^[-=*#\s]+$/.test(l)).join(' ')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\(?(?:\.{0,2}\/)*docs\/\S+?\.md\)?[,.:]?/g, ' ').replace(/\s+/g, ' ').trim();

// The comment a file opens with, or a Python docstring, or a Markdown file's first words.
export function header(file: string, lines: string[]): string {
  let i = 0;
  while (i < lines.length && i < 15 && (!lines[i].trim() || lines[i].startsWith('#!') || /^['"]use |^\/\/ swift-tools|^\/\*\s*eslint/.test(lines[i]))) i++;
  if (/\.mdx?$/.test(file)) return lines.slice(i, i + 12).join(' ').replace(/[#*`]|\[([^\]]*)\]\([^)]*\)/g, '$1').slice(0, 600);
  const doc = file.endsWith('.py') && /^\s*("""|''')/.exec(lines[i] ?? '');
  const out: string[] = [];
  if (doc) {
    for (let j = i; j < Math.min(lines.length, i + 25); j++) { out.push(lines[j].replaceAll(doc[1], '')); if (lines[j].includes(doc[1], j === i ? 3 : 0)) break; }
    return out.join(' ').replace(/\s+/g, ' ').trim();
  }
  for (; i < lines.length && out.length < 40 && isComment(lines[i]); i++) out.push(lines[i]);
  return prose(out);
}

export function symbols(file: string, lines: string[]): Sym[] {
  const rules = RULES[path.extname(file)] ?? [];
  const found: Sym[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (rules === MD && /^\s*```/.test(l)) fence = !fence;
    if (fence || !l || l.length > 600) continue;
    for (const [re, kind] of rules) {
      const m = re.exec(l);
      if (!m) continue;
      let from = i;
      while (from > 0 && i - from < 25 && isComment(lines[from - 1])) from--;
      // The file's own header is the file's, unless it sits right on the symbol
      found.push({ name: m[1], kind, line: i, sig: l.trim().slice(0, 160), doc: prose(lines.slice(from, i)), end: lines.length });
      break;
    }
  }
  for (let i = 0; i + 1 < found.length; i++) found[i].end = found[i + 1].line;
  return found;
}
