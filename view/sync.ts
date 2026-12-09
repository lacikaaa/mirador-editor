// Copied from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. Changes: TexDocument renamed TextDocument; types from host/api.ts; send delay 1.5 s; onUnanswered and pending added.
import { Annotation, ChangeSet, Transaction, type ChangeSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { ANCHOR_LENGTH, type TextChange } from "../core/ops.ts";
import type { AppAuthor, AppDocumentState } from "../host/api.ts";
import { hunksBetween } from "../core/diff.ts";
import type { TextDocument } from "../core/document.ts";

/** Marks the editor's transactions that bring in a change made elsewhere, so they aren't sent back. */
export const fromHost = Annotation.define<boolean>();

/** How long typing waits before it is sent, and how long a sent edit waits for the host to show it back. */
const SEND_AFTER_MS = 1500;
const ANSWER_WITHIN_MS = 4000;

const changeSetBetween = (before: string, after: string) =>
  ChangeSet.of(hunksBetween(before, after).map(({ from, to, insert }): ChangeSpec => ({ from, to, insert })), before.length);

/**
 * Keeps the editor and the host's document the same text. The user's typing goes out as `edit` operations, a few at a
 * time and one in flight at once; a change from the agent (or from outside, or the host's undo) comes in as a new state,
 * and is merged into the editor around whatever the user typed meanwhile, so no keystroke and no change is lost.
 *
 * `shadow` is the text the host has once the edit in flight lands: what the user's next edit is made on, and what a new
 * state is compared with to find what changed elsewhere.
 */
export class DocumentSync {
  private shadow: string;
  private inFlight: { base: string; target: string; timer: ReturnType<typeof setTimeout> } | null = null;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** While the host can't read the file it refuses every edit, so typing waits in the editor, unsent. */
  private paused = false;
  private latest: AppDocumentState<TextDocument> | null = null;
  onRemote: (ranges: { from: number; to: number }[], author: AppAuthor | null) => void = () => {};
  /** Called whenever the editor and the host come to hold the same text. */
  onSettled: () => void = () => {};
  /** Called when a sent edit got no state back in time, before the view catches up with the host's latest state. */
  onUnanswered: () => void = () => {};

  constructor(private view: EditorView, private apply: (operation: unknown) => void, initial: string) {
    this.shadow = initial;
  }

  /** Whether the user's typing hasn't reached the host yet, or isn't confirmed. */
  get pending() {
    return !this.settled;
  }

  get settled() {
    return this.inFlight === null && this.sendTimer === null && this.view.state.doc.toString() === this.shadow;
  }

  /** The user changed the text in the editor. */
  typed() {
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      this.send();
    }, SEND_AFTER_MS);
  }

  /** Holds the user's typing back while the host would refuse it; it goes out once the host can take it again. */
  setPaused(paused: boolean) {
    this.paused = paused;
  }

  /** Waits until the host holds what the user typed; false when it doesn't within the time given. */
  async whenSettled(withinMs: number): Promise<boolean> {
    const until = Date.now() + withinMs;
    while (!this.settled) {
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return true;
  }

  /** Stops its timers for good, so an edit for a document no longer shown is never sent. */
  dispose() {
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = null;
    if (this.inFlight) clearTimeout(this.inFlight.timer);
    this.inFlight = null;
    this.disposed = true;
  }

  /** Sends what the user typed now, as before another file opens. */
  flush() {
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = null;
    this.send();
  }

  private send() {
    if (this.disposed || this.paused || this.inFlight) return;
    const text = this.view.state.doc.toString();
    if (text === this.shadow) {
      this.onSettled();
      return;
    }
    const base = this.shadow;
    const changes: TextChange[] = hunksBetween(base, text).map(({ from, to, insert }) => ({
      from,
      to,
      insert,
      expect: base.slice(from, to),
      prefix: base.slice(Math.max(0, from - ANCHOR_LENGTH), from),
      suffix: base.slice(to, to + ANCHOR_LENGTH),
    }));
    this.apply({ op: "edit", changes });
    this.shadow = text;
    this.inFlight = { base, target: text, timer: setTimeout(() => this.unanswered(), ANSWER_WITHIN_MS) };
  }

  /** A new state from the host. */
  received(state: AppDocumentState<TextDocument>) {
    this.latest = state;
    if (this.inFlight) {
      // The user's edit lands as a change by "you"; a change by someone else before it is merged once it lands.
      if (state.lastChange?.author.kind === "you" || state.document.text === this.inFlight.target) this.answered();
      return;
    }
    this.merge(state);
  }

  /**
   * No state showed the edit in flight landing in time: the host refused it (its text moved under it) or it is slow.
   * Unless the latest state holds it after all, the edit is taken as not applied: the editor keeps the user's text,
   * the host's latest text is merged in around it from where the edit started, and the difference goes out again.
   */
  private unanswered() {
    const sent = this.inFlight;
    if (!sent) return;
    this.onUnanswered();
    if (this.latest?.document.text !== sent.target) this.shadow = sent.base;
    this.answered();
  }

  /** The edit in flight landed, or failed, or its state came merged with another one: catch up with the latest state. */
  private answered() {
    if (this.inFlight) clearTimeout(this.inFlight.timer);
    this.inFlight = null;
    if (this.latest) this.merge(this.latest);
    if (this.view.state.doc.toString() !== this.shadow && !this.sendTimer) this.send();
    else if (this.settled) this.onSettled();
  }

  private merge(state: AppDocumentState<TextDocument>) {
    const next = state.document.text;
    if (next === this.shadow) {
      if (this.settled) this.onSettled();
      return;
    }
    const remote = changeSetBetween(this.shadow, next);
    const local = changeSetBetween(this.shadow, this.view.state.doc.toString());
    const mapped = remote.map(local);
    this.shadow = next;
    const ranges: { from: number; to: number }[] = [];
    mapped.iterChanges((_fromA, _toA, fromB, toB) => ranges.push({ from: fromB, to: toB }));
    this.view.dispatch({ changes: mapped, annotations: [fromHost.of(true), Transaction.addToHistory.of(false)] });
    this.onRemote(ranges, state.lastChange?.author ?? null);
    if (this.settled) this.onSettled();
    else if (!this.sendTimer) this.send();
  }
}
