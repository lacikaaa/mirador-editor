import { describeDocument } from "../core/describe.ts";
import { emptyDocument, parseDocument, serializeDocument, type TextDocument } from "../core/document.ts";
import { applyOperation, parseOperation } from "../core/ops.ts";
import type { AppHost } from "./api.ts";

const host: AppHost<TextDocument> = {
  parse: parseDocument,
  serialize: serializeDocument,
  apply: (document, operation) => applyOperation(document, parseOperation(operation)),
  describe: describeDocument,
  create: () => emptyDocument(),
};

export default host;
