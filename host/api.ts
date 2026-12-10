/**
 * Copied from Mirador v0.19.0 (shared/apps.ts and shared/canvas-document.ts), plugin API 33. Mirador doesn't
 * publish these types, so this holds the parts of them the editor uses: the host module's side, and `window.mirador`
 * in the view.
 */

/** Who made a change: the agent, the user in the view, or someone editing the file outside the app. */
export type AppAuthor =
  | { kind: "agent"; conversationId: string; turnSeq: number | null }
  | { kind: "you" }
  | { kind: "outside" };

export interface AppChange {
  seq: number;
  author: AppAuthor;
  summary: string;
  /** Free-form; the editor writes "line:N" for each line it changed, in the new text. */
  touched: string[];
  at: number;
  /** API 29+: the user took it back with the app tab's undo. */
  undone?: true;
}

/** API 30+: a document the app opened in the workspace, and when. */
export interface AppRecentFile {
  file: string;
  openedAt: number;
}

/** The latest task run on a document, as the views show it. */
export interface AppTaskState {
  name: string;
  title: string;
  runId: number;
  state: "running" | "done" | "failed" | "stopped";
  author: AppAuthor;
  done: number | null;
  text: string | null;
  /** What the task said it did, once done. */
  summary: string | null;
  problem: string | null;
  startedAt: number;
  endedAt: number | null;
}

/** A document's file deleted or moved outside Mirador, or one it can't read anymore (PR #140). */
export type FileProblem = "gone" | "unreadable";

/** What a view gets on every change. */
export interface AppDocumentState<Document = unknown> {
  documentId: string;
  workspaceId: string;
  app: string;
  /** The document's file, relative to the workspace. */
  file?: string;
  /** Counts the times the workspace's files may have changed; `onFiles` fires when it moves. */
  filesChange?: number;
  /** Counts the times HEAD or its tags may have moved; `onGitChange` fires when it moves. */
  gitChange?: number;
  document: Document;
  lastChange: AppChange | null;
  /** Why the file's content isn't shown: it stopped parsing after an edit made outside Mirador, or the file can't be reached. */
  problem: string | null;
  /** Set when the problem is reaching the file, not what it holds (PR #140). */
  fileProblem?: FileProblem;
  /** The latest changes, the oldest first, with those the user took back, for the app tab's history (undo and redo). */
  history: AppChange[];
  /** The last documents the app opened in the workspace, newest first. */
  recentFiles?: AppRecentFile[];
  task: AppTaskState | null;
}

/**
 * What a plugin's host code exports. Mirador calls it in its own process: every call is guarded, and an error a call
 * throws is shown to whoever made the change, so its message should say what is wrong and what would work.
 */
export interface AppHost<Document = unknown> {
  /** Reads the document's file; throwing refuses the open. */
  parse(text: string): Document;
  serialize(document: Document): string;
  /** Applies one operation, made by the author. The inverse undoes it; touched names what it changed, for the view to show. */
  apply(document: Document, operation: unknown, author: AppAuthor): { document: Document; inverse: unknown; summary: string; touched?: string[] };
  /** The document in words, for the agent. */
  describe(document: Document): string;
  /** The document for a file the app edits rather than one of its own; null for the app's own document. */
  documentFor?(file: string): string | null;
  /** A new document, for opening the app on a file that doesn't exist yet. */
  create?(openedFile?: string): Document;
  /** Longer work than an operation, by name: the agent runs one with app_run, the view with `mirador.run`. */
  tasks?: Record<string, AppTask<Document>>;
}

export interface AppTask<Document = unknown> {
  /** What it does, in a few words, for the agent and the view. */
  title: string;
  /** Resolves to a summary of what it did, for whoever ran it. */
  run(context: AppTaskContext<Document>): Promise<string>;
}

export interface AppTaskContext<Document = unknown> {
  /** The document as it was when the task started. */
  document: Document;
  /** The absolute path of a file in the folder of the document, or below it; a path that leads out of the folder throws. */
  file(path: string): string;
  documentFolder: string;
  workspaceFolder: string;
  pluginFolder: string;
  /** Who ran the task, for the operations it applies. */
  author: AppAuthor;
  /** Applies an operation as `apply` does, in turn with the others, as made by whoever ran the task. */
  apply(operation: unknown): Promise<AppChange>;
  /** How far along it is, from 0 to 1, or null when it can't tell. */
  progress(done: number | null, text?: string): void;
  /** Aborted when the user stops the task, the app closes or Mirador stops. */
  signal: AbortSignal;
}

/** A repository's HEAD and tags, as an app's view reads them. */
export interface GitRefs {
  /** The commit HEAD names (its SHA); null in a repository with no commits yet. */
  head: string | null;
  /** Newest first. `date` is the tag's date, or its commit's for a lightweight tag, in ISO 8601. */
  tags: { name: string; commit: string; date: string }[];
}

/**
 * `window.mirador` in an app's view, as release/0.18.x makes it. Paths are named from the workspace, except `readFile`'s,
 * which are relative to the document's folder (`../` leads up to the workspace, not out of it).
 */
export interface MiradorBridge<Document = unknown> {
  /** Calls the listener with the state at once when there is one, then on every change; returns the way to stop. */
  onState(listener: (state: AppDocumentState<Document>) => void): () => void;
  /** Called when the workspace's files may have changed: after a task, an agent's turn, an open. */
  onFiles(listener: () => void): () => void;
  /** Called when HEAD or the tags may have moved, once the view asked for the refs. */
  onGitChange(listener: () => void): () => void;
  /** Fire and forget: the new state comes back through `onState`, and a refused operation shows only as a state that never arrives. */
  apply(operation: unknown): void;
  /** Sends the agent a message, as the user's, in the conversation the view is open in. */
  prompt(text: string, options?: { images?: Blob[] }): Promise<void>;
  /** A Storage the host keeps for the app in the workspace (1 MB of characters, shared by every document of the app). */
  storage: Storage;
  /** A file of the workspace as a Blob, named from the document's folder; capped at 10 MB. */
  readFile(path: string): Promise<Blob>;
  /** An address a video, audio or img element streams a file from. */
  mediaUrl(path: string): Promise<string>;
  /** The workspace's files, named from it. */
  listFiles(): Promise<{ files: string[]; truncated: boolean }>;
  /** Opens the app on another existing file of the workspace; refused while a task runs. */
  open(file: string): Promise<void>;
  /** The workspace's HEAD and tags; null outside a git repository. */
  gitRefs(): Promise<GitRefs | null>;
  /** A file of the workspace as it is at a ref (HEAD, a tag or a SHA); null when it isn't there at that ref. */
  readFileAt(ref: string, path: string): Promise<Blob | null>;
  /** The workspace's files that differ from a ref. */
  changedSince(ref: string): Promise<string[]>;
  /** Starts one of the app's tasks. */
  run(task: string): void;
  stopTask(): void;
  /** Tells the agent what is selected, in the app's own words (null for nothing); `app_state` and `prompt` quote it. */
  select(selection: string | null): void;
}
