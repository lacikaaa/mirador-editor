// Adapted from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. Changes: reads window.mirador directly; LaTeX kinds, main file, create/rename/delete/upload and the context menu dropped; .git and node_modules hidden; known binaries greyed; truncated listings noted.
import { isKnownBinary } from "../core/languages.ts";
import { foldersAbove, nameOf, parseStringList, treeOf, type Folder } from "../core/workspace.ts";
import type { MiradorBridge } from "../host/api.ts";

export interface FileTreeOptions {
  mirador: MiradorBridge;
  /** Opens a file: the caller flushes what is typed first, then calls mirador.open. */
  onOpen(path: string): void;
}

const TREE_KEY = "editor:tree";

/** The workspace's files at the side of the view: folders that open and close, the open file marked. */
export class FileTree {
  readonly element = document.createElement("aside");
  private list = document.createElement("div");
  private note = document.createElement("p");
  private files: string[] = [];
  private expanded: Set<string>;
  private current: string | null = null;
  private loading = 0;

  constructor(private options: FileTreeOptions) {
    this.expanded = new Set(parseStringList(options.mirador.storage.getItem(TREE_KEY)));
    this.element.className = "files";
    const header = document.createElement("header");
    const title = document.createElement("span");
    title.className = "files-title";
    title.textContent = "Files";
    header.append(title);
    this.note.className = "files-note";
    this.note.hidden = true;
    this.list.className = "files-list";
    this.element.append(header, this.list, this.note);
    options.mirador.onFiles(() => void this.reload());
    void this.reload();
  }

  /** Marks the open file, and opens the folders above it. */
  setCurrent(path: string | null) {
    if (path === this.current) return;
    this.current = path;
    if (path) for (const folder of foldersAbove(path)) this.expanded.add(folder);
    this.render();
  }

  /** Reads the listing again; one overtaken by a later one is dropped. */
  async reload() {
    const run = ++this.loading;
    try {
      const { files, truncated } = await this.options.mirador.listFiles();
      if (run !== this.loading) return;
      this.files = files;
      this.note.hidden = !truncated;
      this.note.textContent = truncated ? "The list is cut short: the workspace has more files than this shows." : "";
      this.render();
    } catch (error) {
      if (run !== this.loading) return;
      this.note.hidden = false;
      this.note.textContent = `The files can't be listed: ${(error as Error).message}`;
    }
  }

  private render() {
    const scroll = this.list.scrollTop;
    this.list.replaceChildren(...this.rows(treeOf(this.files), 0));
    if (this.list.childElementCount === 0) {
      const empty = document.createElement("p");
      empty.className = "files-empty";
      empty.textContent = "No files.";
      this.list.append(empty);
    }
    this.list.scrollTop = scroll;
  }

  private rows(folder: Folder, depth: number): HTMLElement[] {
    const rows: HTMLElement[] = [];
    for (const [name, child] of [...folder.folders].sort(([a], [b]) => a.localeCompare(b))) {
      const open = this.expanded.has(child.path);
      const row = this.row(child.path, `${open ? "▾" : "▸"} ${name}`, depth, "folder");
      row.addEventListener("click", () => this.toggle(child.path));
      rows.push(row);
      if (open) rows.push(...this.rows(child, depth + 1));
    }
    for (const path of [...folder.files].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) {
      const binary = isKnownBinary(path);
      const row = this.row(path, `· ${nameOf(path)}`, depth, "file");
      row.classList.toggle("open", path === this.current);
      row.classList.toggle("binary", binary);
      if (binary) row.title = `${path} (not a text file)`;
      else row.addEventListener("click", () => this.options.onOpen(path));
      rows.push(row);
    }
    return rows;
  }

  private row(path: string, label: string, depth: number, kind: "file" | "folder"): HTMLElement {
    const row = document.createElement("div");
    row.className = `file-row ${kind}`;
    row.dataset.path = path;
    row.style.paddingLeft = `${8 + depth * 14}px`;
    row.title = path;
    row.textContent = label;
    return row;
  }

  private toggle(path: string) {
    const open = !this.expanded.has(path);
    if (open) this.expanded.add(path);
    else this.expanded.delete(path);
    try {
      // Another editor tab may have opened or closed folders since: change only this one in what is stored.
      const stored = new Set(parseStringList(this.options.mirador.storage.getItem(TREE_KEY)));
      if (open) stored.add(path);
      else stored.delete(path);
      this.options.mirador.storage.setItem(TREE_KEY, JSON.stringify([...stored]));
    } catch {
      // Storage full: the tree still works, it just won't be remembered.
    }
    this.render();
  }
}
