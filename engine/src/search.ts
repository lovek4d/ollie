// One search and its follow-ups, in one Claude session.
import type { Reply, Session, StartSession } from './claude';
import { brief, readChoices, searchPrompt, type Brief, type Choice } from './prompt';
import type { Repo } from './repo';

export interface Answer { phrase: string; choices: Choice[]; reply: Reply }

export class Search {
  private brief: Brief;
  private session: Session;
  private asked: string[] = [];
  private heard = 0;

  // Starts the session at once, so make one as the search box opens
  constructor(readonly repo: Repo, private start: StartSession) {
    this.brief = brief(repo);
    this.session = start(this.brief.text);
  }

  get ready() { return this.session.ready; }

  // Ranked choices for a phrase, best first, or none when nothing fits. Each phrase after the first follows up on it.
  // open is the file the person is in.
  async ask(phrase: string, { open, signal }: { open?: string; signal?: AbortSignal } = {}): Promise<Answer> {
    // A session closed for being idle starts again, and is told what it missed
    if (this.session.gone) { this.brief = brief(this.repo); this.session = this.start(this.brief.text); this.heard = 0; }
    const hits = this.repo.search(phrase);
    const text = searchPrompt(phrase, hits, { open, followUp: this.asked.length > 0, earlier: this.asked.slice(this.heard) });
    const reply = await this.session.ask(text, signal);
    this.asked.push(phrase); this.heard = this.asked.length;
    return { phrase, reply, choices: readChoices(reply.text, this.repo, hits.map((h) => h.entry), this.brief.ids) };
  }

  close() { this.session.close(); }
}
