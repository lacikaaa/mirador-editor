// New code, no DOM: the file tree's shape, the recent files and remembered places, and the text sent when asking the agent.
import { lineStarts } from "./document.ts";

// --- File tree --------------------------------------------------------------------------------------------------------

export interface Folder {
  path: string;
  folders: Map<string, Folder>;
  files: string[];
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Whether the file tree hides the path: only `.git` and `node_modules` (anywhere in it) are hidden; dotfiles show. */
export function isHiddenPath(path: string): boolean {
  return path.split("/").some((part) => part === ".git" || part === "node_modules");
}

/** The folders and files of a listing, as a tree. Hidden paths are left out. */
export function treeOf(paths: string[]): Folder {
  const root: Folder = { path: "", folders: new Map(), files: [] };
  const folderAt = (path: string): Folder => {
    if (path === "") return root;
    const parent = folderAt(parentOf(path));
    let folder = parent.folders.get(nameOf(path));
    if (!folder) parent.folders.set(nameOf(path), (folder = { path, folders: new Map(), files: [] }));
    return folder;
  };
  for (const path of paths) {
    if (path === "" || isHiddenPath(path)) continue;
    folderAt(parentOf(path)).files.push(path);
  }
  return root;
}

/** The folders that hold a file, from the top: "a/b/c.ts" gives "a" and "a/b". */
export function foldersAbove(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** Reads a stored JSON list of strings; anything else gives an empty list. */
export function parseStringList(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

// --- Recent files and places ------------------------------------------------------------------------------------------

export const MAX_RECENT = 8;
export const MAX_PLACES = 50;

/** Where the cursor and the scroll were in a file. */
export interface Place {
  anchor: number;
  head: number;
  scroll: number;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Reads the stored places: a JSON list of [path, place] pairs, oldest first. Bad entries are dropped. */
export function parsePlaces(raw: string | null): [string, Place][] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const places: [string, Place][] = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [path, place] = entry as [unknown, Record<string, unknown> | null];
    if (typeof path !== "string" || !place || typeof place !== "object") continue;
    if (isCount(place.anchor) && isCount(place.head) && isCount(place.scroll)) places.push([path, { anchor: place.anchor, head: place.head, scroll: place.scroll }]);
  }
  return places.slice(-MAX_PLACES);
}

/** The places with this one set, as the newest; the oldest go when there are more than `cap`. */
export function rememberPlace(places: [string, Place][], path: string, place: Place, cap = MAX_PLACES): [string, Place][] {
  return [...places.filter(([other]) => other !== path), [path, place] as [string, Place]].slice(-cap);
}

// --- Asking the agent -------------------------------------------------------------------------------------------------

/** "line N" or "lines a–b" for the selection `from..to` (the cursor's line when it is empty), with the lines it spans. */
export function askRange(text: string, from: number, to: number): { range: string; first: number; last: number } {
  const starts = lineStarts(text);
  const lineOf = (position: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= position) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const start = Math.max(0, Math.min(from, to));
  let end = Math.min(text.length, Math.max(from, to));
  // A selection that ends at the start of a line doesn't take that line in.
  if (end > start && text[end - 1] === "\n") end--;
  const first = lineOf(start);
  const last = Math.max(first, lineOf(end));
  return { range: first === last ? `line ${first}` : `lines ${first}–${last}`, first, last };
}

/**
 * What is selected, for `mirador.select`: "Line N:" or "Lines a–b:", then the selected text. Null when nothing is
 * selected (a bare cursor). Mirador shows it to the agent in `app_state`, quotes it in the view's messages, and cuts it
 * at 4,000 characters.
 */
export function selectionReport(text: string, from: number, to: number): string | null {
  if (from === to) return null;
  const { range } = askRange(text, from, to);
  return `${range[0]!.toUpperCase()}${range.slice(1)}:\n${text.slice(Math.min(from, to), Math.max(from, to))}`;
}

/** `file#L12` for a selection within one line, `file#L12-20` for several: the lines are those `askRange` counts. */
export function selectionReference(file: string, text: string, from: number, to: number): string {
  const { first, last } = askRange(text, from, to);
  return first === last ? `${file}#L${first}` : `${file}#L${first}-${last}`;
}

/**
 * The question for `mirador.prompt`. With a selection, the question alone: Mirador quotes the selection reported with
 * `mirador.select` above it. With a bare cursor, its line says where.
 */
export function askPrompt(text: string, from: number, to: number, question: string): string {
  return from === to ? `On ${askRange(text, from, to).range}: ${question}` : question;
}

// --- Changes against a ref --------------------------------------------------------------------------------------------

/** The start offsets of the lines that `ranges` touch, in order; with `null`, every line (a new file). */
export function changedLineStarts(text: string, ranges: { from: number; to: number }[] | null): number[] {
  const starts = lineStarts(text);
  if (ranges === null) return text === "" ? [] : starts;
  const lines = new Set<number>();
  for (const { from, to } of ranges) {
    const first = askRange(text, from, from).first;
    const last = askRange(text, from, Math.max(from, to)).last;
    for (let line = first; line <= last; line++) lines.add(line);
  }
  return [...lines].sort((a, b) => a - b).map((line) => starts[line - 1]!);
}
