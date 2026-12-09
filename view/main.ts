// M1 placeholder, so the build has an entry. M2 replaces it with the editor.
import type { TextDocument } from "../core/document.ts";
import type { MiradorBridge } from "../host/api.ts";

const mirador = (window as unknown as { mirador: MiradorBridge<TextDocument> }).mirador;

const title = document.createElement("h1");
const text = document.createElement("pre");
document.body.append(title, text);

mirador.onState((state) => {
  title.textContent = state.file ?? "";
  text.textContent = state.document.text;
});
