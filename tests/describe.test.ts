import { describe, expect, test } from "bun:test";
import { LISTED_LINES, describeDocument } from "../core/describe.ts";
import { OPERATIONS_HELP } from "../core/ops.ts";
import { emptyDocument, parseDocument } from "../core/document.ts";

describe("describeDocument", () => {
  test("says the line count and the line endings, then lists the lines numbered, then the operations", () => {
    const text = describeDocument(parseDocument("one\ntwo"));
    expect(text).toBe(`2 lines, LF line endings\n1| one\n2| two\n\n${OPERATIONS_HELP}`);
  });

  test("CRLF", () => {
    expect(describeDocument(parseDocument("a\r\nb\r\n")).split("\n")[0]).toBe("3 lines, CRLF line endings");
  });

  test("a byte-order mark", () => {
    expect(describeDocument(parseDocument("\uFEFFa")).split("\n")[0]).toBe("1 lines, LF line endings, with a byte-order mark");
    expect(describeDocument(parseDocument("\uFEFFa\r\nb")).split("\n")[0]).toBe("2 lines, CRLF line endings, with a byte-order mark");
  });

  test("lists LISTED_LINES lines and no more, then says how many more", () => {
    expect(LISTED_LINES).toBe(1000);
    const lines = Array.from({ length: 1003 }, (_, index) => `line ${index + 1}`);
    const text = describeDocument({ text: lines.join("\n"), eol: "\n", bom: false });
    expect(text).toContain("1000| line 1000");
    expect(text).not.toContain("1001| ");
    expect(text).toContain("\n… 3 more lines; read the file for them.\n");
  });

  test("exactly 1000 lines have no 'more lines' note", () => {
    const text = describeDocument({ text: Array.from({ length: 1000 }, () => "x").join("\n"), eol: "\n", bom: false });
    expect(text).not.toContain("more lines");
  });

  test("an empty file", () => {
    const text = describeDocument(emptyDocument());
    expect(text.startsWith("The file is empty.")).toBe(true);
    expect(text).toContain(OPERATIONS_HELP);
  });

  test("the operations name no LaTeX places", () => {
    expect(OPERATIONS_HELP).not.toContain("end_of_preamble");
    expect(OPERATIONS_HELP).not.toContain("LaTeX");
  });
});
