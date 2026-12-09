/**
 * The view in a real browser around the harness's stand-in for Mirador: typing is sent as one `edit` after 1.5 s idle,
 * Ctrl+S sends at once, outside edits merge with unsent typing, a problem makes the editor read-only, the theme follows
 * the color scheme, and a CRLF+BOM file keeps both on disk. Runs in Chromium and WebKit; a browser that can't launch is
 * skipped.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright-core";
import { startHarness, type Harness } from "./harness.ts";

const repo = join(import.meta.dir, "..");
const built = existsSync(join(repo, "dist", "view.js"));
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");

/** An installed browser whose revision may differ from the one playwright-core expects: the newest match under the cache. */
function installed(prefix: string, ...path: string[]): string | undefined {
  if (!existsSync(cache)) return undefined;
  const folders = readdirSync(cache).filter((name) => name.startsWith(`${prefix}-`)).sort((a, b) => Number(b.slice(prefix.length + 1)) - Number(a.slice(prefix.length + 1)));
  return folders.map((name) => join(cache, name, ...path)).find((candidate) => existsSync(candidate));
}

/** Launches with playwright's own revision, else any installed one; null when none starts. */
async function launch(type: BrowserType, fallbacks: (string | undefined)[]): Promise<Browser | null> {
  const attempts: (string | undefined)[] = [undefined, ...fallbacks];
  for (const executablePath of attempts) {
    try {
      return await type.launch(executablePath ? { executablePath } : {});
    } catch {
      // try the next
    }
  }
  return null;
}

const browsers: { name: string; launch: () => Promise<Browser | null>; mod: string }[] = [
  {
    name: "Chromium",
    launch: () =>
      launch(chromium, [installed("chromium", "chrome-linux64", "chrome"), installed("chromium_headless_shell", "chrome-headless-shell-linux64", "chrome-headless-shell")]),
    mod: "Control",
  },
  { name: "WebKit", launch: () => launch(webkit, [installed("webkit", "pw_run.sh")]), mod: "Control" },
];

const BASE = "alpha line\nbeta line\ngamma line\ndelta line\n";

