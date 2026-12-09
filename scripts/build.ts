// Copied from akanto/neo-manuscript v0.3.3 (f5a9b3cf), MIT, © 2026 Attila Kanto. Changes: dropped the katex and thesaurus plugins; the entry is view/main.ts.
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const repo = join(import.meta.dir, "..");

/**
 * Bundles the view entry into `<outdir>/view.js`: one ES module with its styles inside.
 *
 * Mirador loads the view from its assets origin into a sandboxed frame, whose origin is opaque, so WebKit hides the
 * message of every error the view throws ("A script on the page threw an error"). So view.js only holds the bundle as
 * text and runs it from a blob: URL the frame makes, which is the frame's own origin: its errors then say what they are.
 */
export async function buildView(outdir: string, entry = join(repo, "view", "main.ts")) {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    splitting: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new Error(`Building the view failed:\n${result.logs.join("\n")}`);
  if (result.outputs.length !== 1) throw new Error(`Expected one output file, got ${result.outputs.map((output) => output.path).join(", ")}`);
  const bundle = await result.outputs[0]!.text();
  const loader = `const code = ${JSON.stringify(bundle)};
import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
`;
  const path = join(outdir, "view.js");
  await Bun.write(path, loader);
  return { path, size: Buffer.byteLength(loader), gzipped: gzipSync(loader).length, bundleSize: Buffer.byteLength(bundle) };
}

if (import.meta.main) {
  const output = await buildView(join(repo, "dist"));
  console.log(`bundle (minified, before escaping): ${output.bundleSize} bytes`);
  console.log(`${output.path}: ${output.size} bytes, ${output.gzipped} bytes gzipped`);
}
