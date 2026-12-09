export type LanguageId =
  | "javascript" | "jsx" | "typescript" | "tsx" | "python" | "json" | "markdown" | "html" | "css" | "yaml" | "rust" | "go"
  | "java" | "sql" | "xml" | "cpp" | "shell" | "toml" | "dockerfile" | "properties" | "nginx" | "plain";

export interface Language {
  id: LanguageId;
  /** For the status bar. */
  name: string;
}

const NAMES: Record<LanguageId, string> = {
  javascript: "JavaScript",
  jsx: "JSX",
  typescript: "TypeScript",
  tsx: "TSX",
  python: "Python",
  json: "JSON",
  markdown: "Markdown",
  html: "HTML",
  css: "CSS",
  yaml: "YAML",
  rust: "Rust",
  go: "Go",
  java: "Java",
  sql: "SQL",
  xml: "XML",
  cpp: "C/C++",
  shell: "Shell",
  toml: "TOML",
  dockerfile: "Dockerfile",
  properties: "Properties",
  nginx: "Nginx",
  plain: "Plain text",
};

const BY_NAME: Record<string, LanguageId> = {
  dockerfile: "dockerfile",
  makefile: "plain",
  gnumakefile: "plain",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  "nginx.conf": "nginx",
};

const BY_EXTENSION: Record<string, LanguageId> = {
  js: "javascript", mjs: "javascript", cjs: "javascript",
  jsx: "jsx",
  ts: "typescript", mts: "typescript", cts: "typescript",
  tsx: "tsx",
  py: "python", pyi: "python",
  json: "json", jsonc: "json", json5: "json",
  md: "markdown", markdown: "markdown",
  html: "html", htm: "html",
  css: "css", scss: "css", less: "css",
  yml: "yaml", yaml: "yaml",
  rs: "rust",
  go: "go",
  java: "java",
  sql: "sql",
  xml: "xml", svg: "xml", xsl: "xml", plist: "xml",
  c: "cpp", h: "cpp", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp",
  sh: "shell", bash: "shell", zsh: "shell", fish: "shell",
  toml: "toml",
  properties: "properties", ini: "properties", cfg: "properties", conf: "properties", env: "properties",
  dockerfile: "dockerfile",
};

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
};

const language = (id: LanguageId): Language => ({ id, name: NAMES[id] });

/** The language a file is highlighted as: by its name first (Dockerfile, .bashrc), then by its extension. */
export function languageOf(path: string): Language {
  const name = baseName(path).toLowerCase();
  const byName = Object.hasOwn(BY_NAME, name) ? BY_NAME[name] : undefined;
  if (byName) return language(byName);
  const extension = extensionOf(name);
  const byExtension = Object.hasOwn(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : undefined;
  return language(byExtension ?? "plain");
}

const BINARY_EXTENSIONS = new Set(
  (
    "png jpg jpeg gif bmp ico icns webp avif tif tiff heic psd " +
    "mp3 wav flac ogg oga aac m4a opus aiff mid midi " +
    "mp4 m4v mov avi mkv webm wmv flv mpg mpeg " +
    "ttf otf woff woff2 eot " +
    "zip tar gz tgz bz2 xz zst 7z rar jar war lz lzma cab iso dmg deb rpm apk " +
    "pdf doc docx xls xlsx ppt pptx odt ods odp " +
    "exe dll so dylib a o obj bin class pyc pyo pyd wasm node " +
    "sqlite sqlite3 db mdb"
  ).split(" "),
);

/** Whether the extension says the file isn't text, so the file tree can grey it out rather than end in a refused open. */
export function isKnownBinary(path: string): boolean {
  return BINARY_EXTENSIONS.has(extensionOf(baseName(path).toLowerCase()));
}