for (const setup of browsers) {
  const browser = built ? await setup.launch() : null;
  if (!browser) console.warn(`e2e: ${setup.name} skipped (${built ? "it did not launch" : "run bun run build first"})`);

  describe.skipIf(!browser)(`the view in ${setup.name}`, () => {
    const open: Harness[] = [];
    const pages: Page[] = [];
    afterAll(async () => {
      await browser?.close();
      for (const harness of open) await harness.stop();
    });

    /** A fresh workspace and page showing `content` as `name`. */
    async function session(content = BASE, name = "notes.txt") {
      const harness = await startHarness(name, content);
      open.push(harness);
      const page = await browser!.newPage({ viewport: { width: 900, height: 600 } });
      pages.push(page);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(harness.url);
      await page.locator(".cm-content").waitFor({ timeout: 15_000 });
      return { harness, page, errors };
    }
    const until = async (check: () => boolean | Promise<boolean>, within = 5000) => {
      for (const started = Date.now(); Date.now() - started < within; await Bun.sleep(50)) if (await check()) return true;
      return false;
    };
    const endOfFirstLine = async (page: Page) => {
      await page.locator(".cm-line", { hasText: "alpha line" }).click();
      await page.keyboard.press("Home");
      await page.keyboard.press("End");
    };

    test("shows the file's text and name", async () => {
      const { page, errors } = await session();
      await expect(page.locator(".cm-content").innerText()).resolves.toContain("gamma line");
      await expect(page.locator(".topbar .file").textContent()).resolves.toBe("notes.txt");
      expect(errors).toEqual([]);
    }, 30_000);

    test("typing is sent as one edit only after about 1.5 s idle, and the file changes", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      const typedAt = Date.now();
      await page.keyboard.type(" typed", { delay: 30 });
      await Bun.sleep(600);
      expect(harness.ops()).toHaveLength(0);
      expect(await harness.text()).toBe(BASE);
      await expect(page.locator(".save").textContent()).resolves.toBe("Unsaved");
      expect(await until(() => harness.ops().length > 0, 4000)).toBe(true);
      expect(Date.now() - typedAt).toBeGreaterThan(1400);
      await Bun.sleep(300);
      expect(harness.ops()).toHaveLength(1);
      expect((harness.ops()[0] as { op: string }).op).toBe("edit");
      expect(await harness.text()).toBe(BASE.replace("alpha line", "alpha line typed"));
      expect(await until(async () => (await page.locator(".save").textContent()) === "Saved")).toBe(true);
    }, 30_000);

    test(`${setup.mod}+S sends at once`, async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.type("!", { delay: 20 });
      await page.keyboard.press(`${setup.mod}+s`);
      expect(await until(() => harness.ops().length === 1, 1000)).toBe(true);
      expect(await until(async () => (await harness.text()).startsWith("alpha line!"), 1000)).toBe(true);
    }, 30_000);

    test("an outside edit elsewhere merges while typing is pending, and both survive on disk", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.type(" mine", { delay: 20 });
      expect(harness.ops()).toHaveLength(0);
      await harness.outsideEdit(BASE.replace("delta line", "delta line theirs"));
      // The state reaches the page by long poll, so wait for it rather than read once.
      expect(await until(async () => (await page.locator(".cm-content").innerText()).includes("delta line theirs"), 3000)).toBe(true);
      await expect(page.locator(".cm-content").innerText()).resolves.toContain("alpha line mine");
      expect(await until(async () => (await harness.text()).includes("alpha line mine"), 5000)).toBe(true);
      const text = await harness.text();
      expect(text).toContain("delta line theirs");
      expect(text).toBe("alpha line mine\nbeta line\ngamma line\ndelta line theirs\n");
    }, 30_000);

    test("a problem shows the banner and makes the editor read-only; clearing it restores editing", async () => {
      const { harness, page } = await session();
      harness.setProblem("bad syntax");
      await page.locator(".banner").waitFor({ state: "visible", timeout: 5000 });
      await expect(page.locator(".banner").textContent()).resolves.toContain("bad syntax");
      await expect(page.locator(".cm-content").getAttribute("contenteditable")).resolves.toBe("false");
      await page.locator(".cm-content").click();
      await page.keyboard.type("blocked", { delay: 10 });
      await Bun.sleep(1900);
      expect(harness.ops()).toHaveLength(0);
      expect(await harness.text()).toBe(BASE);

      harness.setProblem(null);
      await page.locator(".banner").waitFor({ state: "hidden", timeout: 5000 });
      await expect(page.locator(".cm-content").getAttribute("contenteditable")).resolves.toBe("true");
      await endOfFirstLine(page);
      await page.keyboard.type("!", { delay: 20 });
      await page.keyboard.press(`${setup.mod}+s`);
      expect(await until(async () => (await harness.text()).startsWith("alpha line!"))).toBe(true);
    }, 30_000);

    test("typing pending when a problem arrives waits, and goes out once the problem clears", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.type(" kept", { delay: 20 });
      harness.setProblem("bad syntax");
      await page.locator(".banner").waitFor({ state: "visible", timeout: 5000 });
      await Bun.sleep(2000);
      expect(harness.ops()).toHaveLength(0);
      harness.setProblem(null);
      await page.locator(".banner").waitFor({ state: "hidden", timeout: 5000 });
      expect(await until(async () => (await harness.text()).startsWith("alpha line kept"), 5000)).toBe(true);
      await expect(page.locator(".cm-content").innerText()).resolves.toContain("alpha line kept");
    }, 30_000);

    test("opening another file while an edit is still being applied waits for it, so the edit stays on its own file", async () => {
      const { harness, page } = await session();
      const other = "other line one\nother line two\n";
      await harness.addFile("other.txt", other);
      const row = page.locator('.file-row[data-path="other.txt"]');
      await row.waitFor({ timeout: 5000 });
      harness.setApplyDelay(2500);
      await endOfFirstLine(page);
      await page.keyboard.type(" slow", { delay: 20 });
      await page.keyboard.press(`${setup.mod}+S`);
      expect(await until(() => harness.ops().length === 1, 3000)).toBe(true);
      await row.click();
      await page.locator(".topbar .file", { hasText: "other.txt" }).waitFor({ timeout: 10_000 });
      expect(harness.appliedTo()).toEqual(["notes.txt"]);
      expect(await harness.text()).toBe(other);
      expect(await Bun.file(join(harness.folder, "notes.txt")).text()).toStartWith("alpha line slow");
      await expect(page.locator(".cm-content").innerText()).resolves.toContain("other line one");
    }, 30_000);

    test("Ask agent sends the question with the lines it is about", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.locator("button", { hasText: "Ask agent" }).click();
      await page.locator(".ask-input").fill("what does this do?");
      await page.locator(".ask-input").press("Enter");
      expect(await until(() => harness.prompts().length === 1, 3000)).toBe(true);
      const [prompt] = harness.prompts();
      expect(prompt).toContain("line 1");
      expect(prompt).toContain("what does this do?");
    }, 30_000);

    test("the color scheme changes the editor background", async () => {
      const { page } = await session();
      const background = () => page.locator(".cm-editor").evaluate((node) => getComputedStyle(node).backgroundColor);
      await page.evaluate(() => { document.documentElement.style.colorScheme = "light"; });
      const light = await background();
      await page.evaluate(() => { document.documentElement.style.colorScheme = "dark"; });
      const dark = await background();
      expect(light).not.toBe(dark);
      expect(light).toBe("rgb(255, 255, 255)");
      expect(dark).toBe("rgb(23, 24, 27)");
    }, 30_000);

    test("a CRLF file with a BOM keeps both on disk after an edit", async () => {
      const raw = "﻿one\r\ntwo\r\nthree\r\n";
      const { harness, page } = await session(raw, "windows.txt");
      await expect(page.locator(".eol").textContent()).resolves.toBe("CRLF");
      await expect(page.locator(".bom").textContent()).resolves.toBe("BOM");
      await page.locator(".cm-line", { hasText: "two" }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" and more", { delay: 20 });
      await page.keyboard.press(`${setup.mod}+s`);
      expect(await until(async () => (await harness.raw()).includes("and more"))).toBe(true);
      expect(await harness.raw()).toBe("﻿one\r\ntwo and more\r\nthree\r\n");
    }, 30_000);
  });
}
