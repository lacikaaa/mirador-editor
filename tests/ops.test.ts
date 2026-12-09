import { describe, expect, test } from "bun:test";
import host from "../host/host.ts";
import { ANCHOR_LENGTH, applyOperation, parseOperation, type Operation } from "../core/ops.ts";
import { parseDocument, type TextDocument } from "../core/document.ts";

const you = { kind: "you" } as const;
const doc = (text: string) => parseDocument(text);
const apply = (text: string, operation: unknown) => host.apply(doc(text), operation, you);
const undo = (text: string, operation: unknown) => {
  const applied = apply(text, operation);
  return host.apply(applied.document, applied.inverse, you).document.text;
};

const SAMPLE = "import x from 'x';\n\nfunction hello() {\n  return 'Hello world.';\n}\n\nexport const second = 'Second line.';\n";
const lineOfSample = (needle: string) => SAMPLE.slice(0, SAMPLE.indexOf(needle)).split("\n").length;

describe("edit", () => {
  const at = SAMPLE.indexOf("world");

  test("on a CRLF file, positions and expect count a line break as one character", () => {
    const crlf = "a\r\nb\r\nc\r\n";
    const applied = apply(crlf, { op: "edit", changes: [{ from: 0, to: 3, insert: "X", expect: "a\r\nb" }] });
    expect(applied.document.text).toBe("X\nc\n");
    expect(() => apply(crlf, { op: "edit", changes: [{ from: 0, to: 4, insert: "X", expect: "a\r\nb" }] })).toThrow("one character");
  });

  test("replaces at the position when the text there is as expected, and undoes", () => {
    const op = { op: "edit", changes: [{ from: at, to: at + 5, insert: "there", expect: "world" }] };
    const applied = apply(SAMPLE, op);
    expect(applied.document.text).toContain("Hello there.");
    expect(applied.summary).toBe(`Edited line ${lineOfSample("world")}`);
    expect(applied.touched).toEqual([`line:${lineOfSample("world")}`]);
    expect(undo(SAMPLE, op)).toBe(SAMPLE);
  });

  test("lands after the text moved", () => {
    const change = { from: at, to: at + 5, insert: "there", expect: "world", prefix: SAMPLE.slice(at - ANCHOR_LENGTH, at), suffix: SAMPLE.slice(at + 5, at + 5 + ANCHOR_LENGTH) };
    const moved = SAMPLE.replace("function hello", "// added above\nfunction hello");
    const applied = apply(moved, { op: "edit", changes: [change] });
    expect(applied.document.text).toContain("Hello there.");
    expect(applied.document.text).toContain("// added above");
  });

  test("anchors an insertion by the text around it", () => {
    const change = { from: at - 1, to: at - 1, insert: ",", expect: "", prefix: "Hello", suffix: " world" };
    expect(apply(`// first\n${SAMPLE}`, { op: "edit", changes: [change] }).document.text).toContain("Hello, world.");
  });

  test("refuses when the text it changes is gone", () => {
    const op = { op: "edit", changes: [{ from: at, to: at + 5, insert: "there", expect: "world", prefix: "Hello " }] };
    expect(() => apply(SAMPLE.replace("Hello world", "Bye"), op)).toThrow(/no longer has “world”/);
  });

  test("makes several changes, with an inverse for all of them", () => {
    const second = SAMPLE.indexOf("Second");
    const op = { op: "edit", changes: [{ from: at, to: at + 5, insert: "there", expect: "world" }, { from: second, to: second + 6, insert: "Next", expect: "Second" }] };
    const applied = apply(SAMPLE, op);
    expect(applied.document.text).toContain("Hello there.");
    expect(applied.document.text).toContain("'Next line.'");
    expect(applied.summary).toBe(`Edited lines ${lineOfSample("world")} and ${lineOfSample("Second")}`);
    expect(applied.touched).toEqual([`line:${lineOfSample("world")}`, `line:${lineOfSample("Second")}`]);
    expect(undo(SAMPLE, op)).toBe(SAMPLE);
  });

  test("refuses overlapping changes", () => {
    const op = { op: "edit", changes: [{ from: at, to: at + 5, insert: "", expect: "world" }, { from: at + 3, to: at + 5, insert: "", expect: "ld" }] };
    expect(() => apply(SAMPLE, op)).toThrow(/overlap/);
  });

  test("refuses a change whose expect doesn't match its range", () => {
    expect(() => parseOperation({ op: "edit", changes: [{ from: 0, to: 3, insert: "", expect: "ab" }] })).toThrow(/expect is 2 characters/);
  });
});

