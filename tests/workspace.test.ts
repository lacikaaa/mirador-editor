import { expect, test } from "bun:test";
import {
  askPrompt, askRange, changedLineStarts, foldersAbove, isHiddenPath, parsePlaces, parseStringList, pushRecent, rememberPlace, treeOf,
} from "../core/workspace.ts";

test("only .git and node_modules are hidden; dotfiles show", () => {
  expect(isHiddenPath(".git/config")).toBe(true);
  expect(isHiddenPath("a/node_modules/b/index.js")).toBe(true);
  expect(isHiddenPath(".env")).toBe(false);
  expect(isHiddenPath(".github/workflows/ci.yml")).toBe(false);
  expect(isHiddenPath("src/.gitignore")).toBe(false);
});

test("treeOf nests folders, drops hidden paths", () => {
  const root = treeOf(["a.txt", "src/b.ts", "src/deep/c.ts", ".git/HEAD", "node_modules/x/y.js", ".env"]);
  expect(root.files.sort()).toEqual([".env", "a.txt"]);
  expect([...root.folders.keys()]).toEqual(["src"]);
  const src = root.folders.get("src")!;
  expect(src.files).toEqual(["src/b.ts"]);
  expect(src.folders.get("deep")!.files).toEqual(["src/deep/c.ts"]);
});

test("foldersAbove", () => {
  expect(foldersAbove("a/b/c.ts")).toEqual(["a", "a/b"]);
  expect(foldersAbove("c.ts")).toEqual([]);
});

test("parseStringList survives bad storage", () => {
  expect(parseStringList(null)).toEqual([]);
  expect(parseStringList("not json")).toEqual([]);
  expect(parseStringList('{"a":1}')).toEqual([]);
  expect(parseStringList('["a",1,"b",null]')).toEqual(["a", "b"]);
});

test("pushRecent puts the path first, without a repeat, up to eight", () => {
  expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
  const many = ["1", "2", "3", "4", "5", "6", "7", "8"];
  expect(pushRecent(many, "9")).toEqual(["9", "1", "2", "3", "4", "5", "6", "7"]);
});

test("rememberPlace replaces a file's place and drops the oldest past the cap", () => {
  let places = rememberPlace([], "a", { anchor: 1, head: 1, scroll: 0 });
  places = rememberPlace(places, "b", { anchor: 2, head: 2, scroll: 5 });
  places = rememberPlace(places, "a", { anchor: 3, head: 4, scroll: 9 });
  expect(places.map(([path]) => path)).toEqual(["b", "a"]);
  expect(places[1]![1]).toEqual({ anchor: 3, head: 4, scroll: 9 });
  let full: [string, { anchor: number; head: number; scroll: number }][] = [];
  for (let i = 0; i < 60; i++) full = rememberPlace(full, `f${i}`, { anchor: i, head: i, scroll: 0 });
  expect(full.length).toBe(50);
  expect(full[0]![0]).toBe("f10");
  expect(full.at(-1)![0]).toBe("f59");
});

test("parsePlaces drops malformed entries", () => {
  expect(parsePlaces(null)).toEqual([]);
  expect(parsePlaces("{")).toEqual([]);
  expect(parsePlaces('{"a":1}')).toEqual([]);
  const raw = JSON.stringify([["a", { anchor: 1, head: 2, scroll: 3 }], ["b", { anchor: -1, head: 0, scroll: 0 }], ["c", null], [1, {}], ["d", { anchor: "x" }], "e"]);
  expect(parsePlaces(raw)).toEqual([["a", { anchor: 1, head: 2, scroll: 3 }]]);
});

const text = "one\ntwo\nthree\nfour\n";

test("askRange: cursor line, single line, several lines, trailing newline", () => {
  expect(askRange(text, 5, 5).range).toBe("line 2");
  expect(askRange(text, 4, 7).range).toBe("line 2");
  expect(askRange(text, 4, 8).range).toBe("line 2");
  expect(askRange(text, 1, 10).range).toBe("lines 1–3");
  expect(askRange(text, 19, 19).range).toBe("line 5");
  expect(askRange("", 0, 0).range).toBe("line 1");
});

test("askPrompt quotes the selection", () => {
  expect(askPrompt("a.ts", text, 4, 7, "why?")).toBe("In a.ts line 2:\n\n```\ntwo\n```\n\nwhy?");
});

test("askPrompt omits an empty selection and a long one", () => {
  expect(askPrompt("a.ts", text, 5, 5, "why?")).toBe("In a.ts line 2:\n\nwhy?");
  const long = Array.from({ length: 81 }, (_, i) => `l${i}`).join("\n");
  expect(askPrompt("a.ts", long, 0, long.length, "why?")).toBe("In a.ts lines 1–81:\n\nwhy?");
  const ok = Array.from({ length: 80 }, (_, i) => `l${i}`).join("\n");
  expect(askPrompt("a.ts", ok, 0, ok.length, "why?")).toContain("```\nl0");
});

test("askPrompt uses a longer fence when the selection has backticks", () => {
  const code = "```js\nx\n```";
  expect(askPrompt("a.md", code, 0, code.length, "q")).toBe(`In a.md lines 1–3:\n\n\`\`\`\`\n${code}\n\`\`\`\`\n\nq`);
});

test("changedLineStarts marks the lines the ranges touch", () => {
  expect(changedLineStarts(text, [{ from: 5, to: 6 }, { from: 14, to: 18 }])).toEqual([4, 14]);
  expect(changedLineStarts(text, [])).toEqual([]);
  expect(changedLineStarts("a\nb", null)).toEqual([0, 2]);
  expect(changedLineStarts("", null)).toEqual([]);
});
