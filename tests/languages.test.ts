import { describe, expect, test } from "bun:test";
import { isKnownBinary, languageOf, type LanguageId } from "../core/languages.ts";

describe("languageOf", () => {
  test.each<[string, LanguageId]>([
    ["a.js", "javascript"], ["a.mjs", "javascript"], ["a.cjs", "javascript"],
    ["a.jsx", "jsx"],
    ["src/a.ts", "typescript"], ["a.mts", "typescript"], ["a.cts", "typescript"],
    ["a.tsx", "tsx"],
    ["a.py", "python"], ["a.pyi", "python"],
    ["a.json", "json"], ["a.jsonc", "json"], ["a.json5", "json"],
    ["README.md", "markdown"], ["a.markdown", "markdown"],
    ["a.html", "html"], ["a.htm", "html"],
    ["a.css", "css"], ["a.scss", "css"], ["a.less", "css"],
    ["a.yml", "yaml"], ["a.yaml", "yaml"],
    ["a.rs", "rust"], ["a.go", "go"], ["A.java", "java"], ["a.sql", "sql"],
    ["a.xml", "xml"], ["a.svg", "xml"], ["a.xsl", "xml"], ["a.plist", "xml"],
    ["a.c", "cpp"], ["a.h", "cpp"], ["a.cc", "cpp"], ["a.cpp", "cpp"], ["a.cxx", "cpp"], ["a.hpp", "cpp"], ["a.hh", "cpp"],
    ["a.sh", "shell"], ["a.bash", "shell"], ["a.zsh", "shell"], ["a.fish", "shell"],
    ["Cargo.toml", "toml"],
    ["a.properties", "properties"], ["a.ini", "properties"], ["a.cfg", "properties"], ["a.conf", "properties"], ["a.env", "properties"],
    ["Dockerfile", "dockerfile"], ["docker/Dockerfile", "dockerfile"],
    ["Makefile", "plain"],
    [".bashrc", "shell"], [".zshrc", "shell"], [".profile", "shell"], ["home/.bashrc", "shell"],
    ["nginx.conf", "nginx"], ["etc/nginx/nginx.conf", "nginx"],
    ["other.conf", "properties"],
    ["a.TS", "typescript"], ["A.PY", "python"],
    ["notes.txt", "plain"], ["LICENSE", "plain"], ["a.unknown", "plain"], ["", "plain"],
    ["dir.js/file", "plain"],
  ])("%s is %s", (path, id) => {
    expect(languageOf(path).id).toBe(id);
  });

  test("names are for the status bar", () => {
    expect(languageOf("a.ts").name).toBe("TypeScript");
    expect(languageOf("a.xyz")).toEqual({ id: "plain", name: "Plain text" });
  });
});

describe("isKnownBinary", () => {
  test.each(["a.png", "a.JPG", "a.mp3", "a.mp4", "a.woff2", "a.zip", "a.tar.gz", "a.pdf", "a.docx", "a.xlsx", "a.exe", "a.so", "a.wasm", "a.class", "a.jar", "a.sqlite", "a.db", "a.pyc", "dir/a.ico"])(
    "%s is binary",
    (path) => expect(isKnownBinary(path)).toBe(true),
  );

  test.each(["a.ts", "a.svg", "Makefile", "a.txt", "png", "dir.png/file", "a.md", ""])("%s is not", (path) => expect(isKnownBinary(path)).toBe(false));
});

test("names of Object's own properties are not languages", () => {
  for (const name of ["constructor", "x.constructor", "valueOf", "toString", "a.__proto__", "hasOwnProperty"]) {
    expect(languageOf(name)).toEqual({ id: "plain", name: "Plain text" });
  }
});
