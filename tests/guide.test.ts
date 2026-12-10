import { expect, test } from "bun:test";
import { join } from "node:path";
import { OPERATIONS_HELP } from "../core/ops.ts";

const root = join(import.meta.dir, "..");

test("plugin.json names GUIDE.md as the guide, which Mirador needs API 32 or newer for", async () => {
  const manifest = await Bun.file(join(root, "plugin.json")).json();
  expect(manifest.guide).toBe("GUIDE.md");
  expect(manifest.api).toBeGreaterThanOrEqual(32);
});

test("GUIDE.md carries the operations exactly as describe gives them", async () => {
  const guide = await Bun.file(join(root, "GUIDE.md")).text();
  expect(guide).toContain(OPERATIONS_HELP);
});
