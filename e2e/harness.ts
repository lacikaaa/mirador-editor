/**
 * A stand-in for Mirador around the view, to run it in a browser: the page gets a `window.mirador` whose operations,
 * files and storage go to this server, which runs the plugin's real host code on a file in a temp workspace.
 * `bun e2e/harness.ts` serves a sample file on http://127.0.0.1:4811.
 */
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";
import type { TextDocument } from "../core/document.ts";
import type { AppAuthor, AppChange, AppDocumentState } from "../host/api.ts";
import host from "../host/host.ts";

export interface Harness {
  url: string;
  folder: string;
  /** Absolute path of the open file. */
  file: string;
  /** The file's bytes as text, exactly (CRLF and BOM kept). */
  raw(): Promise<string>;
  /** The file's text with CRLF as LF and no BOM. */
  text(): Promise<string>;
  /** Writes the file as an editor outside Mirador would, and publishes the state with author "outside". */
  outsideEdit(raw: string): Promise<void>;
  /** Writes another file of the workspace and tells the view the files changed. */
  addFile(path: string, content: string): Promise<void>;
  /** Shows (or, with null, clears) the problem state: the file stopped parsing. */
  setProblem(message: string | null, fileProblem?: "gone" | "unreadable"): void;
  /** What gitRefs and readFileAt answer: the refs (null: no repository) and, by commit, the files' text by path from the workspace. */
  setGit(refs: { head: string | null; tags: { name: string; commit: string; date: string }[] } | null, files: Record<string, Record<string, string>>): void;
  /** Makes readFileAt at this commit fail (a server error); null stops failing. */
  failReadsAt(commit: string | null): void;
  /** Tells the view git moved: bumps the state's gitChange and publishes. */
  gitMoved(): void;
  /** "commit:path" for each readFileAt request, in order. */
  readsAt(): string[];
  /** Applies an operation as the agent would. */
  agentApply(operation: unknown): Promise<void>;
  /** Takes back the latest change not yet taken back, as the app tab's undo does on Mirador 0.19: its inverse, applied as "you". */
  undo(): Promise<void>;
  /** The operations the view sent through `mirador.apply`, in order. */
  ops(): unknown[];
  /** What the view's operations were applied to, in order: the file's path from the workspace. */
  appliedTo(): string[];
  /** Holds each of the view's operations this long before applying it, as a slow host would; 0 applies at once. */
  setApplyDelay(ms: number): void;
  /** The texts the view sent through `mirador.prompt`. */
  prompts(): string[];
  /** What the view reported through `mirador.select`, in order. */
  selections(): (string | null)[];
  stop(): Promise<void>;
}

const BRIDGE = `
(() => {
  const listeners = new Set();
  const fileListeners = new Set();
  const gitListeners = new Set();
  let latest;
  // Shared by the pages of one browser context, as Mirador's storage is by a workspace's editor tabs.
  const PREFIX = "harness:";
  const keys = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
  const storage = {
    get length() { return keys().length; },
    key: (i) => keys()[i] ?? null,
    getItem: (k) => localStorage.getItem(PREFIX + k),
    setItem: (k, v) => { localStorage.setItem(PREFIX + k, String(v)); },
    removeItem: (k) => { localStorage.removeItem(PREFIX + k); },
    clear: () => keys().forEach((k) => localStorage.removeItem(PREFIX + k)),
  };
  const emit = (state) => {
    const filesChanged = latest !== undefined && latest.filesChange !== state.filesChange;
    const gitChanged = latest !== undefined && latest.gitChange !== state.gitChange;
    latest = state;
    listeners.forEach((l) => l(state));
    if (filesChanged) fileListeners.forEach((l) => l());
    if (gitChanged) gitListeners.forEach((l) => l());
  };
  const answered = (r) => r.ok ? r : r.text().then((message) => Promise.reject(new Error(message)));
  const poll = async () => {
    let seen = -1;
    for (;;) {
      const response = await fetch("/state?after=" + seen).catch(() => null);
      if (!response) { await new Promise((r) => setTimeout(r, 300)); continue; }
      const { version, state } = await response.json();
      seen = version;
      emit(state);
    }
  };
  window.mirador = {
    onState(listener) { listeners.add(listener); if (latest) listener(latest); return () => listeners.delete(listener); },
    apply(op) { fetch("/apply", { method: "POST", body: JSON.stringify({ op, author: { kind: "you" } }) }); },
    prompt(text) { return fetch("/prompt", { method: "POST", body: JSON.stringify({ text }) }).then(() => undefined); },
    readFile(path) { return fetch("/file?path=" + encodeURIComponent(path)).then((r) => r.ok ? r.blob() : Promise.reject(new Error(path + " not found"))); },
    mediaUrl(path) { return Promise.resolve("/file?path=" + encodeURIComponent(path)); },
    listFiles() { return fetch("/files").then(answered).then((r) => r.json()); },
    open(file) { return fetch("/open?file=" + encodeURIComponent(file), { method: "POST" }).then(answered).then(() => undefined); },
    onFiles(listener) { fileListeners.add(listener); return () => fileListeners.delete(listener); },
    onGitChange(listener) { gitListeners.add(listener); return () => gitListeners.delete(listener); },
    gitRefs() { return fetch("/git/refs").then(answered).then((r) => r.json()); },
    readFileAt(ref, path) {
      return fetch("/git/file?ref=" + encodeURIComponent(ref) + "&path=" + encodeURIComponent(path)).then((r) => r.status === 404 ? null : Promise.resolve(answered(r)).then((ok) => ok.blob()));
    },
    changedSince() { return Promise.resolve([]); },
    run() {},
    stopTask() {},
    select(selection) { fetch("/select", { method: "POST", body: JSON.stringify({ selection }) }); },
    storage,
  };
  poll();
})();`;

