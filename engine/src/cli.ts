// Ollie without an editor: ollie ask|map|bench <repo> …
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claude } from './claude';
import { tree, type Module } from './modules';
import { brief, type Choice } from './prompt';
import { Repo, type Entry } from './repo';
import { Search, type Answer } from './search';

const USAGE = `usage: ollie ask <repo> "<phrase>" ["<follow-up>" …]
       ollie map <repo> [--prompt]
       ollie bench <repo> <questions.json> [--typing <ms>] [--words]

--fresh    read every file again, not the saved index
--typing   how long a person types after the hotkey, 1500 by default
--words    score the local word search alone, with no Claude`;

interface Question { q: string; any: string[]; symbol?: string }
const at = (e: Entry) => `${e.file}:${e.line + 1}${e.kind === 'file' ? '' : `  ${e.name}`}`;
const quantile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const times = (xs: number[]) => (xs.length ? `median ${quantile(xs, 0.5)} ms, slowest tenth ${quantile(xs, 0.9)} ms` : 'none');
async function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0; };
  const words = flag('--words'); const prompt = flag('--prompt'); const fresh = flag('--fresh');
  const typing = args.includes('--typing') ? Number(args.splice(args.indexOf('--typing'), 2)[1]) : 1500;
  const [command, dir, ...rest] = args;
  if (!dir || !['ask', 'map', 'bench'].includes(command) || (command !== 'map' && !rest.length)) { console.log(USAGE); process.exitCode = 1; return; }
  const repo = new Repo(path.resolve(dir.replace(/^~/, os.homedir())));
  const t = performance.now();
  const { read } = await repo.build({ fresh });
  const symbols = [...repo.files.values()].reduce((n, f) => n + f.entries.length - 1, 0);
  console.log(`${repo.name}: ${repo.files.size} files, ${symbols} symbols, ${read} files read in ${Math.round(performance.now() - t)} ms\nsaved in ${repo.savedAt}`);
  for (const [language, why] of repo.parsers.missing) console.log(`${language}: no parser, so it was read more roughly (${why})`);

  if (command === 'map') {
    if (prompt) { console.log(brief(repo).text); return; }
    const draw = (m: Module, pad: string) => {
      for (const s of m.modules) { console.log(`${pad}${s.name}/  (${count(s)})  ${s.blurb}`); draw(s, `${pad}  `); }
      for (const f of m.files) console.log(`${pad}${path.basename(f.file)}  ${f.blurb}`);
    };
    draw(tree(repo), '');
  } else if (command === 'ask') {
    const search = new Search(repo, claude());
    try {
      console.log(`Haiku ready in ${await search.ready} ms`);
      for (const phrase of rest) {
        const { choices, reply } = await search.ask(phrase);
        console.log(`\n${phrase}\n  ${reply.ms} ms, ${reply.usage.input} tokens in (${reply.usage.cached} cached), ${reply.usage.output} out`);
        for (const c of choices) console.log(`  ${c.confidence.padEnd(6)}  ${at(c.entry)}\n          ${c.why}`);
      }
    } finally { search.close(); }
  } else await bench(repo, rest[0], words, typing);
}

async function bench(repo: Repo, file: string, words: boolean, typing: number) {
  const { questions } = JSON.parse(fs.readFileSync(file, 'utf8')) as { questions: Question[] };
  const pct = (x: number) => `${Math.round((100 * x) / questions.length)}%`;
  const score = { word1: 0, word5: 0, word30: 0, first: 0, any: 0, strongWrong: 0, failed: 0, lines: 0, line: 0 };
  const start: number[] = []; const answer: number[] = []; const wait: number[] = [];
  for (const x of questions) {
    const right = (c?: Choice) => Boolean(c && x.any.includes(c.entry.file));
    const files = [...new Set(repo.search(x.q).map((h) => h.entry.file))];
    const rank = files.findIndex((f) => x.any.includes(f)) + 1;
    if (rank === 1) score.word1++; if (rank && rank <= 5) score.word5++; if (rank) score.word30++;
    if (words) { console.log(`${rank === 1 ? '✓' : '✗'} #${rank || '-'}  ${x.q}`); continue; }
    // As a person does it: the hotkey starts the session, the phrase is typed, Enter asks
    const search = new Search(repo, claude());
    try {
      await new Promise((r) => setTimeout(r, typing));
      const enter = performance.now();
      const { choices, reply } = await search.ask(x.q);
      start.push(await search.ready); answer.push(reply.ms); wait.push(Math.round(performance.now() - enter));
      const [top] = choices;
      if (right(top)) score.first++; else if (top?.confidence === 'strong') score.strongWrong++;
      if (choices.some(right)) score.any++;
      if (x.symbol) { score.lines++; if (top?.entry.name === x.symbol) score.line++; }
      console.log(`${right(top) ? '✓' : '✗'} ${wait.at(-1)} ms  ${x.q}${right(top) ? '' : `\n    ${top ? at(top.entry) : 'nothing'}`}`);
    } catch (e) {
      score.failed++; console.log(`! ${x.q}\n    ${(e as Error).message}`);
      if (score.failed === 3 && !wait.length) throw new Error('Haiku failed three times, so the bench stopped');
    } finally { search.close(); }
  }
  console.log(`\n${questions.length} questions\nword search  right file first ${pct(score.word1)}, in the top 5 ${pct(score.word5)}, in the candidates ${pct(score.word30)}`);
  if (words) return;
  console.log(`Haiku        right file first ${pct(score.first)}, among its choices ${pct(score.any)}, right symbol first ${score.line} of ${score.lines}, strong but wrong ${score.strongWrong}, failed ${score.failed}`);
  console.log(`starting     ${times(start)}  (from the hotkey)\nanswering    ${times(answer)}  (once started)\nfelt wait    ${times(wait)}  (from Enter, ${typing} ms after the hotkey)`);
}
const count = (m: Module): number => m.files.length + m.modules.reduce((a, s) => a + count(s), 0);
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
