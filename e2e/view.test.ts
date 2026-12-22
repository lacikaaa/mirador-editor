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
import { chromium, webkit, type Browser, type BrowserContext, type BrowserType, type Page } from "playwright-core";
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
  // CI names the browsers that must run (E2E_REQUIRE=chromium,webkit), so a missing one fails instead of skipping.
  const required = (process.env.E2E_REQUIRE ?? "").toLowerCase().split(",").includes(setup.name.toLowerCase());
  if (!browser && required) {
    test(`${setup.name} launches`, () => {
      throw new Error(`${setup.name} is required (E2E_REQUIRE) but ${built ? "did not launch" : "dist/view.js is missing"}`);
    });
  }

  describe.skipIf(!browser)(`the view in ${setup.name}`, () => {
    const open: Harness[] = [];
    const pages: Page[] = [];
    afterAll(async () => {
      await browser?.close();
      for (const harness of open) await harness.stop();
    });

    /** A fresh workspace and page showing `content` as `name`. */
    async function session(content = BASE, name = "notes.txt", context?: BrowserContext) {
      const harness = await startHarness(name, content);
      open.push(harness);
      const page = await (context ?? browser!).newPage({ viewport: { width: 900, height: 600 } });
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
      await expect(page.locator(".banner").textContent()).resolves.toBe("Read-only until the file reads again.");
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

    test("a file gone outside Mirador (PR #140's fileProblem) says how editing comes back", async () => {
      const { harness, page } = await session();
      harness.setProblem("notes.txt was deleted or moved outside Mirador.", "gone");
      await page.locator(".banner").waitFor({ state: "visible", timeout: 5000 });
      await expect(page.locator(".banner").textContent()).resolves.toBe("Read-only until the file is back, or opened again.");
      await expect(page.locator(".cm-content").getAttribute("contenteditable")).resolves.toBe("false");
      harness.setProblem(null);
      await page.locator(".banner").waitFor({ state: "hidden", timeout: 5000 });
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

    const changedLine = BASE.replace("beta line", "beta CHANGED");
    const marks = (page: Page) => page.locator(".cm-change-mark").count();
    const git = (head: string) => ({ head, tags: [] });

    test("the change gutter marks lines that differ from HEAD, and reads the baseline again only when HEAD moves", async () => {
      const { harness, page } = await session();
      harness.setGit(git("c1"), { c1: { "notes.txt": changedLine }, c2: { "notes.txt": BASE } });
      harness.gitMoved();
      await page.locator(".changes-menu").waitFor({ state: "visible", timeout: 5000 });
      await page.locator(".changes-menu").selectOption("HEAD");
      expect(await until(async () => (await marks(page)) === 1)).toBe(true);
      expect(harness.readsAt()).toEqual(["c1:notes.txt"]);
      harness.gitMoved();
      await Bun.sleep(1000);
      expect(harness.readsAt()).toEqual(["c1:notes.txt"]);
      expect(await marks(page)).toBe(1);
      harness.setGit(git("c2"), { c1: { "notes.txt": changedLine }, c2: { "notes.txt": BASE } });
      harness.gitMoved();
      expect(await until(() => harness.readsAt().includes("c2:notes.txt"))).toBe(true);
      expect(await until(async () => (await marks(page)) === 0)).toBe(true);
      expect(await until(async () => (await page.locator(".changes-note").textContent()) === "no changes")).toBe(true);
    }, 30_000);

    test("a failed baseline read clears the marks and shows why", async () => {
      const { harness, page } = await session();
      const files = { c1: { "notes.txt": changedLine }, c2: { "notes.txt": changedLine.replace("gamma line", "gamma 2") } };
      harness.setGit(git("c1"), files);
      harness.gitMoved();
      await page.locator(".changes-menu").waitFor({ state: "visible", timeout: 5000 });
      await page.locator(".changes-menu").selectOption("HEAD");
      expect(await until(async () => (await marks(page)) === 1)).toBe(true);
      harness.failReadsAt("c2");
      harness.setGit(git("c2"), files);
      harness.gitMoved();
      expect(await until(async () => (await marks(page)) === 0 && (await page.locator(".banner").textContent())!.includes("can't be read"))).toBe(true);
      await expect(page.locator(".changes-note").textContent()).resolves.toBe("");
      const reads = harness.readsAt().filter((read) => read === "c2:notes.txt").length;
      harness.failReadsAt(null);
      harness.gitMoved();
      expect(await until(() => harness.readsAt().filter((read) => read === "c2:notes.txt").length > reads)).toBe(true);
      expect(await until(async () => (await marks(page)) === 2)).toBe(true);
    }, 30_000);

    test("two tabs keep each other's open folders", async () => {
      const context = await browser!.newContext({ viewport: { width: 900, height: 600 } });
      try {
        const { harness, page: first } = await session(BASE, "notes.txt", context);
        await harness.addFile("a/inner.txt", "inner\n");
        await harness.addFile("b/other.txt", "other\n");
        const rowA = '.file-row[data-path="a"]';
        const rowB = '.file-row[data-path="b"]';
        await first.locator(rowB).waitFor({ timeout: 5000 });
        const second = await context.newPage();
        pages.push(second);
        await second.goto(harness.url);
        await second.locator(rowB).waitFor({ timeout: 15_000 });
        await first.locator(rowA).click();
        await second.locator(rowB).click();
        const third = await context.newPage();
        pages.push(third);
        await third.goto(harness.url);
        await third.locator(rowA).waitFor({ timeout: 15_000 });
        await third.locator('.file-row[data-path="a/inner.txt"]').waitFor({ timeout: 5000 });
        await third.locator('.file-row[data-path="b/other.txt"]').waitFor({ timeout: 5000 });
        const stored = JSON.parse((await third.evaluate(() => localStorage.getItem("harness:editor:tree"))) ?? "[]") as string[];
        expect(stored.sort()).toEqual(["a", "b"]);
      } finally {
        await context.close();
      }
    }, 30_000);

    test("the app tab's undo (Mirador 0.19) takes the agent's change back in the editor, keeping unsent typing", async () => {
      const { harness, page } = await session();
      await harness.agentApply({ op: "replace", find: "gamma line", with: "gamma line by agent" });
      await page.locator(".cm-line", { hasText: "gamma line by agent" }).waitFor({ timeout: 5000 });
      await endOfFirstLine(page);
      await page.keyboard.type(" mine", { delay: 20 });
      await harness.undo();
      expect(await until(async () => !(await page.locator(".cm-content").innerText()).includes("by agent"), 5000)).toBe(true);
      await expect(page.locator(".cm-content").innerText()).resolves.toContain("alpha line mine");
      await page.keyboard.press(`${setup.mod}+S`);
      expect(await until(async () => (await harness.text()) === BASE.replace("alpha line", "alpha line mine"), 5000)).toBe(true);
      expect(harness.ops()).toHaveLength(1);
    }, 30_000);

    test("Ask agent with a bare cursor names its line", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.locator(".topbar .ask-button").click();
      await page.locator(".topbar .ask-input").fill("what does this do?");
      await page.locator(".topbar .ask-input").press("Enter");
      expect(await until(() => harness.prompts().length === 1, 3000)).toBe(true);
      expect(harness.prompts()[0]).toBe("On line 1: what does this do?");
    }, 30_000);

    test("a selection is reported to Mirador (mirador.select), and a bare cursor clears it", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.press("Shift+Home");
      expect(await until(() => harness.selections().at(-1) === "Line 1:\nalpha line", 3000)).toBe(true);
      await page.keyboard.press("End");
      expect(await until(() => harness.selections().at(-1) === null, 3000)).toBe(true);
    }, 30_000);

    test("Ask agent with a selection sends the question alone, after reporting the selection Mirador quotes", async () => {
      const { harness, page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.press("Shift+Home");
      await page.locator(".topbar .ask-button").click();
      await page.locator(".topbar .ask-input").fill("what is this?");
      await page.locator(".topbar .ask-input").press("Enter");
      expect(await until(() => harness.prompts().length === 1, 3000)).toBe(true);
      expect(harness.prompts()[0]).toBe("what is this?");
      expect(await until(() => harness.selections().at(-1) === "Line 1:\nalpha line", 3000)).toBe(true);
    }, 30_000);

    /** Selects the first line with the keyboard, leaving the pointer alone. */
    const selectFirstLine = async (page: Page) => {
      await endOfFirstLine(page);
      await page.keyboard.press("Shift+Home");
    };

    test("the selection bar shows once a keyboard selection has stayed, and goes when it is cleared", async () => {
      const { page } = await session();
      await selectFirstLine(page);
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await expect(page.locator(".selection-bar button").allTextContents()).resolves.toEqual(["Ask agent", "Copy reference", "Copy text"]);
      await page.keyboard.press("End");
      expect(await until(async () => (await page.locator(".selection-bar").count()) === 0, 3000)).toBe(true);
    }, 30_000);

    test("the selection bar shows after the mouse is released, not while it drags", async () => {
      const { page } = await session();
      const line = (await page.locator(".cm-line", { hasText: "beta line" }).boundingBox())!;
      await page.mouse.move(line.x + 5, line.y + 5);
      await page.mouse.down();
      await page.mouse.move(line.x + 60, line.y + 5, { steps: 5 });
      // Longer than the keyboard's wait: it is the held button that keeps the bar away.
      await Bun.sleep(700);
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await page.mouse.up();
      await page.locator(".selection-bar").waitFor({ timeout: 1000 });
    }, 30_000);

    test("a pointer let go outside the editor still shows the bar", async () => {
      const { page } = await session();
      const line = (await page.locator(".cm-line", { hasText: "beta line" }).boundingBox())!;
      await page.mouse.move(line.x + 5, line.y + 5);
      await page.mouse.down();
      await page.mouse.move(line.x + 60, line.y + 5, { steps: 5 });
      await page.mouse.move(line.x + 60, 590, { steps: 5 });
      await page.mouse.up();
      await page.locator(".selection-bar").waitFor({ timeout: 1000 });
    }, 30_000);

    test("Escape hides the bar and only then", async () => {
      const { page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.keyboard.press("Escape");
      expect(await page.locator(".selection-bar").count()).toBe(0);
      // The selection stays.
      await expect(page.locator(".cursor").textContent()).resolves.toBe("Ln 1, Col 1");
      expect(await page.evaluate(() => document.querySelectorAll(".cm-selectionBackground").length)).toBeGreaterThan(0);
      // Once the bar is gone, Escape is the editor's again: in vim it leaves visual mode and collapses the selection.
      await page.locator(".statusbar .vim").click();
      await page.locator(".cm-line", { hasText: "beta line" }).click();
      await page.keyboard.press("0");
      await page.keyboard.press("v");
      await page.keyboard.press("l");
      await page.keyboard.press("l");
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.keyboard.press("Escape");
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await page.keyboard.press("Escape");
      expect(await until(async () => (await page.evaluate(() => document.querySelectorAll(".cm-selectionBackground").length)) === 0, 3000)).toBe(true);
    }, 30_000);

    test("Ask agent in the bar opens the question there; Enter sends it with the selection", async () => {
      const { harness, page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
      const input = page.locator(".selection-bar .ask-input");
      await expect(input.evaluate((node) => node === document.activeElement)).resolves.toBe(true);
      await input.fill("what is this?");
      await input.press("Enter");
      expect(await until(() => harness.prompts().length === 1, 3000)).toBe(true);
      expect(harness.prompts()[0]).toBe("what is this?");
      expect(await until(() => harness.selections().at(-1) === "Line 1:\nalpha line", 3000)).toBe(true);
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await expect(page.evaluate(() => document.activeElement?.className.includes("cm-content"))).resolves.toBe(true);
    }, 30_000);

    test("Escape in the bar's question closes it and gives the editor its focus back", async () => {
      const { harness, page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
      await page.locator(".selection-bar .ask-input").press("Escape");
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await expect(page.evaluate(() => document.activeElement?.className.includes("cm-content"))).resolves.toBe(true);
      expect(harness.prompts()).toEqual([]);
    }, 30_000);

    test("the question typed in the bar survives the agent's edit", async () => {
      const { harness, page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
      await page.locator(".selection-bar .ask-input").fill("half a question");
      await harness.agentApply({ op: "replace", find: "delta line", with: "xdelta line" });
      expect(await until(async () => (await page.locator(".cm-content").innerText()).includes("xdelta"), 5000)).toBe(true);
      await expect(page.locator(".selection-bar .ask-input").inputValue()).resolves.toBe("half a question");
    }, 30_000);

    const NUMBERED = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
    /** Selects lines 10 to 12 of NUMBERED with the keyboard. */
    const selectLines10to12 = async (page: Page) => {
      await page.locator(".cm-line", { hasText: /^line 1$/ }).click();
      for (let step = 0; step < 9; step++) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Home");
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+End");
    };
    /** The agent puts five lines above the selection, which moves it to lines 15 to 17. */
    const insertAbove = async (harness: Harness, page: Page) => {
      await harness.agentApply({ op: "replace", find: "line 1\nline 2\n", with: "new a\nnew b\nnew c\nnew d\nnew e\nline 1\nline 2\n" });
      expect(await until(async () => (await page.locator(".cm-content").innerText()).includes("new e"), 5000)).toBe(true);
    };

    for (const where of ["selection bar", "top bar"] as const) {
      test(`a question asked from the ${where} is about the selection's current lines after the agent edited above it`, async () => {
        const { harness, page } = await session(NUMBERED);
        await selectLines10to12(page);
        let input;
        if (where === "selection bar") {
          await page.locator(".selection-bar").waitFor({ timeout: 3000 });
          await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
          input = page.locator(".selection-bar .ask-input");
        } else {
          await page.locator(".topbar .ask-button").click();
          input = page.locator(".topbar .ask-input");
        }
        await input.fill("what is this?");
        await insertAbove(harness, page);
        await input.press("Enter");
        expect(await until(() => harness.prompts().length === 1, 3000)).toBe(true);
        expect(harness.prompts()[0]).toBe("what is this?");
        // At once, not after the 200 ms report timer: what Mirador quotes above the question is the moved selection.
        expect(harness.selections().at(-1)).toBe("Lines 15\u201317:\nline 10\nline 11\nline 12");
      }, 30_000);
    }

    test("a right-button press with no release does not keep the bar from a keyboard selection", async () => {
      const { page } = await session();
      await endOfFirstLine(page);
      // After the click that places the cursor, whose release would clear a drag.
      await page.locator(".cm-line", { hasText: "beta line" }).dispatchEvent("pointerdown", { button: 2, bubbles: true });
      await page.keyboard.press("Shift+Home");
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
    }, 30_000);

    test("a pointer drag that ends in pointercancel shows the bar", async () => {
      const { page } = await session();
      const line = (await page.locator(".cm-line", { hasText: "beta line" }).boundingBox())!;
      await page.mouse.move(line.x + 5, line.y + 5);
      await page.mouse.down();
      await page.mouse.move(line.x + 60, line.y + 5, { steps: 5 });
      await Bun.sleep(700);
      expect(await page.locator(".selection-bar").count()).toBe(0);
      await page.evaluate(() => document.dispatchEvent(new Event("pointercancel")));
      await page.locator(".selection-bar").waitFor({ timeout: 1000 });
    }, 30_000);

    test("focus in the bar's question box goes back to the editor when the agent's edit removes the selection", async () => {
      const { harness, page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
      await page.locator(".selection-bar .ask-input").type("half");
      await harness.agentApply({ op: "replace", find: "alpha line", with: "" });
      expect(await until(async () => (await page.locator(".selection-bar").count()) === 0, 5000)).toBe(true);
      await expect(page.evaluate(() => !!document.activeElement?.closest(".cm-content"))).resolves.toBe(true);
    }, 30_000);

    test("Ask agent opened right after Copy reference keeps the bar and the typed question past the Copied wait", async () => {
      const { page } = await session();
      await captureCopies(page, "async");
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Copy reference" }).click();
      await page.locator(".selection-bar button", { hasText: "Ask agent" }).click();
      await page.locator(".selection-bar .ask-input").type("still here");
      await Bun.sleep(1200);
      expect(await page.locator(".selection-bar").count()).toBe(1);
      await expect(page.locator(".selection-bar .ask-input").inputValue()).resolves.toBe("still here");
    }, 30_000);

    test("the top bar's question box is empty again after Escape and Ask", async () => {
      const { page } = await session();
      await page.locator(".topbar .ask-button").click();
      await page.locator(".topbar .ask-input").fill("half");
      await page.locator(".topbar .ask-input").press("Escape");
      await page.locator(".topbar .ask-button").click();
      await expect(page.locator(".topbar .ask-input").inputValue()).resolves.toBe("");
    }, 30_000);

    /** Records what the page copies: through the async clipboard, or (with it gone, as in Mirador's frame) through a copy command. */
    const captureCopies = (page: Page, how: "async" | "command" | "rejected") =>
      page.evaluate((mode) => {
        const copied: string[] = [];
        (window as unknown as { copied: string[] }).copied = copied;
        if (mode === "async") {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
        } else if (mode === "rejected") {
          // Mirador's frame: the async clipboard is there but refuses, so the copy command is the way.
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } });
          document.addEventListener("copy", () => copied.push((document.activeElement as HTMLTextAreaElement).value));
        } else {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
          document.addEventListener("copy", () => copied.push((document.activeElement as HTMLTextAreaElement).value));
        }
      }, how);

    for (const how of ["async", "command", "rejected"] as const) {
      test(`Copy reference and Copy text put the reference and the text on the clipboard (${how})`, async () => {
        const { page } = await session(BASE, "docs/notes.txt");
        await captureCopies(page, how);
        await endOfFirstLine(page);
        await page.keyboard.press("Shift+ArrowDown");
        await page.keyboard.press("Shift+ArrowDown");
        await page.locator(".selection-bar").waitFor({ timeout: 3000 });
        await page.locator(".selection-bar button", { hasText: "Copy reference" }).click();
        await expect(page.locator(".selection-bar button", { hasText: "Copied" }).count()).resolves.toBe(1);
        expect(await until(async () => (await page.locator(".selection-bar").count()) === 0, 3000)).toBe(true);
        expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual(["docs/notes.txt#L1-3"]);
        // Back to the editor, where the selection is still there.
        await expect(page.evaluate(() => document.activeElement?.className.includes("cm-content"))).resolves.toBe(true);
        await page.keyboard.press("Shift+ArrowUp");
        await page.keyboard.press("Shift+ArrowDown");
        await page.locator(".selection-bar").waitFor({ timeout: 3000 });
        await page.locator(".selection-bar button", { hasText: "Copy text" }).click();
        expect(await until(async () => (await page.locator(".selection-bar").count()) === 0, 3000)).toBe(true);
        expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied.at(-1))).toBe("\nbeta line\ngamma line");
      }, 30_000);
    }

    test("a failed copy says so", async () => {
      const { page } = await session();
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("no")) } });
        document.execCommand = () => false;
      });
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await page.locator(".selection-bar button", { hasText: "Copy text" }).click();
      await page.locator(".banner", { hasText: "couldn't be copied" }).waitFor({ timeout: 3000 });
      expect(await page.locator(".selection-bar").count()).toBe(1);
    }, 30_000);

    test("the bar stays when the agent edits elsewhere", async () => {
      const { harness, page } = await session();
      await selectFirstLine(page);
      await page.locator(".selection-bar").waitFor({ timeout: 3000 });
      await harness.agentApply({ op: "replace", find: "delta line", with: "delta line end" });
      expect(await until(async () => (await page.locator(".cm-content").innerText()).includes("delta line end"), 5000)).toBe(true);
      expect(await page.locator(".selection-bar").count()).toBe(1);
    }, 30_000);

    test("the recent strip shows Mirador's recent files, the open one first", async () => {
      const { harness, page } = await session();
      await harness.addFile("other.txt", "other\n");
      const row = page.locator('.file-row[data-path="other.txt"]');
      await row.waitFor({ timeout: 5000 });
      await row.click();
      await page.locator(".topbar .file", { hasText: "other.txt" }).waitFor({ timeout: 10_000 });
      expect(await until(async () => (await page.locator(".recent-file").allTextContents()).join(",") === "other.txt,notes.txt", 3000)).toBe(true);
      await expect(page.locator(".recent-file.current").textContent()).resolves.toBe("other.txt");
    }, 30_000);

    test("a selection stays visible on the cursor's line (the active line is see-through)", async () => {
      const { page } = await session();
      await endOfFirstLine(page);
      await page.keyboard.press("Shift+ArrowDown");
      const active = await page.locator(".cm-activeLine").evaluate((node) => getComputedStyle(node).backgroundColor);
      const alpha = Number(/rgba?\(([^)]+)\)/.exec(active)?.[1]?.split(",")[3] ?? "1");
      expect(alpha).toBeLessThan(0.2);
      // The selection layer is drawn on the next frame.
      expect(await until(async () => (await page.locator(".cm-selectionBackground").count()) > 0, 3000)).toBe(true);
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
