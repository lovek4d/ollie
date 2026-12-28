// The map's tree: folders, and inside a folder too big to read, groups of files that belong together, by what they
// import from each other and the words their names share.
import type { FileRec, Repo } from './repo';
import { queryWords, stem } from './text';

export interface Module { name: string; blurb: string; files: FileRec[]; modules: Module[]; group?: boolean }
const BIG = 24;

export function tree(repo: Repo): Module {
  const root: Module = { name: repo.name, blurb: '', files: [], modules: [] };
  for (const f of repo.source()) {
    let at = root;
    for (const part of f.file.split('/').slice(0, -1)) {
      let next = at.modules.find((m) => m.name === part);
      if (!next) at.modules.push(next = { name: part, blurb: '', files: [], modules: [] });
      at = next;
    }
    at.files.push(f);
  }
  const tidy = (m: Module) => {
    m.modules.forEach(tidy);
    if (m.files.length > BIG) { const { groups, rest } = grouped(m.files); m.modules.push(...groups); m.files = rest; }
  };
  tidy(root);
  return root;
}

const base = (f: string) => f.slice(f.lastIndexOf('/') + 1).replace(/\.\w+$/, '');

function grouped(files: FileRec[]): { groups: Module[]; rest: FileRec[] } {
  const n = files.length;
  const at = new Map(files.map((f, i) => [f.file, i]));
  const names = files.map((f) => [...new Set(queryWords(base(f.file)))]);
  const seen = new Map<string, number[]>();
  names.forEach((ws, i) => ws.forEach((w) => seen.set(w, [...(seen.get(w) ?? []), i])));
  const importers = new Array<number>(n).fill(0);
  for (const f of files) for (const i of f.imports) { const j = at.get(i) ?? at.get(`${i}.ts`) ?? at.get(`${i}.js`); if (j !== undefined) importers[j]++; }
  const edges: Map<number, number>[] = files.map(() => new Map());
  const link = (a: number, b: number, w: number) => { if (a !== b) { edges[a].set(b, (edges[a].get(b) ?? 0) + w); edges[b].set(a, (edges[b].get(a) ?? 0) + w); } };
  // A file everything imports says little about where it belongs
  files.forEach((f, i) => { for (const p of f.imports) { const j = at.get(p) ?? at.get(`${p}.ts`) ?? at.get(`${p}.js`); if (j !== undefined) link(i, j, 1 / Math.sqrt(importers[j])); } });
  for (const [, is] of seen) if (is.length > 1 && is.length <= n / 4) for (const a of is) for (const b of is) if (a < b) link(a, b, 3 / Math.sqrt(is.length));

  const group = louvain(edges);
  const by = new Map<number, number[]>();
  group.forEach((g, i) => by.set(g, [...(by.get(g) ?? []), i]));
  const groups: Module[] = []; const rest: FileRec[] = [];
  for (const is of by.values()) {
    if (is.length < 3) { rest.push(...is.map((i) => files[i])); continue; }
    // Named by the words its files' names share and others' don't
    const score = new Map<string, number>();
    for (const i of is) for (const w of names[i]) score.set(w, (score.get(w) ?? 0) + 1);
    const top = [...score].filter(([, c]) => c > 1).map(([w, c]) => [w, c * c / seen.get(w)!.length] as const).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => whole(w, is.map((i) => base(files[i].file))));
    const lead = is.reduce((a, b) => (importers[b] > importers[a] ? b : a));
    groups.push({ name: [...new Set(top)].join(', ') || base(files[lead].file), blurb: files[lead].blurb, files: is.map((i) => files[i]), modules: [], group: true });
  }
  return { groups: groups.sort((a, b) => b.files.length - a.files.length), rest };
}
// A stem back as a word one of the names has
const whole = (w: string, names: string[]) => names.flatMap((x) => x.toLowerCase().split(/[^a-z0-9]+/)).filter((x) => stem(x) === w).sort((a, b) => a.length - b.length)[0] ?? w;

function louvain(edges: Map<number, number>[]): number[] {
  let graph = edges; let member = edges.map((_, i) => i);
  for (let round = 0; round < 6; round++) {
    const n = graph.length;
    const degree = graph.map((e) => [...e.values()].reduce((a, b) => a + b, 0));
    const total = degree.reduce((a, b) => a + b, 0) || 1;
    const g = graph.map((_, i) => i); const sum = [...degree];
    let moved = false;
    for (let pass = 0, again = true; again && pass < 20; pass++) {
      again = false;
      for (let i = 0; i < n; i++) {
        const to = new Map<number, number>();
        for (const [j, w] of graph[i]) if (j !== i) to.set(g[j], (to.get(g[j]) ?? 0) + w);
        sum[g[i]] -= degree[i];
        let best = g[i]; let gain = (to.get(g[i]) ?? 0) - (1.6 * sum[g[i]] * degree[i]) / total;
        for (const [c, w] of to) { const x = w - (1.6 * sum[c] * degree[i]) / total; if (x > gain + 1e-9) { gain = x; best = c; } }
        sum[best] += degree[i];
        if (best !== g[i]) { g[i] = best; again = true; moved = true; }
      }
    }
    if (!moved) break;
    const ids = new Map([...new Set(g)].map((c, i) => [c, i]));
    member = member.map((m) => ids.get(g[m])!);
    const next: Map<number, number>[] = [...ids].map(() => new Map());
    graph.forEach((e, i) => { for (const [j, w] of e) { const a = ids.get(g[i])!; const b = ids.get(g[j])!; next[a].set(b, (next[a].get(b) ?? 0) + w); } });
    graph = next;
  }
  return member;
}
