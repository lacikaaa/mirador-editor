// New code: the small toolbar next to a non-empty selection, as a CodeMirror tooltip. What the bar holds is the caller's.
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, ViewPlugin, type Tooltip, type TooltipView, type ViewUpdate } from "@codemirror/view";

/** What a bar is made of; the tooltip puts `dom` next to the selection and calls the rest as the bar comes and goes. */
export interface SelectionBarContent {
  dom: HTMLElement;
  /** The bar is in the page. */
  mount?(): void;
  /** The bar is going away. */
  destroy?(): void;
}

/** How long a keyboard selection must stay as it is before the bar shows. */
export const SETTLE_MS = 400;

const showBar = StateEffect.define<boolean>();

/**
 * Whether the bar is wanted. A selection set by anything but the show effect hides it until the selection settles
 * again. A change to the document that doesn't set the selection (the agent's edit) leaves it alone, so a question
 * being typed in the bar isn't lost.
 */
const wanted = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    if (transaction.selection) value = false;
    for (const effect of transaction.effects) if (effect.is(showBar)) value = effect.value;
    return value && !transaction.state.selection.main.empty;
  },
});

/** Hides the bar; the selection stays. */
export function hideSelectionBar(view: EditorView) {
  if (view.state.field(wanted, false)) view.dispatch({ effects: showBar.of(false) });
}

/**
 * Decides when the bar shows. Not while the pointer drags a selection; after the pointer is released (anywhere in the
 * page), and for keyboard selections once they have stayed for SETTLE_MS.
 */
const timing = ViewPlugin.fromClass(
  class {
    private dragging = false;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private view: EditorView) {
      view.dom.addEventListener("pointerdown", this.down);
      // The pointer may be let go outside the editor.
      view.dom.ownerDocument.addEventListener("pointerup", this.up);
      view.dom.ownerDocument.addEventListener("pointercancel", this.cancel);
    }

    update(update: ViewUpdate) {
      if (!update.transactions.some((transaction) => transaction.selection)) return;
      this.clear();
      if (!this.dragging && !update.state.selection.main.empty) this.later(SETTLE_MS);
    }

    destroy() {
      this.clear();
      this.view.dom.removeEventListener("pointerdown", this.down);
      this.view.dom.ownerDocument.removeEventListener("pointerup", this.up);
      this.view.dom.ownerDocument.removeEventListener("pointercancel", this.cancel);
    }

    private down = (event: PointerEvent) => {
      // A drag in the text or the gutters selects; the bar's own buttons and the scrollbars don't. Only the main button
      // drags: after a right click the page often gets no pointerup (the context menu takes it), which would leave
      // `dragging` set and keep the bar from keyboard selections.
      if (event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(".cm-content, .cm-gutters")) {
        this.dragging = true;
        this.clear();
      }
    };

    private up = () => {
      if (!this.dragging) return;
      this.dragging = false;
      // After CodeMirror has finished its own mouseup.
      this.clear();
      this.later(0);
    };

    // A touch selection can end in pointercancel instead of pointerup; it shows the bar just the same.
    private cancel = () => this.up();

    private later(ms: number) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.view.state.selection.main.empty) this.view.dispatch({ effects: showBar.of(true) });
      }, ms);
    }

    private clear() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    }
  },
);

/** The bar for a selection, from `create`, which is called each time the bar appears. */
export function selectionBar(create: (view: EditorView) => SelectionBarContent): Extension {
  // One function for as long as the editor lives, so the tooltip is kept (with its typed question) as the selection moves.
  const make = (view: EditorView): TooltipView => {
    const { dom, mount, destroy } = create(view);
    return { dom, mount: mount && (() => mount()), destroy };
  };
  return [
    wanted,
    timing,
    // Ahead of vim and the rest: Escape is only taken while the bar is up.
    Prec.highest(
      keymap.of([
        {
          key: "Escape",
          run(view) {
            if (!view.state.field(wanted)) return false;
            view.dispatch({ effects: showBar.of(false) });
            return true;
          },
        },
      ]),
    ),
    showTooltip.compute([wanted, "selection"], (state): Tooltip | null => {
      if (!state.field(wanted)) return null;
      const { from, head } = state.selection.main;
      return { pos: head, above: head === from, create: make };
    }),
  ];
}
