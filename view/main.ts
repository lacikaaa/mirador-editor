import type { TextDocument } from "../core/document.ts";
import { languageOf } from "../core/languages.ts";
import { askPrompt, MAX_RECENT, parsePlaces, rememberPlace, selectionReference, selectionReport } from "../core/workspace.ts";
import type { AppDocumentState, MiradorBridge } from "../host/api.ts";
import type { EditorView } from "@codemirror/view";
import { AskInput } from "./ask.ts";
import { ChangeMarks } from "./changes.ts";
import { copyToClipboard } from "./clipboard.ts";
import { createEditor, type Editor } from "./editor.ts";
import { FileTree } from "./files.ts";
import { detectIndent } from "./indent.ts";
import { RecentStrip } from "./recent.ts";
import { hideSelectionBar } from "./selection-bar.ts";
import css from "./styles.css" with { type: "text" };
import { DocumentSync } from "./sync.ts";

const mirador = (window as unknown as { mirador: MiradorBridge<TextDocument> }).mirador;

const PLACES_KEY = "editor:places";
const VIM_KEY = "editor:vim";

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const element = <T extends HTMLElement = HTMLElement>(tag: string, className: string, parent?: HTMLElement) => {
  const node = document.createElement(tag) as T;
  node.className = className;
  parent?.append(node);
  return node;
};

const app = element("div", "app", document.body);
const topbar = element("header", "topbar", app);
const fileName = element("span", "file", topbar);
const languageName = element("span", "language", topbar);
const askButton = element<HTMLButtonElement>("button", "ask-button", topbar);
askButton.type = "button";
askButton.textContent = "Ask agent";
askButton.title = "Ask the agent about the selection (Ctrl/⌘+Shift+A)";
const saveMark = element("span", "save", topbar);
const recentStrip = new RecentStrip((path) => void openFile(path));
app.append(recentStrip.element);
const banner = element("div", "banner", app);
banner.hidden = true;
const body = element("div", "body", app);
const editorArea = element("div", "editor", body);
const statusbar = element("footer", "statusbar", app);
const cursorLabel = element("span", "cursor", statusbar);
const indentLabel = element("span", "indent", statusbar);
const eolLabel = element("span", "eol", statusbar);
const bomLabel = element("span", "bom", statusbar);
const spacer = element("span", "spacer", statusbar);
const changes = new ChangeMarks(mirador, (message) => showNotice(message));
statusbar.append(changes.element);
const vimButton = element<HTMLButtonElement>("button", "vim", statusbar);
vimButton.type = "button";
vimButton.title = "Vim key bindings";
spacer.style.marginLeft = "auto";

type SaveMark = "Saved" | "Unsaved" | "Not saved";

let editor: Editor | null = null;
let sync: DocumentSync | null = null;
let documentId: string | null = null;
let currentFile: string | null = null;
let problem: string | null = null;
let fileGone = false;
let notice: string | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let savedTimer: ReturnType<typeof setTimeout> | null = null;
let vimOn = mirador.storage.getItem(VIM_KEY) === "on";
/** What `mirador.select` last told Mirador; undefined before the first report for this document. */
let reportedSelection: string | null | undefined;
let selectTimer: ReturnType<typeof setTimeout> | null = null;
/** What the recent strip shows now, so a state that changes nothing in it doesn't redraw it. */
let recentShown = "";
const SELECT_AFTER_MS = 200;
let places = parsePlaces(mirador.storage.getItem(PLACES_KEY));
/** The file the top bar's open question is about. */
let askFile: string | null = null;

const tree = new FileTree({ mirador, onOpen: (path) => void openFile(path) });
body.prepend(tree.element);

/** Settings are small, but the host's storage can be full: the editor then just forgets them. */
const store = (key: string, value: string) => {
  try {
    mirador.storage.setItem(key, value);
  } catch {
    // Nothing to do.
  }
};

const showSave = (mark: SaveMark) => {
  saveMark.textContent = mark;
};

const showVim = () => {
  vimButton.textContent = `Vim: ${vimOn ? "on" : "off"}`;
};
showVim();
vimButton.addEventListener("click", () => {
  vimOn = !vimOn;
  store(VIM_KEY, vimOn ? "on" : "off");
  showVim();
  editor?.setVim(vimOn);
  editor?.view.focus();
});

/** Remembers where the cursor and the scroll are in the open file, for when it opens again. */
function savePlace() {
  if (!editor || currentFile === null) return;
  const { anchor, head } = editor.view.state.selection.main;
  // Another editor tab may have written since: start from what is stored now.
  places = rememberPlace(parsePlaces(mirador.storage.getItem(PLACES_KEY)), currentFile, { anchor, head, scroll: Math.max(0, editor.view.scrollDOM.scrollTop) });
  store(PLACES_KEY, JSON.stringify(places));
}

