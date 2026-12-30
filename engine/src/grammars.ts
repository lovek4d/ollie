// Tree-sitter grammars, downloaded from npm the first time a repo needs one and kept on disk. Each is pinned to a version
// and to the checksum of its file, so nothing else ever runs.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';

export interface Grammar { pkg: string; version: string; file: string; sha256: string }
const g = (pkg: string, version: string, sha256: string, file = pkg): Grammar => ({ pkg: `tree-sitter-${pkg}`, version, file: `tree-sitter-${file}.wasm`, sha256 });

export const GRAMMARS = {
  javascript: g('javascript', '0.25.0', '5fb488d0cabb4775a594bab85682de5ad6ce83c0d6ac997a9f82dd084d571240'),
  typescript: g('typescript', '0.23.2', '778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d'),
  tsx: g('typescript', '0.23.2', '79e5da75ea62855a0cd67177685f0164eac87d5f630b3cbe1e0a099751ad30f8', 'tsx'),
  python: g('python', '0.25.0', '16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47'),
  go: g('go', '0.25.0', '9504573f352b20be7f2f1911754d710622aedc15afff16d5ed8fb5645681aee7'),
  rust: g('rust', '0.24.0', 'f65f354215611fd94ad34134b3427eb3d58cbb745df7b6509ba722184db73d57'),
  java: g('java', '0.23.5', '4fdeac4ca6ca089f06c6f7e562abcac1733cd465728cc7031ebb73c2019122c4'),
  c: g('c', '0.24.1', 'c852c2a85ebf2beb636aa3b0ef7f7e70458684d74f6741b20dcb296885bed9f9'),
  cpp: g('cpp', '0.23.4', '174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf'),
  csharp: g('c-sharp', '0.25.1', '79138e4161c1d6dbbb7d386d251b88b4e95ff10e9cc7c2856a0421bed588b5c5', 'c_sharp'),
  ruby: g('ruby', '0.23.1', '09a96427d7c72f0613ed470cd9812223fc4a91d6a9c025c0235cc6bd59ff96f4'),
  php: g('php', '0.24.2', 'd4df6a6ff08c87c3ec4f9cbb785fe09998a0cb570e03f57d7b19b3acfb146aa7'),
  bash: g('bash', '0.25.1', '8292919c88a0f7d3fb31d0cd0253ca5a9531bc1ede82b0537f2c63dd8abe6a7a'),
  swift: g('swift', '0.7.6', '243800671b6ca593d095aac23383b6722dd86081b705335ea40f9447716d0ecc'),
};
export type Language = keyof typeof GRAMMARS;

const BY_EXT: Record<string, Language> = {};
const add = (exts: string, l: Language) => { for (const e of exts.split(' ')) BY_EXT[`.${e}`] = l; };
add('js mjs cjs jsx', 'javascript'); add('ts mts cts', 'typescript'); add('tsx', 'tsx'); add('py', 'python'); add('go', 'go');
add('rs', 'rust'); add('java', 'java'); add('c h', 'c'); add('cc cpp hpp', 'cpp'); add('cs', 'csharp'); add('rb', 'ruby');
add('php', 'php'); add('sh bash', 'bash'); add('swift', 'swift');
export const languageOf = (file: string): Language | undefined => BY_EXT[path.extname(file)];

const HEADERS_MS = 6000; const WHOLE_MS = 60_000; const LARGEST = 64e6;
const right = (bytes: Uint8Array, x: Grammar) => createHash('sha256').update(bytes).digest('hex') === x.sha256;

// The grammar's bytes, from dir or else from npm, or an error that says why there are none.
export async function grammarFile(language: Language, dir: string, get: typeof fetch = fetch): Promise<Uint8Array> {
  const x = GRAMMARS[language];
  const at = path.join(dir, `${x.file.slice(0, -5)}-${x.version}.wasm`);
  const kept = await fs.readFile(at).catch(() => null);
  if (kept && right(kept, x)) return kept;
  const bytes = await download(x, get);
  if (!right(bytes, x)) throw new Error(`${x.pkg}@${x.version} is not the file Ollie expects, so it was not used`);
  // Not being able to keep it only means getting it again next time
  await replaceFile(at, bytes).catch(() => {});
  return bytes;
}

// Reads the package only as far as the one file it needs: some packages are many times its size
async function download(x: Grammar, get: typeof fetch): Promise<Uint8Array> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(new Error('npm did not answer')), HEADERS_MS);
  try {
    const res = await get(`https://registry.npmjs.org/${x.pkg}/-/${x.pkg}-${x.version}.tgz`, { signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`npm answered ${res.status} for ${x.pkg}`);
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(new Error(`${x.pkg} took too long to download`)), WHOLE_MS);
    const packed = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
    const tar = createGunzip();
    packed.on('error', (e) => tar.destroy(e));
    return await fromTar(packed.pipe(tar), `package/${x.file}`);
  } finally { clearTimeout(timer); stop.abort(); }
}

async function fromTar(tar: AsyncIterable<Buffer>, name: string): Promise<Uint8Array> {
  let held: Buffer[] = []; let size = 0; let need = 512; let skip = 0; let found = false;
  for await (let chunk of tar) {
    while (chunk.length) {
      if (skip) { const n = Math.min(skip, chunk.length); skip -= n; chunk = chunk.subarray(n); continue; }
      const part = chunk.subarray(0, need - size);
      held.push(part); size += part.length; chunk = chunk.subarray(part.length);
      if (size < need) continue;
      const block = Buffer.concat(held); held = []; size = 0;
      if (found) return block;
      const text = (from: number, to: number) => block.toString('latin1', from, to).replace(/\0.*$/s, '');
      const bytes = parseInt(text(124, 136).trim() || '0', 8);
      if (!(bytes >= 0 && bytes < LARGEST)) throw new Error('The package could not be read');
      if (text(0, 100) === name && bytes) { found = true; need = bytes; } else skip = Math.ceil(bytes / 512) * 512;
    }
  }
  throw new Error(`The package has no ${name}`);
}

// Written beside it and moved into place, so another window never reads half a file. Only this user can read it.
export async function replaceFile(at: string, data: Uint8Array | string) {
  await fs.mkdir(path.dirname(at), { recursive: true, mode: 0o700 });
  const next = `${at}.${randomUUID()}.tmp`;
  try { await fs.writeFile(next, data, { mode: 0o600 }); await fs.rename(next, at); } catch (e) { await fs.rm(next, { force: true }); throw e; }
}
