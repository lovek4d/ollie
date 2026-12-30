import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const grammars = path.join(import.meta.dirname, '../../node_modules/.cache/ollie/grammars');
fs.mkdirSync(grammars, { recursive: true });

// A repo of these files and a cache of its own, but with the grammars every test shares, downloaded once.
export function makeRepo(files, { shared = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ollie-test-')); const root = path.join(dir, 'repo'); const cache = path.join(dir, 'cache');
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  fs.mkdirSync(cache, { recursive: true });
  if (shared) fs.symlinkSync(grammars, path.join(cache, 'grammars'));
  for (const [f, text] of Object.entries(files)) put(f, text);
  return { root, cache, put, remove: () => fs.rmSync(dir, { recursive: true }) };
}
export const offline = async () => { throw new Error('offline'); };
