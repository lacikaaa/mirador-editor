import type { TextDocument } from "./document.ts";
import { OPERATIONS_HELP } from "./ops.ts";

/** The most lines describe lists; past it, the agent reads the file itself. */
export const LISTED_LINES = 1000;

/**
 * The document in words, for the agent: its size and line endings, its text with line numbers, and how to change it.
 * It names no path or language: Mirador's heading above it names the file.
 */
export function describeDocument({ text, eol, bom }: TextDocument): string {
  if (text === "") return `The file is empty.\n\n${OPERATIONS_HELP}`;
  const lines = text.split("\n");
  const head = `${lines.length} ${lines.length === 1 ? "line" : "lines"}, ${eol === "\r\n" ? "CRLF" : "LF"} line endings${bom ? ", with a byte-order mark" : ""}`;
  const listed = lines.slice(0, LISTED_LINES).map((line, index) => `${index + 1}| ${line}`).join("\n");
  const rest = lines.length > LISTED_LINES ? `\n… ${lines.length - LISTED_LINES} more lines; read the file for them.` : "";
  return `${head}\n${listed}${rest}\n\n${OPERATIONS_HELP}`;
}
