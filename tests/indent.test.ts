import { expect, test } from "bun:test";
import { detectIndent } from "../view/indent.ts";

test("tabs win when more indented lines start with a tab", () => {
  expect(detectIndent("a\n\tb\n\t\tc\n  d\n")).toEqual({ unit: "\t", tabSize: 4 });
});

test("two-space files", () => {
  expect(detectIndent("a:\n  b:\n    c: 1\n  d: 2\n")).toEqual({ unit: "  ", tabSize: 2 });
});

test("four-space files", () => {
  expect(detectIndent("def f():\n    if x:\n        y\n    z\n")).toEqual({ unit: "    ", tabSize: 4 });
});

test("no indentation defaults to two spaces", () => {
  expect(detectIndent("a\nb\n\nc")).toEqual({ unit: "  ", tabSize: 2 });
  expect(detectIndent("")).toEqual({ unit: "  ", tabSize: 2 });
});

test("a tie between tabs and spaces uses spaces", () => {
  expect(detectIndent("\ta\n    b\n")).toEqual({ unit: "    ", tabSize: 4 });
});

test("odd steps are ignored", () => {
  expect(detectIndent("a\n   b\n      c\n")).toEqual({ unit: "  ", tabSize: 2 });
});
