# Mirador Editor: design

Status: implemented as v0.1.0 (2026-12-09). Written 2026-12-08 after a spike in the Mirador repo; checked against `release/0.18.x` the same day, and corrected.

## Goal

Let the user make quick edits to a workspace file right beside the agent conversation in Mirador, and keep the agent aware of those edits. It is the light editor that agent tools such as Warp ("quick, in-flow edits alongside your Agent conversations") and Claude Code desktop (an editable file pane) offer. Heavy work still goes to the real IDE through Mirador's existing "Open in editor".

### Non-goals (v1)

- Not an IDE: no LSP, go-to-definition, extensions, debugger or integrated terminal (Mirador has terminals already).
- No multi-cursor collaboration between people. The agent's changes do merge live, though.
- No embedded VS Code or code-server. The spike showed that needs core Mirador work: a reverse proxy on its own origin, auth, a frame without a sandbox, and remote tunnelling. That is 2–3 weeks of work, and it is out of scope here.

## Target: Mirador 0.19.0, plugin API 33 (was 0.18.x, API 28)

- **Changed 2026-12-10**: `plugin.json` declares `"api": 33`, so Mirador 0.18.x refuses to install it. There is no 0.18.x release with the write fixes (#138, #140, #144); v0.19.0 (2026-12-09) is the first that has them, and it speaks API 33. Mirador loads any plugin whose `api` is at most its own. Between API 28 and 33 nothing the editor uses changed; the additions are listed below. This section was written against 0.18.x; its file references are to `release/0.18.x`.
- API 29-33 add, all in 0.19.0: the app tab's **undo and redo** (the host applies a change's `inverse` as `you`, marks the change `undone`, and the state carries `history`; `lastChange` is the latest change not taken back), the change log kept across host restarts, `recentFiles` (API 30), a `guide` in plugin.json (API 32) and `mirador.select` (API 33). The editor uses the last three since 2026-12-10 (see Decided).
- What 0.18.x has, and what we use (from `release/0.18.x`: `shared/apps.ts`, `shared/canvas-document.ts`, `host/apps/documents.ts`):
  - **AppHost**: `parse`, `serialize`, `apply(document, op, author) → { document, inverse, summary, touched }`, `describe`, `documentFor?`, `create?`, `tasks?`.
  - **`window.mirador`**: `onState`, `onFiles`, `onGitChange`, `apply(op)` (fire and forget; the new state comes back), `prompt(text, { images }?)`, `storage` (1 MB of characters, shared by every document of the app in the workspace, so keys carry the file path), `readFile` (a Blob, relative to the document's folder, capped at 10 MB), `mediaUrl(path)`, `listFiles` (returns `{ files, truncated }`), `open(file)`, `gitRefs`, `readFileAt(ref, path)`, `changedSince(ref)`, `run`, `stopTask`.
  - **State**: `{ documentId, workspaceId, app, file, filesChange, gitChange, document, lastChange, problem, task }`.
    - `lastChange` is `{ seq, author, summary, touched, at }`. `author` is an object: `{ kind: "agent", conversationId, turnSeq }`, `{ kind: "you" }` or `{ kind: "outside" }` (`shared/apps.ts:219-221`), so the view tests `author.kind`.
    - `touched` is a free-form `string[]`. We use neo-manuscript's encoding, `"line:N"` in the new text, capped at 500.
    - The view's own `apply` comes back to it as a new state with `author.kind === "you"`.
    - `apply` gives the view no result. A refused op (an anchor that no longer matches, or `problem` set) only shows as a state that never arrives.
- Optional newer features are found by feature detection, e.g. `if ("select" in mirador)`. They are never required.

### Host behaviour we build on (0.18.x)

- Any file inside the workspace can be opened, apart from `.git/` and held config files. There is **no extension filter, binary check or size check** on the document itself. The plugin's `parse` has to refuse what it can't edit.
- **A `parse` that throws at open refuses the open** (`documents.ts:920`, through `guarded`). There is no tab and no `problem`: `/editor:open` or `app_open` reports parse's message as an error. `problem` is set only when an open file stops parsing after an outside edit. The state then keeps the last good `document`, and `applyTo` refuses ops until a later outside edit parses.
- The host reads the file as UTF-8 and nothing else (`readFileSync(path, "utf8")`). It does not strip a BOM, so `parse` sees U+FEFF. A Latin-1 or UTF-16 file decodes into U+FFFD characters, and the first operation would write that corruption back. So `parse` refuses text that contains U+FFFD.
- Every applied operation rewrites the whole file: a temp file is created with mode `0600` and `O_NOFOLLOW`, then renamed into place (`documents.ts:1280-1301`). There is no debounce on the host side, so the view batches keystrokes, as neo-manuscript's `DocumentSync` already does (about 350 ms).
  - **The file's mode is not kept.** After the first edit the file is `0600`: a script loses its exec bit, and a `0644` file loses group and other read. This needs a core fix (see below).
  - **Symlinks**: a file opened through a link that stays in the workspace is saved to the file the link leads to, and the link stays a link. A link that leads out of the workspace is refused ("… is outside the workspace").
- A file watcher picks up outside edits (agent `Edit` tool, `git checkout`, another editor) after a 150 ms settle. It re-runs `parse` and publishes a new state with `author: outside`. The host does not merge, so the view merges.
  - **Race**: `applyTo` does not compare the disk with `knownHash` before writing. An outside edit that lands inside the 150 ms window, before the watcher has read it, gets overwritten by the next operation, and silently: there is no log entry and the view never sees it. This needs a core fix (see below).
- **A deleted or renamed file** gives no signal. `readOutsideEdit` returns when the file no longer exists (`documents.ts:1344`), so the view keeps the old text and the next op writes the file back. Fixed by PR #140 (branch `fix-app-file-gone`, a follow-up to #138): the document gets a `problem`, ops are refused, and views get `fileProblem: "gone" | "unreadable"`, a new optional state field.
- The host sends the **whole document** to every view on each publish, including each files-change and git-change tick. Nothing on the host limits its size.
- **Frame**: only `view.js` is served, not the plugin folder. The CSP has `connect-src 'none'`, `font-src data:` and `worker-src blob:`, so everything is bundled into that one module. Mirador sets `color-scheme` on `:root` and updates it when the theme changes. App views get no `--mirador-*` palette.
- **Keys**: the frame forwards every keydown with Ctrl, ⌘ or Alt to Mirador, even after `preventDefault` (`canvas-document.ts:1876`), and Mirador runs its own shortcuts (`web/shortcuts.ts`). Ctrl/⌘+K opens the command palette, Ctrl/⌘+F the canvas find, Ctrl/⌘+Shift+F search, Alt+↑/↓ switch conversations, Ctrl/⌘+\ toggles the canvas. Ctrl/⌘+S is not claimed.
- The host keeps the inverse operation but offers **no undo or redo** on 0.18.x. Undo stays local in the view, in CodeMirror's history.
- One open app tab is one document. `mirador.open(file)` repoints the same tab to the new document, with no second tab. The old document closes unless another conversation holds it (`documents.ts:700-712, 986-996, 1181-1188`). `mirador.open` needs the file to exist (`documents.ts:710`). Only `/editor:open` and `app_open` make a new one, through `create`, and the host writes the empty file at once, at open.
- `plugin.json` must give `version` as `x.y.z`, or 0.18.x refuses the plugin (`plugin-needs-version`). Each release is tagged `v<version>`.

### Core fixes needed in Mirador (on `release/0.18.x`, forward-merged to main)

These bugs affect neo-manuscript and media too, but a code editor hits them constantly. The plugin can't work around them, because `serialize` only returns a string.

1. **Keep the file's mode on write.** In `write`, `chmod` the temp file to the existing file's mode before the rename. New files get `0644` (or `0666 & ~umask`), not `0600`.
2. **Check the disk before applying.** In `applyTo`, when the file's hash on disk differs from `knownHash`, run `readOutsideEdit` first, then apply the operation to the fresh document. Its anchors (`expect`, `prefix`, `suffix`) put the edit in the right place, or it fails loudly.
3. **Don't recreate a deleted file.** When the file is gone, `readOutsideEdit` and `takeOutsideEdit` set `problem` ("was deleted or moved outside Mirador") and publish, so ops are refused; the problem clears when the file comes back. Decided 2026-12-08: added to PR #138.

All merged into `release/0.18.x` on sodre90/mirador after v0.18.0: PR #138 (fixes 1 and 2), PR #140 (fix 3, with `fileProblem`) and PR #144 (the write race below). Mirador 0.18.0 and earlier still drop the exec bit, recreate a deleted file and can overwrite a save that lands during a write, so the README says so.

## Entry points

1. **Slash command** (0.18.x): `/editor:open @path/to/file`. Mirador adds this for every app.
2. **Agent**: `app_open { app: "editor", file }`, then `app_state` and `apply`. This lets the user say "open X in the editor" or "fix the line I just changed".
3. **The editor's own file tree**: `listFiles` plus `mirador.open`.
4. **Later, a core change on main, not 0.18.x**: an "Edit" action on Changes rows and file links that opens the app on that file. The plugin works without it.

## Architecture

```
plugin.json            name "editor", title "Editor", version "0.1.0", api 28, icon, description, tagline,
                       app: { host: "host/host.ts", view: "dist/view.js" }, build: "bun install --frozen-lockfile && bun run build"
host/host.ts           AppHost<TextDocument>: runs inside Mirador's Bun process
host/api.ts            AppHost and the window.mirador types for API 28 (written new; neo-manuscript's are API 21)
scripts/build.ts       Bun.build, plus neo-manuscript's loader: view.js holds the bundle as a JSON string and runs it from a blob: URL, so WebKit shows readable errors from the opaque-origin frame
core/                  shared by host and view; plain TS with no DOM
  document.ts          TextDocument { text, eol, bom }; lineAt, lineStarts; parse refuses binary and large files
  ops.ts               operations, apply and inverse  (copied from neo-manuscript)
  diff.ts              hunks, changedRanges            (copied from neo-manuscript)
  languages.ts         extension → language id table
  describe.ts          the document in words for the agent
view/                  bundled into dist/view.js with Bun.build (one ES module, minified)
  main.ts              layout: file tree | tabs bar | editor | status bar
  editor.ts            CodeMirror 6 setup: languages, theme, search, keymaps
  sync.ts              DocumentSync: typing → `edit` ops; merges incoming states (copied)
  changes.ts           gutter marks against HEAD or a tag (copied)
  files.ts             file tree (copied, with LaTeX-specific kinds removed)
```

### Code copied from neo-manuscript

The source is `akanto/neo-manuscript` v0.3.3, MIT licensed, © 2026 Attila Kanto. Keep the copyright notice in `THIRD_PARTY.md`, and record the source commit at the top of each copied file. Source commit `f5a9b3cf0c41a45b7c0a74666628a10eee8837ab` (Release 0.3.3):

| File | Lines | Change needed |
|---|---|---|
| `core/ops.ts` | 271 | Rename `TexDocument` to `TextDocument`; drop LaTeX insert places (`end_of_preamble`, `end_of_body`) |
| `core/diff.ts` | 144 | drop `withChangedWords` unless `changedSince` needs it (depends on `fast-diff`) |
| `view/sync.ts` | 117 | type rename only |
| `view/changes.ts` | 411 | depends on `GitRefs` and `ProjectBridge` from `core/host-api.ts`; otherwise unchanged |
| `view/files.ts` | 316 | depends on `ProjectBridge`/`ProjectState`; replace `kindOf` icons (tex, markdown, pdf) with language icons; drop "set main file"; handle `listFiles`' `truncated`; grey out known binary extensions, so a click doesn't end in a refused open |
| `core/host-api.ts` (part of it) | ~120 | keep `DocumentState`, `Author`, `GitRefs`, `ProjectBridge`; drop build and task types; drop its imports of `assist.ts` and `chat.ts`, and `HostBridge`'s `chat` and `engines` |
| `core/project.ts` (part of it) | ~60 of 167 | keep `ProjectEntry`, `ProjectState` (minus `main`), `entriesOf`, `isTextFile`; drop LaTeX main-file logic; replace the `TEXT_EXTENSIONS` whitelist in `isTextFile` with "anything not known-binary", and drop the hide-all-dotfiles rule in `isHidden` (keep hiding `.git` and `node_modules`), or most code files only get a preview |
| `hosts/mirador/project.ts` | 115 | the adapter that builds a `ProjectBridge` over `window.mirador` (`listFiles`, `open`, `readFile` relative to the document); drop `mainFileFor`; keep the `../` re-basing of `readFile` paths (Mirador's `readFile` is relative to the document's folder); drop the retry of `open` while a task runs |
| `core/document.ts` | 62 | `ops.ts` needs `lineAt` and `lineStarts`; replace `TexDocument` and its parse with the editor's own |
| `hosts/mirador/api.ts` | 56 | don't copy: it types API 21; write `host/api.ts` for API 28 |

That comes to about 1,600 lines copied, most of it unchanged.

If both plugins prove stable, offer akanto to move this layer into a small shared package, so sync bugs get fixed in one place. That is not done in v1.

### Document model

```ts
interface TextDocument { text: string; eol: "\n" | "\r\n"; bom: boolean }
```

- `parse` strips a leading U+FEFF and normalises CRLF to `\n`, then remembers both, so `serialize` writes a valid UTF-8 file back byte for byte.
  - A file with mixed line endings takes the one most of its lines use, and the other lines are written with it on the first save. That keeps every position the same in the host, the view and the ops; the README says so.
  - The size limit is on the UTF-8 bytes: 1,048,576.
- `parse` throws, which refuses the open, with a message that says what would work:
  - when the text has a NUL in its first 8 KB: "binary file";
  - when it contains U+FFFD: "not UTF-8; open it in your IDE". This is what a Latin-1 or UTF-16 file decodes to, and writing it back would corrupt the file;
  - when it is larger than **1 MB**: "too large for the editor; open it in your IDE". The host sends the whole text on every publish and re-reads it on every op, so the limit stays low.
- `create(openedFile)` returns empty text, so `/editor:open new-file.ts` starts a new file.
- No `documentFor`: the document is the file itself.
- Text from the agent's ops (`insert`, `replace`, `replace_lines`, `set_text`) has `\r\n` normalised to `\n` before it is applied; otherwise a CRLF file gets `\r\r\n` on write.

### Operations

These are the same as neo-manuscript's, so the agent's vocabulary matches across both apps:

| op | for | notes |
|---|---|---|
| `edit { changes: TextChange[] }` | the view's typing | anchored with `expect`, `prefix` and `suffix`, so an edit lands in the right place after the agent moved text |
| `replace { find, with, all? }` | the agent | exact text |
| `insert { text, after?, before?, at? }` | the agent | `at`: `start` or `end` |
| `replace_lines { from, to, text }` | the agent | 1-based and inclusive, matching `describe`'s line numbers |
| `set_text { text }` | the agent | whole file |

`apply` returns `summary` ("Edited lines 12–14"), `touched` (`"line:N"` strings in the new text, capped at 500, which the view flashes) and `inverse` (an anchored `edit`, kept by the host for a future undo).

### `describe` (what the agent sees through `app_state`)

- The line count, line ending and whether a BOM is present. Not the path or the language: `describe` gets only the document, and the host's own heading above it already names the file.
- The text with line numbers (`N| `), up to **1,000 lines**, then "… N more lines; read the file for them." `app_run` takes no arguments on 0.18.x or on main, so there is no range task. The agent reads the rest with its own tools and edits with `replace_lines` or `replace`. (neo-manuscript lists 1,500 lines.)
- It ends with the operations the agent can use, as media's `describe` ends with what to run next.
- The host itself appends the last few changes and their authors after `describe`'s text, so `describe` doesn't repeat them.

### View

- **Layout**: a collapsible file tree on the left; a bar with the file name, a dirty or saved mark and the language; then the CodeMirror editor; a status bar with line and column, a "changes vs HEAD/tag" picker and a problem banner.
- **CodeMirror 6 packages**: `@codemirror/{state,view,commands,language,search,autocomplete,lint}`.
- **Languages**, bundled because the frame has `connect-src 'none'` and there is no lazy loading:
  - `lang-javascript` (JS, TS, JSX, TSX), `lang-python`, `lang-json`, `lang-markdown`, `lang-html`, `lang-css`, `lang-yaml`, `lang-rust`, `lang-go`, `lang-java`, `lang-sql`, `lang-xml`, `lang-cpp`;
  - plus `legacy-modes` for shell, toml, dockerfile, properties and nginx.
  - Budget: the minified bundle at most **1.5 MB** (raised from 1 MB on 2026-12-09; 1.17 MB after M3). It is our own guideline, not a Mirador limit: the view loads from the local host, so size mostly costs parse time each time the tab opens.
- **Theme**: follow the `color-scheme` Mirador sets on `:root`, with `light-dark()` CSS variables, as neo-manuscript's `styles.css` does. Don't use `prefers-color-scheme`.
- **Keys**:
  - default keymap, history, search (Ctrl/⌘+F; check on a real host whether Mirador's canvas find opens as well, and move search to another key if it does), indent with Tab and bracket matching;
  - optional vim mode (`@replit/codemirror-vim`), as a toggle stored in `mirador.storage`;
  - Don't bind Alt+↑/↓ (CodeMirror's move line): Mirador uses them to switch conversations. Use another key for move line.
  - Ctrl/⌘+S only flushes the pending batch and flashes "Saved", because saving is automatic. It calls `preventDefault`, so the browser doesn't offer to save the page.
- **Flush points**: the pending batch is sent after 1.5 s idle, and at once on blur, `pagehide`, `visibilitychange`, Ctrl/⌘+S and before every `mirador.open`. 0.18.x has no per-file apply, so a batch still pending when another file opens would land on that file.
- **Not saved**: when a sent batch gets no state back within 4 s (`DocumentSync`'s `ANSWER_WITHIN_MS`), the status bar shows "Not saved" and the view diffs again against the host's text.
- **Incoming changes**: `lastChange.author` of `agent` or `outside` flashes the `touched` ranges, as neo-manuscript does. A change that lands while the user is typing is merged by `DocumentSync`.
- **Ask the agent**: a toolbar button, or a button shown by the selection, plus a key not claimed in Mirador's `web/shortcuts.ts` (Ctrl/⌘+K opens the command palette), chosen at milestone 3, sends `mirador.prompt`. Since 2026-12-10 (API 33): the view reports the selection with `mirador.select`, and Mirador quotes it above the question, so the prompt is the question alone; with a bare cursor it is "On line N: <question>".
- **Problem banner**: when `problem` is set (an open file stopped parsing after an outside edit, or with PR #140 the file is gone or unreadable), keep the last good text, make the editor read-only and send no ops until it clears. Mirador's tab already shows the problem above the view, so the banner only says what it means for editing: "Read-only until the file reads again.", or with `fileProblem: "gone"` "Read-only until the file is back, or opened again." (decided 2026-12-09). A file that fails `parse` at open never reaches the view.
- **Recent files**: a strip of recently opened files, from Mirador's `recentFiles` (API 30; it was `mirador.storage` before 2026-12-10) and switched with `mirador.open`, with neo-manuscript's per-file `places` map (cursor and scroll). Undo history is lost on a switch; accepted for v1.

## Testing

- **Toolchain**: bun ≥ 1.4 on PATH. Mirador bundles one (`<Mirador app>/bin/bun`, 1.4.4) if bun isn't installed.
- **Unit** (`bun test tests`): parse and serialize round trips (CRLF, BOM, no trailing newline), binary and size refusal, each op and its inverse, `describe` truncation, CRLF normalisation of the agent's text, and the language table.
- **View e2e**: copy neo-manuscript's harness approach (`e2e/harness.ts`, which frames the view the way Mirador's canvas does, in Chrome and WebKit):
  - typing becomes `edit` ops;
  - an outside state merges while the user types;
  - the theme follows the color scheme;
  - search works;
  - the file tree opens another file.
  - It needs `playwright-core`, an installed Chrome and WebKit. Set `MIRADOR_CANVAS` to a Mirador checkout's `shared/canvas-document.ts` (its default is a macOS `Mirador.app` path), and make `problem` settable in the harness (neo-manuscript's is fixed at `null`).
- **Against a real Mirador 0.18.x**: a smoke script that installs the plugin from a local path into a test host on `release/0.18.x`, runs `/editor:open`, and has the agent `apply` a `replace`. It stays manual until the harness covers it.

## Milestones

| # | Scope | Estimate |
|---|---|---|
| 1 | Repo skeleton, plugin.json, build, copied core, host module, unit tests | 1 day |
| 2 | View: CodeMirror, languages, theme, sync, problem banner | 1–1.5 days |
| 3 | File tree, change gutter, ask-the-agent, Ctrl/⌘+S, vim toggle | 1 day |
| 4 | View e2e harness, a smoke test on 0.18.x, README with screenshots | 1 day |
| | **Total** | **about 4–5 days** |
| core | The two Mirador fixes above (mode on write, disk check before apply), on `release/0.18.x`, forward-merged | about 1 day |

## Decided (2026-12-08)

- **Name**: `editor`, so the slash command is `/editor:open`.
- **Home**: github.com/lacikaaa/mirador-editor, public since 2026-12-09. Progress notes and task tracking stay local, out of the repository; this doc keeps the decisions. Listing it in Mirador's catalog (sodre90/mirador-plugins) comes later, after some use.
- **When the file is written**: after about 1.5 s of idle, on blur, or on Ctrl/⌘+S. A whole-file rewrite on every ~350 ms batch would re-fire dev servers, test watchers and linters on half-typed code. `DocumentSync`'s send delay becomes 1.5 s, and it flushes early on blur, `pagehide`, `visibilitychange`, Ctrl/⌘+S and before `mirador.open`. The status bar shows "Unsaved" until the batch lands.
- **Core bugs** (mode on write, disk check before apply): fixed in Mirador on `release/0.18.x` and forward-merged to main, as their own change before the plugin's first release.
- **Size limit**: 1 MB.
- **Long files**: `describe` lists 1,000 lines, then asks the agent to read the file. No range task (tasks take no arguments).
- **Ask-the-agent key**: not Ctrl/⌘+K (the command palette); an "Ask agent" button and Ctrl/⌘+Shift+A, which 0.18.x doesn't claim (decided at milestone 3).
- **Tabs**: a recent-files strip with per-file cursor and scroll; undo history is lost on a switch.
- **Undo of the agent's changes** (2026-12-10, targeting 0.19.0): the app tab's undo and redo. They reach the view as a new document like any other change and are merged around unsent typing; CodeMirror's Ctrl/⌘+Z stays local and undoes only the user's own typing, because changes from the host are not added to its history. An e2e test covers an undo of the agent's change while typing is pending.
- **Storage**: every key starts with `editor:` (places, open folders, vim, the Changes ref; recent files come from Mirador's `recentFiles` since 2026-12-10). `mirador.storage` is shared by every editor tab of the workspace, so each write re-reads the stored list and changes only this tab's entry.
- **Typing and repointed tabs**: when the agent repoints the tab to another file (`app_open`), typing not yet sent is dropped, not flushed, because an edit sent then would land on the new file. The file tree and recent files flush first, and open the other file only once the last edit is saved (up to 6 s, else a notice and no switch).
- **Refused edits**: typing waits unsent while `problem` is set. An edit with no state back in 4 s is taken as refused, merged with the host's latest text from where it started and sent again. A host slower than 4 s could then apply it twice; accepted.
- **Problem banner wording** (2026-12-09): Mirador names the problem above the view, so the banner only says "Read-only until the file reads again.", or with `fileProblem: "gone"` "Read-only until the file is back, or opened again."
- **Change gutter cache**: baselines kept by commit and file, 16 at most; compared again on a git change only when the chosen ref names another commit or the last read failed; a failed read clears the marks and note.
- **Bundle budget**: 1.5 MB minified (raised from 1 MB on 2026-12-09). If it is ever exceeded, the first to drop are the C++, Rust and Java grammars.
- **CI** (GitHub Actions): typecheck, unit tests, the build with the 1.5 MB check, and e2e in Chromium and WebKit. `E2E_REQUIRE=chromium,webkit` makes a browser that doesn't launch fail instead of skipping. **Dependabot**: weekly bun updates (CodeMirror packages grouped, dev dependencies grouped) and GitHub Actions updates, plus security alerts and fixes.
- **Releases**: a tag `vX.Y.Z` matching `version` in `plugin.json`; Mirador's *Add from git…* installs the newest such tag whose `api` it supports, and runs `plugin.json`'s `build`. No release until the owner decides; v0.1.0 first gets a smoke test on a Mirador built from `release/0.18.x` with the write fixes.

- **Selection for the agent** (2026-12-10): the view calls `mirador.select` 200 ms after the selection settles, only when it changed, and at once after each document is shown: "Line N:" or "Lines a–b:", a line break, then the selected text; null for a bare cursor (Mirador's rule: null for nothing selected). Mirador cuts it at 4,000 characters, shows it in `app_state` and quotes it in the view's messages. Ask agent reports the selection as it is when the question is sent (since 2026-12-22: read at send, so an agent edit while the question is typed doesn't leave it quoting the old lines).
- **Recent files from Mirador** (2026-12-10): `recentFiles` lists the app's last opened files in the workspace, including those the agent opened, newest first, and leaves out files that no longer exist. The strip shows the first 8. The old `editor:recent` key is no longer read or written.
- **Guide** (2026-12-10): `GUIDE.md`, named in `plugin.json`, which Mirador tells the agent to read once before changing the document. It holds what `describe` can't: how the agent's edits meet the user's typing, what each refusal means, line endings, and what the Editor doesn't open. `describe` still ends with the operations, so the agent can work without the guide; a test keeps the guide's copy of the operations identical.
- **Selection toolbar** (2026-12-18): a non-empty selection gets a small floating toolbar next to it (a CodeMirror tooltip, shown once the mouse is released or the selection settles, hidden while dragging and when the selection empties), like Mirador's own toolbar on chat text (`SideChat.tsx` SelectionActions). Actions: **Ask agent**, which opens the question box at the selection instead of in the top bar (same `mirador.prompt` path; the top-bar button and Ctrl/⌘+Shift+A stay); **Copy reference**, which copies `path#L12` or `path#L12-20`, the workspace-relative path in the style of Claude Code's references; **Copy text**. The clipboard is used from the app's iframe, which Mirador gives no `allow="clipboard-write"`, so it falls back to `execCommand("copy")`. Not chosen: a gutter button, a right-click menu, and "Quote in chat" (a draft in Mirador's composer), because apps can't use `addToComposer` (only workspace tabs can).

## Open questions

None open. (Ctrl/⌘+F, checked 2026-12-09 on a real 0.18.x host: only CodeMirror's search opens.)

## Follow-ups (later)

1. **Close the last write race in Mirador.** Done: PR #144, merged 2026-12-09. Even with PR #138, `applyTo` reads the disk, applies the op, serializes, then renames. An outside edit landing in that gap (a few ms) is overwritten, and `knownHash` is then set to our text, so it is never noticed. Fix: re-hash the file just before the rename, and when it changed, take the outside edit in and apply the op again. A separate core change after #138.
