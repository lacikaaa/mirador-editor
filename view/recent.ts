// New code: the strip of recent files under the top bar.
import { nameOf } from "../core/workspace.ts";

/** Up to eight recent paths, the open one first; a click on one opens it. */
export class RecentStrip {
  readonly element = document.createElement("nav");

  constructor(private onOpen: (path: string) => void) {
    this.element.className = "recent";
    this.element.hidden = true;
  }

  show(paths: string[], current: string | null) {
    this.element.hidden = paths.length === 0;
    this.element.replaceChildren(
      ...paths.map((path) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = path === current ? "recent-file current" : "recent-file";
        chip.textContent = nameOf(path);
        chip.title = path;
        chip.dataset.path = path;
        if (path !== current) chip.addEventListener("click", () => this.onOpen(path));
        return chip;
      }),
    );
  }
}
