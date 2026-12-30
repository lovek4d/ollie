# Ollie

Finds where something is in a codebase. Type a phrase or a question, press Enter, land on the file and line.

This repo holds the search engine and a VS Code extension built on it. [Kickflip](https://github.com/lovek4d/kickflip) can use the same engine later.

## In VS Code

    npm install
    npm run package
    code --install-extension vscode/ollie-0.2.0.vsix

Press **Option+O** (Alt+O on Linux and Windows), type, press Enter. The first choice opens at its line, and the panel on the right lists it with the others, best first. Click through them, or use the arrow keys. The box under them takes follow-ups in the same search. Option+O always starts a new one.

- **Panel somewhere else:** drag its title to the bottom panel or the left side. VS Code remembers.
- **One repo at a time:** Ollie searches the repo that's open. If the window has several, it searches the one that holds the active file.
- **Another shortcut:** search for "ollie" in Keyboard Shortcuts.
- **The map:** the skateboard icon on the left shows the repo's modules, files and symbols as Haiku reads them.

## How it works

1. **Index.** Every file in the repo is parsed with [tree-sitter](https://tree-sitter.github.io) and every symbol in it is kept, nested ones too, with its exact lines, signature, comment, what it sits in and the names it calls. Opening the repo again reads only the files that changed.
2. **Start.** Opening the search box starts one `claude -p` session on Haiku with low thinking, and it reads a map of the repo: each file's opening comment and the names it defines. This is the slow part, and it hides behind your typing.
3. **Ask.** Enter sends the phrase with 30 places a word search found. Haiku answers with the ids of up to six places, best first, each rated strong, likely or maybe. It can only name ids it was given, so it can't invent a file.
4. **Follow up.** Another phrase goes to the same session, which remembers the search so far. Closing the search ends the session, and so do five idle minutes.

## Languages and what is saved

Ollie sees which languages a repo has and downloads their parsers from npm the first time, with nothing to choose: JavaScript, TypeScript, Python, Go, Rust, Java, C, C++, C#, Ruby, PHP, Bash and Swift, from 0.2 to 8 MB each. Each is pinned to a version and a checksum. Kotlin, Objective-C, Vue and Svelte files, and any language whose parser can't be downloaded, are read more roughly, by pattern. A parser that couldn't be downloaded is tried again the next time the repo is opened.

The index and the parsers are saved outside your repos, and deleting the folder is safe:

- **Mac:** `~/Library/Caches/ollie/`
- **Linux:** `~/.cache/ollie/`
- **Windows:** `%LOCALAPPDATA%\ollie\Cache\`

An index holds names, comments, signatures and the words used in your code, and the file stays on your machine (what Claude is sent is below). One not opened for 30 days is deleted. "Ollie: Rebuild the Index" reads every file again.

## What you need

Node 22 or later, and [Claude Code](https://code.claude.com/docs/en/setup) installed and signed in. Ollie runs it on your own sign-in and passes no API key on.

**What leaves your machine:** your phrases, and the repo's file paths, names, signatures and comments, to Claude through Claude Code. Function bodies are not sent.

## Try it without VS Code

    npm install
    npm run build
    node engine/dist/cli.mjs ask ~/dev/kickflip "retry engine" "where is it tested"
    node engine/dist/cli.mjs map ~/dev/kickflip

## Score it

    node engine/dist/cli.mjs bench ~/dev/kickflip engine/bench/kickflip.json

This asks 32 questions about Kickflip as a person would, and reports how often the right file came first. It also times starting, answering and the wait you would feel after Enter. `--words` scores the word search alone, with no Claude.

## Work on it

`npm run check` checks types and `npm test` builds and tests. The tests use a stand-in for Claude Code, so they need no sign-in. They download the parsers from npm once.

The engine is in `engine/` and the extension in `vscode/`. The engine knows nothing of VS Code, and its one dependency, tree-sitter's runtime, is built into it. What counts as a symbol in each language is in `engine/src/queries.ts`. `Search` in `engine/src/search.ts` is the way in, and an app can hand it its own way of reaching a model (`StartSession` in `engine/src/claude.ts`).

## License

MIT
