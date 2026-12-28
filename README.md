# Ollie

Finds where something is in a codebase. Type a phrase or a question, press Enter, land on the file and line.

This repo holds the search engine and a VS Code extension built on it. [Kickflip](https://github.com/lovek4d/kickflip) can use the same engine later.

## In VS Code

    npm install
    npm run package
    code --install-extension vscode/ollie-0.1.1.vsix

Press **Option+O** (Alt+O on Linux and Windows), type, press Enter. The first choice opens at its line, and the panel on the right lists it with the others, best first. Click through them, or use the arrow keys. The box under them takes follow-ups in the same search. Option+O always starts a new one.

- **Panel somewhere else:** drag its title to the bottom panel or the left side. VS Code remembers.
- **One repo at a time:** Ollie searches the repo that's open. If the window has several, it searches the one that holds the active file.
- **Another shortcut:** search for "ollie" in Keyboard Shortcuts.
- **The map:** the skateboard icon on the left shows the repo's modules, files and symbols as Haiku reads them.

## How it works

1. **Index.** Every file and symbol in the repo is read into memory, with the comment above it.
2. **Start.** Opening the search box starts one `claude -p` session on Haiku with low thinking, and it reads a map of the repo: each file's opening comment and the names it defines. This is the slow part, and it hides behind your typing.
3. **Ask.** Enter sends the phrase with 30 places a word search found. Haiku answers with the ids of up to six places, best first, each rated strong, likely or maybe. It can only name ids it was given, so it can't invent a file.
4. **Follow up.** Another phrase goes to the same session, which remembers the search so far. Closing the search ends the session, and so do five idle minutes.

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

`npm run check` checks types and `npm test` builds and tests. The tests use a stand-in for Claude Code, so they need no sign-in.

The engine is in `engine/` and the extension in `vscode/`. The engine has no dependencies and knows nothing of VS Code. `Search` in `engine/src/search.ts` is the way in, and an app can hand it its own way of reaching a model (`StartSession` in `engine/src/claude.ts`).

## License

MIT
