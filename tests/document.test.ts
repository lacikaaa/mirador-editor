import { describe, expect, test } from "bun:test";
import { MAX_BYTES, emptyDocument, lineAt, lineStarts, parseDocument, serializeDocument } from "../core/document.ts";

const roundTrip = (raw: string) => serializeDocument(parseDocument(raw));

describe("round trips", () => {
  test.each([
    ["LF", "a\nb\nc\n"],
    ["CRLF", "a\r\nb\r\nc\r\n"],
    ["BOM and CRLF", "\uFEFFa\r\nb\r\n"],
    ["BOM and LF", "\uFEFFa\nb\n"],
    ["no trailing newline", "a\nb"],
    ["no trailing newline, CRLF", "a\r\nb"],
    ["empty", ""],
  ])("%s comes back byte for byte", (_name, raw) => {
    expect(roundTrip(raw)).toBe(raw);
  });

  test("the text counts each line break as one character", () => {
    expect(parseDocument("a\r\nb\r\n")).toEqual({ text: "a\nb\n", eol: "\r\n", bom: false });
    expect(parseDocument("\uFEFFx")).toEqual({ text: "x", eol: "\n", bom: true });
  });

  test("a lone CR is refused: the editor would turn it into a line break", () => {
    expect(() => parseDocument("a\rb\n")).toThrow("lone CR");
    expect(() => parseDocument("a\r\r\nb")).toThrow("lone CR");
  });

  test("empty document", () => {
    expect(emptyDocument()).toEqual({ text: "", eol: "\n", bom: false });
    expect(parseDocument("")).toEqual(emptyDocument());
  });
});

describe("mixed line endings", () => {
  test("the majority wins: CRLF", () => {
    const document = parseDocument("a\r\nb\r\nc\n");
    expect(document.eol).toBe("\r\n");
    expect(document.text).toBe("a\nb\nc\n");
    expect(serializeDocument(document)).toBe("a\r\nb\r\nc\r\n");
  });

  test("the majority wins: LF", () => {
    const document = parseDocument("a\nb\r\nc\n");
    expect(document.eol).toBe("\n");
    expect(document.text).toBe("a\nb\nc\n");
  });

  test("a tie goes to LF", () => {
    expect(parseDocument("a\r\nb\n").eol).toBe("\n");
  });
});

describe("refusals", () => {
  test("a file over 1 MB", () => {
    expect(() => parseDocument("a".repeat(MAX_BYTES + 1))).toThrow("This file is larger than 1 MB, too large for the editor; open it in your IDE.");
  });

  test("the limit counts UTF-8 bytes, not characters", () => {
    // Two bytes each: half the limit in characters is exactly the limit in bytes.
    expect(() => parseDocument("é".repeat(MAX_BYTES / 2))).not.toThrow();
    expect(() => parseDocument("é".repeat(MAX_BYTES / 2 + 1))).toThrow("larger than 1 MB");
    // Three bytes each.
    expect(() => parseDocument("€".repeat(Math.floor(MAX_BYTES / 3)))).not.toThrow();
    expect(() => parseDocument("€".repeat(Math.floor(MAX_BYTES / 3) + 1))).toThrow("larger than 1 MB");
    // Plain text of exactly the limit is fine.
    expect(() => parseDocument("a".repeat(MAX_BYTES))).not.toThrow();
  });

  test("a NUL in the first 8192 characters", () => {
    expect(() => parseDocument("ab\0cd")).toThrow("This is a binary file; the editor opens text files only.");
    expect(() => parseDocument("a".repeat(8191) + "\0")).toThrow("binary file");
  });

  test("a NUL after the first 8192 characters isn't looked for", () => {
    expect(() => parseDocument("a".repeat(8192) + "\0")).not.toThrow();
  });

  test("U+FFFD", () => {
    expect(() => parseDocument("caf\uFFFD")).toThrow("This file isn't UTF-8 text, and saving it from the editor would damage it; open it in your IDE.");
  });

  test("the size is checked before binary and encoding", () => {
    expect(() => parseDocument("\0" + "a".repeat(MAX_BYTES))).toThrow("larger than 1 MB");
  });

  test("binary is checked before encoding", () => {
    expect(() => parseDocument("\0\uFFFD")).toThrow("binary file");
  });
});

describe("lines", () => {
  test("lineAt counts from 1", () => {
    expect(lineAt("a\nb\nc", 0)).toBe(1);
    expect(lineAt("a\nb\nc", 2)).toBe(2);
    expect(lineAt("a\nb\nc", 4)).toBe(3);
  });

  test("lineStarts lists where each line starts", () => {
    expect(lineStarts("a\nbb\n")).toEqual([0, 2, 5]);
    expect(lineStarts("")).toEqual([0]);
  });
});