/** Starts the harness on a file called `name` holding `content` (raw bytes as text) in a fresh workspace. */
export async function startHarness(name: string, content: string, { port = 0 }: { port?: number } = {}): Promise<Harness> {
  const folder = await mkdtemp(join(tmpdir(), "editor-harness-"));
  let file = join(folder, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);

  let document: TextDocument = host.parse(content);
  let lastChange: AppChange | null = null;
  /** Every change, with the inverse the host keeps for undo. */
  let history: (AppChange & { inverse: unknown })[] = [];
  const kept = () => history.findLast((change) => !change.undone) ?? null;
  const publicChange = ({ inverse: _inverse, ...change }: AppChange & { inverse: unknown }): AppChange => change;
  let problem: string | null = null;
  let fileProblem: "gone" | "unreadable" | undefined;
  let documentId = 1;
  let filesChange = 0;
  let gitChange = 0;
  let gitRefs: Parameters<Harness["setGit"]>[0] = null;
  let gitFiles: Record<string, Record<string, string>> = {};
  let failingCommit: string | null = null;
  const reads: string[] = [];
  let version = 0;
  let seq = 0;
  let waiting: (() => void)[] = [];
  const ops: unknown[] = [];
  const appliedTo: string[] = [];
  let applyDelay = 0;
  const prompts: string[] = [];
  const selections: (string | null)[] = [];
  /** The app's recently opened files in the workspace, newest first, as Mirador 0.19 keeps them. */
  let recentFiles: { file: string; openedAt: number }[] = [{ file: relative(folder, file), openedAt: Date.now() }];
  const view = await readFile(join(import.meta.dir, "..", "dist", "view.js"), "utf8");

  const state = (): AppDocumentState<TextDocument> => ({
    documentId: String(documentId),
    workspaceId: "test",
    app: "editor",
    file: relative(folder, file),
    filesChange,
    gitChange,
    document,
    lastChange,
    history: history.slice(-50).map(publicChange),
    recentFiles,
    problem,
    ...(fileProblem ? { fileProblem } : {}),
    task: null,
  });
  const changed = () => {
    version++;
    waiting.forEach((wake) => wake());
    waiting = [];
  };
  const apply = async (operation: unknown, author: AppAuthor) => {
    const applied = host.apply(document, operation, author);
    document = applied.document;
    lastChange = { seq: ++seq, author, summary: applied.summary, touched: applied.touched ?? [], at: Date.now() };
    history.push({ ...lastChange, inverse: applied.inverse });
    await writeFile(file, host.serialize(document));
    changed();
  };

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === "/") return new Response(`<!doctype html><meta charset="utf-8"><script>${BRIDGE}</script><script type="module" src="/view.js"></script>`, { headers: { "content-type": "text/html" } });
      if (url.pathname === "/view.js") return new Response(view, { headers: { "content-type": "text/javascript" } });
      if (url.pathname === "/state") {
        const after = Number(url.searchParams.get("after"));
        if (after >= version) await new Promise<void>((wake) => waiting.push(wake));
        return Response.json({ version, state: state() });
      }
      if (url.pathname === "/apply") {
        const { op, author } = (await request.json()) as { op: unknown; author: AppAuthor };
        ops.push(op);
        if (applyDelay > 0) await Bun.sleep(applyDelay);
        try {
          await apply(op, author);
          appliedTo.push(relative(folder, file));
          return new Response("ok");
        } catch (error) {
          return new Response((error as Error).message, { status: 400 });
        }
      }
      if (url.pathname === "/select") {
        selections.push(((await request.json()) as { selection: string | null }).selection);
        return new Response("ok");
      }
      if (url.pathname === "/prompt") {
        prompts.push(((await request.json()) as { text: string }).text);
        return new Response("ok");
      }
      if (url.pathname === "/file") {
        const path = relative(folder, join(dirname(file), url.searchParams.get("path") ?? ""));
        if (path.startsWith("..")) return new Response("outside", { status: 403 });
        const target = Bun.file(join(folder, path));
        return (await target.exists()) ? new Response(target) : new Response("missing", { status: 404 });
      }
      if (url.pathname === "/files") {
        const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)));
        return Response.json({ files: files.sort(), truncated: false });
      }
      if (url.pathname === "/git/refs") return Response.json(gitRefs);
      if (url.pathname === "/git/file") {
        const ref = url.searchParams.get("ref") ?? "";
        const path = url.searchParams.get("path") ?? "";
        reads.push(`${ref}:${path}`);
        if (ref === failingCommit) return new Response("git failed", { status: 500 });
        const content = gitFiles[ref]?.[path];
        return content === undefined ? new Response("missing", { status: 404 }) : new Response(content);
      }
      if (url.pathname === "/open" && request.method === "POST") {
        const path = normalize(url.searchParams.get("file") ?? "");
        if (path.startsWith("..") || !(await Bun.file(join(folder, path)).exists())) return new Response(`${path} isn't a file of the workspace.`, { status: 400 });
        file = join(folder, path);
        try {
          document = host.parse(await readFile(file, "utf8"));
          problem = null;
        } catch (error) {
          return new Response((error as Error).message, { status: 400 });
        }
        documentId++;
        recentFiles = [{ file: path, openedAt: Date.now() }, ...recentFiles.filter((recent) => recent.file !== path)].slice(0, 20);
        lastChange = null;
        history = [];
        filesChange++;
        changed();
        return new Response("ok");
      }
      return new Response("not found", { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}/`,
    folder,
    get file() {
      return file;
    },
    raw: () => readFile(file, "utf8"),
    text: async () => (await readFile(file, "utf8")).replace(/^﻿/, "").replace(/\r\n/g, "\n"),
    async outsideEdit(raw) {
      await writeFile(file, raw);
      document = host.parse(raw);
      lastChange = { seq: ++seq, author: { kind: "outside" }, summary: "Changed outside Mirador", touched: [], at: Date.now() };
      history.push({ ...lastChange, inverse: null });
      changed();
    },
    async addFile(path, content) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), content);
      filesChange++;
      changed();
    },
    setGit(refs, files) {
      gitRefs = refs;
      gitFiles = files;
    },
    failReadsAt(commit) {
      failingCommit = commit;
    },
    gitMoved() {
      gitChange++;
      changed();
    },
    readsAt: () => reads,
    setProblem(message, kind) {
      problem = message;
      fileProblem = message === null ? undefined : kind;
      changed();
    },
    agentApply: (operation) => apply(operation, { kind: "agent", conversationId: "c", turnSeq: 1 }),
    async undo() {
      const change = kept();
      if (!change || change.inverse === null) throw new Error("nothing to undo");
      const applied = host.apply(document, change.inverse, { kind: "you" });
      document = applied.document;
      change.undone = true;
      change.inverse = applied.inverse;
      const latest = kept();
      lastChange = latest && publicChange(latest);
      await writeFile(file, host.serialize(document));
      changed();
    },
    ops: () => ops,
    appliedTo: () => appliedTo,
    setApplyDelay(ms) {
      applyDelay = ms;
    },
    prompts: () => prompts,
    selections: () => selections,
    async stop() {
      await server.stop(true);
      await rm(folder, { recursive: true, force: true });
    },
  } as Harness;
}

if (import.meta.main) {
  const harness = await startHarness("sample.txt", "Hello from the editor harness.\nSecond line.\n", { port: 4811 });
  console.log(`${harness.url} on ${harness.file}`);
}
