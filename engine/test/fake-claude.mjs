#!/usr/bin/env node
// Stands in for Claude Code: speaks its stream-json, and answers from what the test put in the environment.
import fs from 'node:fs';
import readline from 'node:readline';

const { FAKE_LOG, FAKE_ANSWER = 'C1 strong', FAKE_START = '0' } = process.env;
const system = fs.readFileSync(process.argv[process.argv.indexOf('--system-prompt-file') + 1], 'utf8');
const log = (x) => fs.appendFileSync(FAKE_LOG, `${JSON.stringify(x)}\n`);
log({ start: { system, args: process.argv.slice(2), cwd: process.cwd(), key: process.env.ANTHROPIC_API_KEY ?? null } });
const say = (result, is_error = false) => process.stdout.write(`${JSON.stringify({ type: 'result', is_error, result, usage: { input_tokens: 5, cache_read_input_tokens: 95, output_tokens: 4 } })}\n`);
let first = true;
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  if (m.type === 'control_request') { log({ control: m.request.subtype }); say('', true); continue; }
  const text = m.message.content;
  log({ asked: text });
  if (first) { first = false; setTimeout(() => say('ready'), Number(FAKE_START)); continue; }
  if (text.includes('never')) continue;
  if (text.includes('crash')) { process.stderr.write('it broke\n'); process.exit(1); }
  if (text.includes('signed out')) { say('Not logged in · Please run /login', true); continue; }
  say(FAKE_ANSWER);
}
