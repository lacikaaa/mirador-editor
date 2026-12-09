/** How a file is indented: the unit one level adds, and how wide a tab shows. */
export interface Indent {
  unit: string;
  tabSize: number;
}

const LINES_SAMPLED = 2000;

/**
 * Reads the indentation from the text: a tab when more indented lines start with a tab than with spaces; otherwise the
 * most common positive step in leading spaces between consecutive indented lines, 2 or 4 (2 when there is no evidence).
 */
export function detectIndent(text: string): Indent {
  let tabs = 0;
  let spaces = 0;
  const steps = new Map<number, number>();
  let previous = 0;
  for (const line of text.split("\n", LINES_SAMPLED)) {
    if (line.trim() === "") continue;
    const first = line[0];
    if (first === "\t") {
      tabs++;
      continue;
    }
    const width = line.length - line.trimStart().length;
    if (first === " ") spaces++;
    if (width > previous) steps.set(width - previous, (steps.get(width - previous) ?? 0) + 1);
    previous = width;
  }
  if (tabs > spaces) return { unit: "\t", tabSize: 4 };
  const count = (step: number) => steps.get(step) ?? 0;
  let best = 0;
  let bestCount = 0;
  for (const step of [2, 4]) {
    if (count(step) > bestCount) {
      best = step;
      bestCount = count(step);
    }
  }
  const size = best || 2;
  return { unit: " ".repeat(size), tabSize: size };
}