function restorePlace(created: Editor, file: string) {
  // Another editor tab may have saved a newer place; this tab's own stays if storage was full.
  const place = (parsePlaces(mirador.storage.getItem(PLACES_KEY)).find(([path]) => path === file) ?? places.find(([path]) => path === file))?.[1];
  if (!place) return;
  const length = created.view.state.doc.length;
  created.view.dispatch({ selection: { anchor: Math.min(place.anchor, length), head: Math.min(place.head, length) } });
  created.view.scrollDOM.scrollTop = place.scroll;
  requestAnimationFrame(() => {
    if (editor === created) created.view.scrollDOM.scrollTop = place.scroll;
  });
}

/** Sends what the user typed now: before another file opens, on Mod-s, on blur and when the page goes away. */
export function flushNow() {
  sync?.flush();
  savePlace();
}

function renderBanner() {
  // Mirador says what is wrong above the view; this only says what it means for editing.
  const text = problem === null ? notice : fileGone ? "Read-only until the file is back, or opened again." : "Read-only until the file reads again.";
  banner.hidden = text === null;
  banner.textContent = text ?? "";
}

/** A message in the banner for a few seconds; a problem with the file takes its place while there is one. */
function showNotice(message: string | null) {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  notice = message;
  renderBanner();
  if (message !== null) {
    noticeTimer = setTimeout(() => {
      notice = null;
      renderBanner();
    }, 5000);
  }
}

function showProblem(message: string | null) {
  problem = message;
  renderBanner();
  editor?.setReadOnly(message !== null);
  // Paused at once; resumed only after the state that cleared the problem is merged (see onState).
  if (message !== null) sync?.setPaused(true);
}

async function openFile(path: string) {
  if (path === currentFile) return;
  flushNow();
  // An edit still on its way would land on the next file, and typing after it would be lost: wait for the host first.
  if (sync && problem === null && !(await sync.whenSettled(6000))) {
    showNotice(`Your last edit isn't saved yet, so ${path} didn't open. Try again in a moment.`);
    return;
  }
  try {
    await mirador.open(path);
    showNotice(null);
  } catch (error) {
    showNotice(`${path} can't be opened: ${(error as Error).message}`);
  }
}

/**
 * Sends a question about what is selected in `file`: both inputs (the top bar's and the selection bar's) end here. The
 * selection is read now, not when the input opened: an agent edit landing while the question is typed moves its lines.
 */
function sendQuestion(file: string, question: string) {
  if (!editor || currentFile !== file) return;
  const { state } = editor.view;
  const { from, to } = state.selection.main;
  const text = state.doc.toString();
  flushNow();
  // Mirador quotes the selection it was last told of above the question, so it must be this one.
  if (selectTimer) clearTimeout(selectTimer);
  selectTimer = null;
  reportedSelection = from === to ? null : selectionReport(text, from, to);
  mirador.select(reportedSelection);
  mirador.prompt(askPrompt(text, from, to, question)).then(
    () => showNotice(null),
    (error: Error) => showNotice(`The question wasn't sent: ${(error as Error).message}`),
  );
}

const ask = new AskInput(
  (question) => {
    const file = askFile;
    askFile = null;
    editor?.view.focus();
    if (file !== null) sendQuestion(file, question);
  },
  () => {
    askFile = null;
  },
);
topbar.insertBefore(ask.element, saveMark);

function openAsk() {
  if (!editor || currentFile === null) return;
  askFile = currentFile;
  ask.open();
}

askButton.addEventListener("click", () => (ask.isOpen ? ask.close() : openAsk()));

/** How long "Copied" shows on a bar's button before the bar goes. */
const COPIED_MS = 700;

