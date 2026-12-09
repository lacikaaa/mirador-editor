// lineAt and lineStarts: copied from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. The rest is new.

/**
 * The app's document: the file's text with its line breaks as "\n", so that the host, the editor and every operation
 * count positions the same way, and what the file had besides (its line break and a byte-order mark), for writing it
 * back as it was.
 */
export interface TextDocument {
  text: string;
  eol: "\n" | "\r\n";
  bom: boolean;
}

/** The largest file the editor opens, in UTF-8 bytes: the host sends the whole text on every change. */
export const MAX_BYTES = 1_048_576;

/** How much of the start of a file is searched for a NUL byte. */
const BINARY_SNIFF_CHARACTERS = 8192;

/**
 * Reads the file's text as a document. Throws, with a message that says what would work, for a file the editor
 * can't edit without damaging it.
 */
export function parseDocument(raw: string): TextDocument {
  // Three bytes cover any character UTF-8 writes for one UTF-16 unit, so a short text needs no exact count.
  if (raw.length * 3 > MAX_BYTES && new TextEncoder().encode(raw).length > MAX_BYTES) {
    throw new Error("This file is larger than 1 MB, too large for the editor; open it in your IDE.");
  }
  if (raw.slice(0, BINARY_SNIFF_CHARACTERS).includes("\0")) throw new Error("This is a binary file; the editor opens text files only.");
  if (raw.includes("\uFFFD")) throw new Error("This file isn't UTF-8 text, and saving it from the editor would damage it; open it in your IDE.");
  if (/\r(?!\n)/.test(raw)) throw new Error("This file has line breaks written as a lone CR (old Mac style), which the editor can't keep; open it in your IDE.");
  const bom = raw.startsWith("\uFEFF");
  const body = bom ? raw.slice(1) : raw;
  const crlf = body.match(/\r\n/g)?.length ?? 0;
  const lf = (body.match(/\n/g)?.length ?? 0) - crlf;
  return { text: body.replace(/\r\n/g, "\n"), eol: crlf > lf ? "\r\n" : "\n", bom };
}

export function serializeDocument({ text, eol, bom }: TextDocument): string {
  return (bom ? "\uFEFF" : "") + (eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text);
}

/** What a new file starts as. */
export function emptyDocument(): TextDocument {
  return { text: "", eol: "\n", bom: false };
}

/** The 1-based line of a position in the text. */
export function lineAt(text: string, position: number): number {
  let line = 1;
  for (let index = text.indexOf("\n"); index !== -1 && index < position; index = text.indexOf("\n", index + 1)) line++;
  return line;
}

/** The offset where each line starts, line 1 first. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}
