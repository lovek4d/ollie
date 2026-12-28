// Words, as both the question and the code are cut into them.
const STOP = new Set(('a an and any are as at be been but by can could did do does each for from get go has have how i if in into is it its ' +
  'me my of on or our out so than that the their them then there these they this to too up us was we were what when where which who whose why will with would you your ' +
  'find show open code file function thing stuff defined define definition implemented implementation located live lives happen happens handled handle logic').split(' '));

export function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) w = undouble(w.slice(0, -3));
  else if (w.length > 4 && w.endsWith('ied')) return w.slice(0, -3) + 'y';
  else if (w.length > 4 && w.endsWith('ed')) w = undouble(w.slice(0, -2));
  else if (w.length > 4 && /(ch|sh|ss|x|z)es$/.test(w)) return w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w;
}
const undouble = (w: string) => (/([bdgklmnprt])\1$/.test(w) && !/(ll|ss)$/.test(w) ? w.slice(0, -1) : w);

// camelCase, snake_case and kebab-case all split; the whole identifier is not kept.
export function words(text: string): string[] {
  const out: string[] = [];
  for (const run of text.match(/[A-Za-z][A-Za-z0-9]*|\d+/g) ?? []) {
    for (const w of run.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ')) {
      if (w.length > 1 && w.length < 40) out.push(stem(w.toLowerCase()));
    }
  }
  return out;
}

export function queryWords(q: string): string[] {
  const raw = q.split(/[^A-Za-z0-9]+/).filter((w) => w && !STOP.has(w.toLowerCase()));
  const kept = [...new Set(words(raw.join(' ')))];
  return kept.length ? kept : [...new Set(words(q))];
}