/** The bar next to a selection: ask the agent about it right there, or copy where it is or what it says. */
function createSelectionBar(view: EditorView) {
  const dom = element("div", "selection-bar");
  // The buttons mustn't take the selection (or the focus) from the editor; the question box needs both.
  dom.addEventListener("mousedown", (event) => {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
  });
  const buttons = element("span", "selection-actions", dom);
  const button = (label: string, title: string, onClick: (button: HTMLButtonElement) => void, className = "") => {
    const node = element<HTMLButtonElement>("button", className, buttons);
    node.type = "button";
    node.textContent = label;
    node.title = title;
    node.addEventListener("click", () => onClick(node));
    return node;
  };
  const selected = () => {
    const { from, to } = view.state.selection.main;
    return { from, to, text: view.state.doc.toString() };
  };

  let askingAbout: string | null = null;
  const barAsk = new AskInput(
    (question) => {
      if (askingAbout !== null) sendQuestion(askingAbout, question);
    },
    () => {
      askingAbout = null;
      view.focus();
      hideSelectionBar(view);
    },
  );
  dom.append(barAsk.element);

  const copy = async (node: HTMLButtonElement, text: string) => {
    if (!(await copyToClipboard(text))) {
      showNotice("The text couldn't be copied.");
      return;
    }
    node.textContent = "Copied";
    setTimeout(() => {
      // Not when the question box was opened in the meantime: it would go with the bar.
      if (dom.isConnected && !barAsk.isOpen) hideSelectionBar(view);
    }, COPIED_MS);
  };

  button(
    "Ask agent",
    "Ask the agent about the selection",
    () => {
      if (currentFile === null) return;
      askingAbout = currentFile;
      buttons.hidden = true;
      barAsk.open();
    },
    "primary",
  );
  button("Copy reference", "Copy the file and line numbers, like notes.txt#L12-20", (node) => {
    if (currentFile === null) return;
    const { text, from, to } = selected();
    void copy(node, selectionReference(currentFile, text, from, to));
  });
  button("Copy text", "Copy the selected text", (node) => {
    const { from, to } = view.state.selection.main;
    void copy(node, view.state.sliceDoc(from, to));
  });
  // The bar also goes when the agent's edit removes the selected text; focus in its question box would drop to the page,
  // where keys (Ctrl/⌘+S too) reach nothing. CodeMirror takes the bar out of the page before `destroy`, so whether it
  // had the focus is tracked here: losing it to nothing (relatedTarget null), as removal does, still counts as having it.
  let focused = false;
  dom.addEventListener("focusin", () => (focused = true));
  dom.addEventListener("focusout", (event) => {
    if (event.relatedTarget !== null) focused = false;
  });
  return {
    dom,
    destroy() {
      const active = document.activeElement;
      if (focused && (active === null || active === document.body)) view.focus();
    },
  };
}

function destroyEditor() {
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = null;
  // The place is saved; the typing isn't flushed: the tab already shows another document, and an edit sent now would
  // land on it. Typing not yet sent when the agent repoints the tab is dropped; the file tree flushes before it opens
  // another file.
  savePlace();
  sync?.dispose();
  ask.close();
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
  const file = state.file ?? "";
  const language = languageOf(file);
  const created = createEditor({
    parent: editorArea,
    text: state.document.text,
    language: language.id,
    readOnly: state.problem !== null,
    vim: vimOn,
    onAsk: openAsk,
    selectionBar: createSelectionBar,
    onTyped() {
      if (savedTimer) clearTimeout(savedTimer);
      savedTimer = null;
      showSave("Unsaved");
      sync?.typed();
      changes.changed();
    },
    onSave() {
      flushNow();
      if (sync && !sync.pending) showSave("Saved");
    },
    onBlur: flushNow,
    onCursor(line, column) {
      cursorLabel.textContent = `Ln ${line}, Col ${column}`;
      reportSelection();
    },
  });
  const documentSync = new DocumentSync(created.view, (operation) => mirador.apply(operation), state.document.text);
  documentSync.setPaused(state.problem !== null);
  documentSync.onRemote = (ranges, author) => {
    if (author?.kind === "agent" || author?.kind === "outside") created.flash(ranges);
    changes.changed();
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
  currentFile = state.file ?? null;
  showSave("Saved");
  restorePlace(created, file);
  changes.attach(created.view, currentFile);
  tree.setCurrent(currentFile);
  reportedSelection = undefined;
  reportSelection(true);
}

/**
 * Tells Mirador what is selected, so the agent sees it in `app_state` and the view's messages quote it. Sent 200 ms
 * after the selection settles, or at once; only when it changed.
 */
function reportSelection(now = false) {
  if (selectTimer) clearTimeout(selectTimer);
  selectTimer = null;
  const report = () => {
    if (!editor) return;
    const { from, to } = editor.view.state.selection.main;
    const selection = from === to ? null : selectionReport(editor.view.state.doc.toString(), from, to);
    if (selection === reportedSelection) return;
    reportedSelection = selection;
    mirador.select(selection);
  };
  if (now) report();
  else selectTimer = setTimeout(report, SELECT_AFTER_MS);
}

/** The strip of recent files, from Mirador's own list (the app's last opened files in the workspace, newest first). */
function showRecent(state: AppDocumentState<TextDocument>) {
  const files = (state.recentFiles ?? []).map(({ file }) => file);
  if (currentFile !== null && !files.includes(currentFile)) files.unshift(currentFile);
  const shown = JSON.stringify([files.slice(0, MAX_RECENT), currentFile]);
  // Every state passes here, the answer to each batch of typing too: redrawing the chips then could eat a click.
  if (shown === recentShown) return;
  recentShown = shown;
  recentStrip.show(files.slice(0, MAX_RECENT), currentFile);
}

mirador.onState((state) => {
  fileGone = state.fileProblem === "gone";
  showProblem(state.problem);
  if (!editor || !sync || state.documentId !== documentId) build(state);
  else if (state.problem === null) {
    sync.received(state);
    sync.setPaused(false);
    if (sync.pending) sync.flush();
  }
  showProblem(state.problem);
  showDocument(state);
  showRecent(state);
});

window.addEventListener("pagehide", flushNow);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushNow();
});
