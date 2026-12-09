# Editor

[![CI](https://github.com/lacikaaa/mirador-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/lacikaaa/mirador-editor/actions/workflows/ci.yml)

A Mirador app plugin for quick edits to any text file of the workspace. It sits beside the agent conversation: you edit the file in place, and the agent's changes merge into the same view as they happen. Heavy work goes to your IDE, through Mirador's "Open in editor".

![The editor in light mode: file tree, a TypeScript file, status bar](docs/screenshots/editor-light.png)

![The editor in dark mode, with the agent's edit flashing where it landed](docs/screenshots/editor-dark.png)

## Features

- CodeMirror 6 with the bundled languages: JavaScript, TypeScript, JSX and TSX, Python, JSON, Markdown, HTML, CSS, YAML, Rust, Go, Java, SQL, XML, C and C++, plus shell, TOML, Dockerfile, properties and nginx
- A file tree of the workspace, and a strip of recently opened files, each with its cursor and scroll position
- A change gutter that marks lines changed against `HEAD`, or against a tag you pick
- "Ask agent" (Ctrl/⌘+Shift+A) sends the agent a question about the current file and lines
- Optional vim mode
- Saving after 1.5 s of idle, on blur, and on Ctrl/⌘+S
- A problem banner when the file stops parsing after an outside edit; the editor is read-only until the problem clears

## Opening a file

- In the chat, type `/editor:open @path/to/file`.
- Ask the agent to open it. It calls `app_open { app: "editor", file }`.
- Click the file in the editor's file tree.

## Requirements

- Mirador with plugin API 28 or newer (0.18.x and later).
- To install: *Plugins…* in the sidebar, then *Add from git…* with this repository's URL. Mirador installs the newest release tag that its plugin API supports, and builds it with bun.

## Limits

- Text files only, in UTF-8, up to 1 MB. Binary, non-UTF-8 and lone-CR files are refused with a message.
- A file with mixed line endings is written with the ending most of its lines use, so the other lines change on the first save.
- Mirador 0.18.0 and earlier have three file-write bugs, fixed on `release/0.18.x` after 0.18.0 (sodre90/mirador PRs #138, #140, #144):
  - files are saved with mode 0600, so a script loses its exec bit, and a file loses read access for its group and others;
  - a file deleted or moved outside Mirador is written back on the next edit;
  - a save from another program that lands while an edit is being written can be lost.
- Alt+↑/↓ are left to Mirador, which uses them to switch conversations.
- One tab per file: switching files drops the undo history.

## Development

```sh
bun install
bun run typecheck   # TypeScript check
bun test            # unit tests
bun run e2e         # view tests in Chromium through playwright-core; WebKit too, when it can launch
bun run build       # writes dist/view.js
bun scripts/screenshots.ts   # after a build: retakes docs/screenshots/*.png
```

WebKit needs playwright's build for this playwright-core: `bun node_modules/playwright-core/cli.js install webkit`.

## Licence

MIT. Third-party notices, including the code copied from neo-manuscript, are in [THIRD_PARTY.md](THIRD_PARTY.md).
