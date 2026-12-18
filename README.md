# Editor

[![CI](https://github.com/lacikaaa/mirador-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/lacikaaa/mirador-editor/actions/workflows/ci.yml)

A Mirador app plugin for quick edits to any text file of the workspace. It sits beside the agent conversation: you edit the file in place, and the agent's changes merge into the same view as they happen. Heavy work goes to your IDE, through Mirador's "Open in editor".

![The editor in light mode: file tree, a TypeScript file, status bar](docs/screenshots/editor-light.png)

![The editor in dark mode, with the agent's edit flashing where it landed](docs/screenshots/editor-dark.png)

## Features

- CodeMirror 6 with the bundled languages: JavaScript, TypeScript, JSX and TSX, Python, JSON, Markdown, HTML, CSS, YAML, Rust, Go, Java, SQL, XML, C and C++, plus shell, TOML, Dockerfile, properties and nginx
- A file tree of the workspace, and a strip of recently opened files (yours and the agent's), each with its cursor and scroll position
- A change gutter that marks lines changed against `HEAD`, or against a tag you pick
- The agent sees what you have selected. "Ask agent" (Ctrl/⌘+Shift+A) sends it a question about the selection, or about the cursor's line
- A small toolbar appears next to a selection: **Ask agent** (the question box opens right there), **Copy reference** (`path#L12` or `path#L12-20`) and **Copy text**
- A guide for the agent (`GUIDE.md`) on how its edits meet your typing
- Optional vim mode
- Saving after 1.5 s of idle, on blur, and on Ctrl/⌘+S
- A problem banner when the file stops parsing after an outside edit; the editor is read-only until the problem clears

## Opening a file

- In the chat, type `/editor:open @path/to/file`.
- Ask the agent to open it. It calls `app_open { app: "editor", file }`.
- Click the file in the editor's file tree.

## Requirements

- Mirador 0.19.0 or newer (plugin API 33). Earlier releases can lose a file's permissions, write back a deleted file or overwrite another program's save; 0.18.x refuses to install the plugin.
- To install: *Plugins…* in the sidebar, then *Add from git…* with this repository's URL. Mirador installs the newest release tag that its plugin API supports, and builds it with bun.

## Limits

- Text files only, in UTF-8, up to 1 MB. Binary, non-UTF-8 and lone-CR files are refused with a message.
- A file with mixed line endings is written with the ending most of its lines use, so the other lines change on the first save.
- Alt+↑/↓ are left to Mirador, which uses them to switch conversations.
- One tab per file: switching files drops the editor's own undo history (Ctrl/⌘+Z). The undo and redo in Mirador's app tab keep working.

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
