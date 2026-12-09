import type { TextDocument } from "../core/document.ts";
import { languageOf } from "../core/languages.ts";
import type { AppDocumentState, MiradorBridge } from "../host/api.ts";
import { createEditor, type Editor } from "./editor.ts";
import { detectIndent } from "./indent.ts";
import css from "./styles.css" with { type: "text" };
import { DocumentSync } from "./sync.ts";

const mirador = (window as unknown as { mirador: MiradorBridge<TextDocument> }).mirador;

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const element = (tag: string, className: string, parent?: HTMLElement) => {
  const node = document.createElement(tag);
  node.className = className;
  parent?.append(node);
  return node;
};

const app = element("div", "app", document.body);
const topbar = element("header", "topbar", app);
const fileName = element("span", "file", topbar);
const languageName = element("span", "language", topbar);
const saveMark = element("span", "save", topbar);
const banner = element("div", "banner", app);
banner.hidden = true;
const editorArea = element("div", "editor", app);
const statusbar = element("footer", "statusbar", app);
const cursorLabel = element("span", "cursor", statusbar);
const indentLabel = element("span", "indent", statusbar);
const eolLabel = element("span", "eol", statusbar);
const bomLabel = element("span", "bom", statusbar);

type SaveMark = "Saved" | "Unsaved" | "Not saved";

let editor: Editor | null = null;
let sync: DocumentSync | null = null;
let documentId: string | null = null;
let problem: string | null = null;
let savedTimer: ReturnType<typeof setTimeout> | null = null;

const showSave = (mark: SaveMark) => {
  saveMark.textContent = mark;
};

/** Sends what the user typed now: before another file opens, on Mod-s, on blur and when the page goes away. */
export function flushNow() {
  sync?.flush();
}

function showProblem(message: string | null) {
  problem = message;
  banner.hidden = message === null;
  banner.textContent = message === null ? "" : `This file can't be read as it is now: ${message}. The editor is read-only until it reads again.`;
  editor?.setReadOnly(message !== null);
}

function destroyEditor() {
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = null;
  // No flush here: the tab already shows another document, and an edit sent now would land on it. Typing not yet
  // sent when the agent repoints the tab is dropped; the file tree flushes before it opens another file.
  editor?.destroy();
  editor = null;
  sync = null;
}

function showDocument(state: AppDocumentState<TextDocument>) {
  const { document: doc, file = "" } = state;
  fileName.textContent = file;
  fileName.title = file;
  languageName.textContent = languageOf(file).name;
  const indent = detectIndent(doc.text);
  indentLabel.textContent = indent.unit === "\t" ? "Tabs" : `Spaces: ${indent.unit.length}`;
  eolLabel.textContent = doc.eol === "\r\n" ? "CRLF" : "LF";
  bomLabel.textContent = doc.bom ? "BOM" : "";
  bomLabel.hidden = !doc.bom;
}

function build(state: AppDocumentState<TextDocument>) {
  destroyEditor();
  editorArea.textContent = "";
  const language = languageOf(state.file ?? "");
  const created = createEditor({
    parent: editorArea,
    text: state.document.text,
    language: language.id,
    readOnly: state.problem !== null,
    onTyped() {
      if (savedTimer) clearTimeout(savedTimer);
      savedTimer = null;
      showSave("Unsaved");
      sync?.typed();
    },
    onSave() {
      flushNow();
      if (sync && !sync.pending) showSave("Saved");
    },
    onBlur: flushNow,
    onCursor(line, column) {
      cursorLabel.textContent = `Ln ${line}, Col ${column}`;
    },
  });
  const documentSync = new DocumentSync(created.view, (operation) => {
    if (problem === null) mirador.apply(operation);
  }, state.document.text);
  documentSync.onRemote = (ranges, author) => {
    if (author?.kind === "agent" || author?.kind === "outside") created.flash(ranges);
  };
  documentSync.onSettled = () => {
    showSave("Saved");
  };
  documentSync.onUnanswered = () => {
    showSave("Not saved");
  };
  editor = created;
  sync = documentSync;
  documentId = state.documentId;
  showSave("Saved");
}

mirador.onState((state) => {
  showProblem(state.problem);
  if (!editor || !sync || state.documentId !== documentId) build(state);
  else if (state.problem === null) sync.received(state);
  showProblem(state.problem);
  showDocument(state);
});

window.addEventListener("pagehide", flushNow);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushNow();
});
