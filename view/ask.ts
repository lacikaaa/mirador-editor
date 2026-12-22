// New code: the inline input that asks the agent about the selection.

/** A small input beside the "Ask agent" button; Enter sends the question, Escape closes it. */
export class AskInput {
  readonly element = document.createElement("span");
  private input = document.createElement("input");

  constructor(private send: (question: string) => void, private closed: () => void) {
    this.element.className = "ask";
    this.element.hidden = true;
    this.input.className = "ask-input";
    this.input.placeholder = "Ask the agent about this…";
    this.element.append(this.input);
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        const question = this.input.value.trim();
        if (question === "") return;
        event.preventDefault();
        this.input.value = "";
        // Sent before closing: closing forgets which lines the question is about.
        this.send(question);
        this.close();
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    });
  }

  get isOpen() {
    return !this.element.hidden;
  }

  open() {
    this.element.hidden = false;
    this.input.focus();
  }

  close() {
    // A question left half-typed doesn't come back on the next Ask, which may be about another file.
    this.input.value = "";
    this.element.hidden = true;
    this.closed();
  }
}
