// Takes the README's screenshots: the view around the e2e harness, in light and dark, with an agent edit flashing.
// Run `bun run build` first; writes docs/screenshots/*.png.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startHarness } from "../e2e/harness.ts";

const SAMPLE = `import { readFile } from "node:fs/promises";

/** A greeting for each name in the file, one per line. */
export async function greetAll(path: string): Promise<string[]> {
  const text = await readFile(path, "utf8");
  return text
    .split("\\n")
    .filter((name) => name.trim() !== "")
    .map((name) => greet(name.trim()));
}

export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}
`;

const out = join(import.meta.dir, "..", "docs", "screenshots");
await mkdir(out, { recursive: true });

const harness = await startHarness("src/greet.ts", SAMPLE);
await harness.addFile("README.md", "# Greeter\n");
await harness.addFile("package.json", '{ "name": "greeter", "type": "module" }\n');
await harness.addFile("src/names.txt", "Ada\nGrace\n");

const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 520 }, deviceScaleFactor: 2 });
    await page.goto(harness.url);
    await page.locator(".cm-content").waitFor({ timeout: 15_000 });
    await page.evaluate((value) => {
      document.documentElement.style.colorScheme = value;
    }, scheme);
    const src = page.locator('.file-row[data-path="src"]');
    if (await src.count()) {
      const current = page.locator('.file-row[data-path="src/greet.ts"]');
      if (!(await current.count())) await src.click();
    }
    await page.locator(".cm-line", { hasText: "return text" }).click();
    if (scheme === "dark") {
      // The agent's edit flashes where it lands.
      await harness.agentApply({ op: "replace", find: "  return `Hello, ${name}!`;", with: "  return `Hello, ${name}! Welcome back.`;" });
      await page.locator(".cm-line", { hasText: "Welcome back" }).waitFor({ timeout: 5000 });
      await Bun.sleep(150);
    }
    await page.screenshot({ path: join(out, `editor-${scheme}.png`) });
    await page.close();
  }
} finally {
  await browser.close();
  await harness.stop();
}
console.log(`screenshots in ${out}`);