describe("the agent's operations", () => {
  const cases: [string, Operation, string][] = [
    ["replace", { op: "replace", find: "Hello world", with: "Hi" }, "'Hi.'"],
    ["replace all", { op: "replace", find: "line", with: "row", all: true }, "Second row."],
    ["insert after", { op: "insert", after: "Hello world.", text: " More." }, "Hello world. More."],
    ["insert before", { op: "insert", before: "Second", text: "The " }, "The Second"],
    ["insert at start", { op: "insert", at: "start", text: "// top\n" }, "// top\nimport x"],
    ["insert at end", { op: "insert", at: "end", text: "// end\n" }, "line.';\n// end\n"],
    ["replace_lines", { op: "replace_lines", from: 3, to: 5, text: "function hello() {}" }, "function hello() {}\n\nexport"],
    ["replace_lines inserting", { op: "replace_lines", from: 3, to: 2, text: "// New." }, "// New.\nfunction hello"],
    ["set_text", { op: "set_text", text: SAMPLE.replace("world", "everyone") }, "Hello everyone."],
  ];
  for (const [name, op, expected] of cases) {
    test(`${name} changes the text, says what it did, and its inverse restores it`, () => {
      const applied = apply(SAMPLE, op);
      expect(applied.document.text).toContain(expected);
      expect(applied.summary.length).toBeGreaterThan(0);
      expect(applied.touched?.length).toBeGreaterThan(0);
      expect(applied.touched?.every((entry) => /^line:\d+$/.test(entry))).toBe(true);
      expect(undo(SAMPLE, op)).toBe(SAMPLE);
    });
  }

  test("summaries and touched lines", () => {
    expect(apply(SAMPLE, { op: "replace_lines", from: 3, to: 5, text: "a\nb" }).summary).toBe("Replaced lines 3–5");
    expect(apply(SAMPLE, { op: "replace_lines", from: 3, to: 5, text: "a\nb" }).touched).toEqual(["line:3", "line:4"]);
    expect(apply("a\nb\n", { op: "replace", find: "b", with: "" }).summary).toBe("Deleted “b” on line 2");
    expect(apply("a\nb\n", { op: "replace", find: "b", with: "c" }).summary).toBe("Replaced “b” with “c” on line 2");
  });

  test("touched is capped at 500 lines", () => {
    const applied = apply("x\n", { op: "set_text", text: "y\n".repeat(900) });
    expect(applied.touched).toHaveLength(500);
  });

  test("a change that changes nothing says so", () => {
    const applied = apply(SAMPLE, { op: "set_text", text: SAMPLE });
    expect(applied.summary).toBe("Nothing changed");
    expect(applied.touched).toEqual([]);
  });

  test("replace says where the text occurs when it isn't unique", () => {
    expect(() => apply(SAMPLE, { op: "replace", find: "e", with: "x" })).toThrow(/occurs \d+ times \(lines/);
  });

  test("replace refuses text that isn't there", () => {
    expect(() => apply(SAMPLE, { op: "replace", find: "nowhere", with: "x" })).toThrow(/isn't in the file/);
  });

  test("unknown operations list the ones there are", () => {
    expect(() => apply(SAMPLE, { op: "delete" })).toThrow(/replace_lines/);
  });

  test("replace_lines refuses lines outside the file", () => {
    expect(() => apply(SAMPLE, { op: "replace_lines", from: 40, to: 41, text: "" })).toThrow(/outside the file/);
  });

  test("the LaTeX insert places are refused", () => {
    expect(() => apply(SAMPLE, { op: "insert", at: "end_of_preamble", text: "x" })).toThrow(/"at" is one of start, end/);
    expect(() => apply(SAMPLE, { op: "insert", at: "end_of_body", text: "x" })).toThrow(/"at" is one of start, end/);
  });

  test("bad operations are refused with what would work", () => {
    expect(() => parseOperation(null)).toThrow(/"op"/);
    expect(() => parseOperation({ op: "replace", find: "", with: "x" })).toThrow(/find/);
    expect(() => parseOperation({ op: "insert", text: "x" })).toThrow(/exactly one of/);
    expect(() => parseOperation({ op: "replace_lines", from: "1", to: 2, text: "" })).toThrow(/whole line numbers/);
    expect(() => parseOperation({ op: "set_text" })).toThrow(/text/);
  });
});

describe("line breaks in the agent's text", () => {
  const crlf = (text: string): TextDocument => ({ text, eol: "\r\n", bom: false });
  const bytes = (document: TextDocument) => host.serialize(document);

  test("CRLF and CR in every text an operation carries become \\n", () => {
    expect(parseOperation({ op: "insert", text: "a\r\nb\rc", after: "x\r\ny", at: undefined })).toEqual({ op: "insert", text: "a\nb\nc", after: "x\ny", before: undefined, at: undefined });
    expect(parseOperation({ op: "insert", text: "a", before: "x\r\n" })).toMatchObject({ before: "x\n" });
    expect(parseOperation({ op: "replace", find: "a\r\nb", with: "c\rd" })).toMatchObject({ find: "a\nb", with: "c\nd" });
    expect(parseOperation({ op: "replace_lines", from: 1, to: 1, text: "a\r\nb" })).toMatchObject({ text: "a\nb" });
    expect(parseOperation({ op: "set_text", text: "a\r\nb\rc" })).toMatchObject({ text: "a\nb\nc" });
    expect(parseOperation({ op: "edit", changes: [{ from: 0, to: 1, insert: "x\r\n", expect: "a", prefix: "p\r\n", suffix: "\r\ns" }] })).toEqual({
      op: "edit",
      changes: [{ from: 0, to: 1, insert: "x\n", expect: "a", prefix: "p\n", suffix: "\ns" }],
    });
  });

  test("a CRLF file gets no \\r\\r\\n from the agent's CRLF text", () => {
    const applied = host.apply(crlf("a\nb\n"), { op: "replace", find: "a", with: "x\r\ny" }, you);
    expect(applied.document.text).toBe("x\ny\nb\n");
    expect(bytes(applied.document)).toBe("x\r\ny\r\nb\r\n");
    const matched = host.apply(crlf("a\nb\n"), { op: "replace", find: "a\r\nb", with: "z" }, you);
    expect(matched.document.text).toBe("z\n");
  });

  test("a lone CR in the agent's text becomes a line break", () => {
    expect(apply("a\n", { op: "insert", at: "end", text: "b\rc\n" }).document.text).toBe("a\nb\nc\n");
  });

  test("eol and bom survive every operation", () => {
    const document: TextDocument = { text: "a\nb\nc\n", eol: "\r\n", bom: true };
    const operations: unknown[] = [
      { op: "edit", changes: [{ from: 0, to: 1, insert: "x", expect: "a" }] },
      { op: "replace", find: "b", with: "y" },
      { op: "insert", at: "end", text: "d\n" },
      { op: "replace_lines", from: 1, to: 1, text: "z" },
      { op: "set_text", text: "new\n" },
    ];
    for (const operation of operations) {
      const applied = applyOperation(document, parseOperation(operation));
      expect(applied.document.eol).toBe("\r\n");
      expect(applied.document.bom).toBe(true);
      const undone = applyOperation(applied.document, parseOperation(applied.inverse));
      expect(undone.document).toEqual(document);
    }
  });

  test("a no-op returns the same document", () => {
    const document: TextDocument = { text: "a\n", eol: "\r\n", bom: true };
    expect(applyOperation(document, parseOperation({ op: "set_text", text: "a\n" })).document).toBe(document);
  });
});
