import { describe, expect, test } from "bun:test";
import host from "../host/host.ts";

const you = { kind: "you" } as const;

describe("the host module", () => {
  test("parse, apply and serialize keep the CRLF line breaks and the byte-order mark", () => {
    const raw = "\uFEFFone\r\ntwo\r\nthree\r\n";
    const parsed = host.parse(raw);
    const applied = host.apply(parsed, { op: "replace", find: "two", with: "2\r\n2b" }, you);
    expect(applied.document).toEqual({ text: "one\n2\n2b\nthree\n", eol: "\r\n", bom: true });
    expect(host.serialize(applied.document)).toBe("\uFEFFone\r\n2\r\n2b\r\nthree\r\n");
  });

  test("create gives an empty document", () => {
    expect(host.create?.()).toEqual({ text: "", eol: "\n", bom: false });
  });

  test("a refused operation throws a message", () => {
    expect(() => host.apply(host.parse("a\n"), { op: "nonsense" }, you)).toThrow('There is no operation "nonsense"');
  });

  test("parse refuses what core refuses", () => {
    expect(() => host.parse("a\0b")).toThrow("binary file");
  });

  test("describe lists the document", () => {
    expect(host.describe(host.parse("x\n"))).toContain("1| x");
  });

  test("has no tasks and no documentFor", () => {
    expect(host.tasks).toBeUndefined();
    expect(host.documentFor).toBeUndefined();
  });
});
