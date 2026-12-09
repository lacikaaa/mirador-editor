// Adapted from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. Changes: gutter marks for changed lines in place of word marks; reads window.mirador directly; the picker is off, HEAD or a tag, and lives in the status bar; Visual-mode widgets and the file tree's marks dropped.
import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, gutter, GutterMarker } from "@codemirror/view";
import { changedRanges } from "../core/diff.ts";
import { MAX_BYTES } from "../core/document.ts";
import { changedLineStarts } from "../core/workspace.ts";
import type { GitRefs, MiradorBridge } from "../host/api.ts";

const REF_KEY = "editor:changes-ref";
const OFF = "off";
const HEAD = "HEAD";
const DEBOUNCE_MS = 300;
/** Baselines kept, by commit and file; the first added goes first. */
const MAX_BASELINES = 16;

/** Sets the line starts to mark; none takes the marks away. */
const setChangedLines = StateEffect.define<number[]>();

class ChangeMarker extends GutterMarker {
  override elementClass = "cm-changed-line";
  override toDOM() {
    const mark = document.createElement("div");
    mark.className = "cm-change-mark";
    return mark;
  }
}
const marker = new ChangeMarker();

const changedField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(marks, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setChangedLines)) return RangeSet.of(effect.value.map((position) => marker.range(position)));
    }
    return transaction.docChanged ? marks.map(transaction.changes) : marks;
  },
});

/** A narrow gutter beside the line numbers, with a mark on each line that differs from the ref. */
export function changeGutter(): Extension {
  return [changedField, gutter({ class: "cm-changeGutter", markers: (view) => view.state.field(changedField) })];
}

/** The text of a file as the editor's document holds it: no byte-order mark, line breaks as "\n". */
const asDocumentText = (raw: string) => (raw.startsWith("﻿") ? raw.slice(1) : raw).replace(/\r\n/g, "\n");

/** The "Changes vs" picker in the status bar, and the gutter marks it drives. */
export class ChangeMarks {
  readonly element = document.createElement("span");
  private select = document.createElement("select");
  private note = document.createElement("span");
  private view: EditorView | null = null;
  private file: string | null = null;
  private refs: GitRefs | null = null;
  private baselines = new Map<string, Promise<string | null>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private run = 0;
  /** The last compare couldn't read the baseline: try again on the next git change. */
  private failed = false;

  constructor(private mirador: MiradorBridge, private report: (message: string | null) => void) {
    this.element.className = "changes";
    this.element.hidden = true;
    const label = document.createElement("label");
    label.textContent = "Changes vs: ";
    this.select.className = "changes-menu";
    this.select.title = "Mark the lines that differ from the last commit or a tag";
    label.append(this.select);
    this.note.className = "changes-note";
    this.element.append(label, this.note);
    this.select.addEventListener("change", () => {
      try {
        mirador.storage.setItem(REF_KEY, this.select.value);
      } catch {
        // Storage full: the choice holds until the view reloads.
      }
      this.compareNow();
    });
    void this.readRefs().then(() => {
      mirador.onGitChange(() => void this.gitMoved());
      this.compareNow();
    });
  }

  /** The editor shows `file`. */
  attach(view: EditorView, file: string | null) {
    this.view = view;
    this.file = file;
    this.compareNow();
  }

  /** The text in the editor changed. */
  changed() {
    if (this.chosen() === null) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.compareNow(), DEBOUNCE_MS);
  }

  /** The commit to compare with; null while the picker is off or the ref has gone. */
  private chosen(): string | null {
    const value = this.select.value;
    if (!this.refs || value === OFF || value === "") return null;
    if (value === HEAD) return this.refs.head;
    return this.refs.tags.find((tag) => tag.name === value)?.commit ?? null;
  }

  private async readRefs() {
    let refs: GitRefs | null = null;
    try {
      refs = await this.mirador.gitRefs();
    } catch {
      refs = null;
    }
    this.refs = refs && refs.head !== null ? refs : null;
    this.element.hidden = this.refs === null;
    const stored = this.select.value || this.mirador.storage.getItem(REF_KEY) || OFF;
    const options: [string, string][] = [[OFF, "off"], [HEAD, "HEAD"], ...(this.refs?.tags ?? []).map((tag): [string, string] => [tag.name, tag.name])];
    this.select.replaceChildren(
      ...options.map(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        return option;
      }),
    );
    this.select.value = options.some(([value]) => value === stored) ? stored : OFF;
  }

  /** Compares again when the chosen ref now names another commit (baselines are kept by commit), or the last read failed. */
  private async gitMoved() {
    const before = this.chosen();
    await this.readRefs();
    if (this.chosen() !== before || this.failed) this.compareNow();
  }

  /** The file's text at the commit; null when it wasn't there. */
  private baseline(commit: string, file: string): Promise<string | null> {
    const key = `${commit}:${file}`;
    let known = this.baselines.get(key);
    if (!known) {
      if (this.baselines.size >= MAX_BASELINES) this.baselines.delete(this.baselines.keys().next().value!);
      known = this.mirador.readFileAt(commit, file).then(async (blob) => {
        if (blob === null) return null;
        if (blob.size > MAX_BYTES) throw new Error("the file is too large to compare");
        return asDocumentText(await blob.text());
      });
      this.baselines.set(key, known);
      // A failed read is tried again next time.
      known.catch(() => {
        if (this.baselines.get(key) === known) this.baselines.delete(key);
      });
    }
    return known;
  }

  private compareNow() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const view = this.view;
    if (!view) return;
    const run = ++this.run;
    this.failed = false;
    const commit = this.chosen();
    if (commit === null || this.file === null) {
      this.note.textContent = "";
      view.dispatch({ effects: setChangedLines.of([]) });
      return;
    }
    const file = this.file;
    this.baseline(commit, file).then(
      (before) => {
        if (run !== this.run || view !== this.view) return;
        const text = view.state.doc.toString();
        if (before === null) {
          this.note.textContent = "new file";
          view.dispatch({ effects: setChangedLines.of(changedLineStarts(text, null)) });
          return;
        }
        const starts = changedLineStarts(text, changedRanges(before, text));
        this.note.textContent = starts.length === 0 ? "no changes" : "";
        view.dispatch({ effects: setChangedLines.of(starts) });
      },
      (error: Error) => {
        if (run !== this.run || view !== this.view) return;
        this.failed = true;
        // Marks from an earlier compare would be stale now.
        this.note.textContent = "";
        view.dispatch({ effects: setChangedLines.of([]) });
        this.report(`${file} can't be read at ${this.select.value}: ${error.message}`);
      },
    );
  }
}
