// The flash field and flashRanges are copied from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. The rest is new.
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type KeyBinding,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { vim } from "@replit/codemirror-vim";
import type { LanguageId } from "../core/languages.ts";
import { changeGutter } from "./changes.ts";
import { selectionBar, type SelectionBarContent } from "./selection-bar.ts";
import { fromHost } from "./sync.ts";
import { detectIndent } from "./indent.ts";

export interface EditorOptions {
  parent: HTMLElement;
  text: string;
  language: LanguageId;
  readOnly: boolean;
  /** Vim key bindings on. */
  vim: boolean;
  /** The key that asks the agent about the selection (ASK_KEY). */
  onAsk(): void;
  /** A change the user made to the document (not one brought in by the host). */
  onTyped(): void;
  /** Mod-s; the binding returns true, so the browser's save is prevented. */
  onSave(): void;
  /** The editor lost focus. */
  onBlur(): void;
  /** The cursor moved; both are 1-based. */
  onCursor(line: number, column: number): void;
  /** Makes the bar that floats next to a non-empty selection; without it, there is none. */
  selectionBar?(view: EditorView): SelectionBarContent;
}

export interface Editor {
  view: EditorView;
  setReadOnly(readOnly: boolean): void;
  setVim(on: boolean): void;
  /** A short highlight that fades. */
  flash(ranges: { from: number; to: number }[]): void;
  destroy(): void;
}

/**
 * Asks the agent about the selection. Mirador's shortcuts (web/shortcuts.ts, release/0.18.x) take Mod with K, R, F, J,
 * B, E, I, backslash, the digits and plus/minus, and Mod-Shift with S, F, R, U, Y, L, X, Space and the arrows. Mod-Shift-A
 * is free, and CodeMirror binds nothing to it.
 */
export const ASK_KEY = "Mod-Shift-a";

/** How long a flash stays before it is cleared. */
const FLASH_MS = 2500;

/** The highlighting for a language; plain text has none. */
export function languageExtension(id: LanguageId): Extension {
  switch (id) {
    case "javascript": return javascript();
    case "jsx": return javascript({ jsx: true });
    case "typescript": return javascript({ typescript: true });
    case "tsx": return javascript({ jsx: true, typescript: true });
    case "python": return python();
    case "json": return json();
    case "markdown": return markdown();
    case "html": return html();
    case "css": return css();
    case "yaml": return yaml();
    case "rust": return rust();
    case "go": return go();
    case "java": return java();
    case "sql": return sql();
    case "xml": return xml();
    case "cpp": return cpp();
    case "shell": return StreamLanguage.define(shell);
    case "toml": return StreamLanguage.define(toml);
    case "dockerfile": return StreamLanguage.define(dockerFile);
    case "properties": return StreamLanguage.define(properties);
    case "nginx": return StreamLanguage.define(nginx);
    case "plain": return [];
  }
}

// --- Flash ------------------------------------------------------------------------------------------------------------

const flash = StateEffect.define<{ from: number; to: number }[]>();
const unflash = StateEffect.define<null>();

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(unflash)) value = Decoration.none;
      if (effect.is(flash)) {
        const marks = effect.value.filter(({ from, to }) => to > from).map(({ from, to }) => Decoration.mark({ class: "cm-flash" }).range(from, to));
        value = value.update({ add: marks, sort: true });
      }
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// --- Theme: every colour is a CSS variable from styles.css, so the color-scheme on :root decides light or dark ----------

const theme = EditorView.theme({
  "&": { color: "var(--fg)", backgroundColor: "var(--bg)", height: "100%" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "13px", lineHeight: "1.5" },
  ".cm-content": { caretColor: "var(--fg)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--fg)" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { background: "var(--selection)" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-gutters": { backgroundColor: "var(--gutter-bg)", color: "var(--muted)", border: "none", borderRight: "1px solid var(--border)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--fg)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selection)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--selection)", outline: "1px solid var(--accent)" },
  ".cm-panels": { backgroundColor: "var(--gutter-bg)", color: "var(--fg)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-searchMatch": { backgroundColor: "var(--flash)", outline: "1px solid var(--accent)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--selection)" },
  ".cm-tooltip": { backgroundColor: "var(--bg)", color: "var(--fg)", border: "1px solid var(--border)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--selection)", color: "var(--fg)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--active-line)", color: "var(--muted)", border: "1px solid var(--border)" },
});

const highlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.definitionKeyword], color: "var(--syntax-keyword)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], color: "var(--syntax-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--syntax-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "var(--syntax-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName], color: "var(--syntax-function)" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.typeName)], color: "var(--syntax-type)" },
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: "var(--syntax-property)" },
  { tag: [tags.operator, tags.punctuation, tags.separator, tags.bracket], color: "var(--syntax-operator)" },
  { tag: [tags.tagName], color: "var(--syntax-tag)" },
  { tag: [tags.attributeName], color: "var(--syntax-attribute)" },
  { tag: [tags.heading], color: "var(--syntax-keyword)", fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.link, color: "var(--accent)", textDecoration: "underline" },
  { tag: tags.invalid, color: "var(--syntax-invalid)" },
]);

// --- Keys -------------------------------------------------------------------------------------------------------------

/** Mirador switches conversations with Alt+Up and Alt+Down, so the editor leaves those keys (and Shift with them) alone. */
const CLAIMED_BY_MIRADOR = new Set(["Alt-ArrowUp", "Alt-ArrowDown", "Shift-Alt-ArrowUp", "Shift-Alt-ArrowDown"]);

const withoutClaimed = (bindings: readonly KeyBinding[]): KeyBinding[] =>
  bindings.flatMap((binding) => {
    const keep = (key?: string) => (key !== undefined && CLAIMED_BY_MIRADOR.has(key) ? undefined : key);
    const next: KeyBinding = { ...binding, key: keep(binding.key), mac: keep(binding.mac), win: keep(binding.win), linux: keep(binding.linux) };
    return next.key || next.mac || next.win || next.linux ? [next] : [];
  });

// --- The editor -------------------------------------------------------------------------------------------------------

const readOnlyExtension = (readOnly: boolean): Extension => [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];

export function createEditor(options: EditorOptions): Editor {
  const languageCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();
  const vimCompartment = new Compartment();
  const indent = detectIndent(options.text);
  let flashTimer: ReturnType<typeof setTimeout> | null = null;

  const state = EditorState.create({
    doc: options.text,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      indentUnit.of(indent.unit),
      EditorState.tabSize.of(indent.tabSize),
      keymap.of([{ key: ASK_KEY, run: () => (options.onAsk(), true), preventDefault: true }]),
      // Ahead of the other keymaps, as the vim extension asks.
      vimCompartment.of(options.vim ? vim() : []),
      changeGutter(),
      keymap.of([
        { key: "Mod-s", run: () => (options.onSave(), true), preventDefault: true },
        ...withoutClaimed([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
      ]),
      syntaxHighlighting(highlightStyle),
      theme,
      flashField,
      options.selectionBar ? selectionBar(options.selectionBar) : [],
      languageCompartment.of(languageExtension(options.language)),
      readOnlyCompartment.of(readOnlyExtension(options.readOnly)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && update.transactions.some((transaction) => transaction.docChanged && !transaction.annotation(fromHost))) options.onTyped();
        if (update.docChanged || update.selectionSet) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          options.onCursor(line.number, head - line.from + 1);
        }
      }),
      EditorView.domEventHandlers({
        blur: () => {
          options.onBlur();
          return false;
        },
      }),
    ],
  });
  const view = new EditorView({ state, parent: options.parent });
  options.onCursor(1, 1);

  return {
    view,
    setReadOnly(readOnly) {
      view.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension(readOnly)) });
    },
    setVim(on) {
      view.dispatch({ effects: vimCompartment.reconfigure(on ? vim() : []) });
    },
    flash(ranges) {
      view.dispatch({ effects: flash.of(ranges) });
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        flashTimer = null;
        view.dispatch({ effects: unflash.of(null) });
      }, FLASH_MS);
    },
    destroy() {
      if (flashTimer) clearTimeout(flashTimer);
      view.destroy();
    },
  };
}
