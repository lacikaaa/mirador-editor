# Working in the Editor

The Editor shows one text file of the workspace beside the conversation. The user may be typing in it while you work. Every change you apply shows in their view at once, with a short highlight.

## Reading

- `app_state` lists the file with line numbers (`12| text`), up to 1,000 lines. For the rest, read the file with your own tools; line numbers are the same.
- The first line of `app_state` gives the line count and the line endings (LF or CRLF), and says when the file starts with a byte-order mark.
- When the user has selected text, `app_state` quotes it as "Line N:" or "Lines a–b:" followed by the text. A message the user sends from the Editor ("Ask agent") quotes their selection above the question; with nothing selected, their text begins "On line N:" for the line the cursor is on.

## Changing

Apply one operation at a time. Prefer the smallest one that does the job:

- `replace` for a known piece of text: give enough of it to be unique.
- `replace_lines` for whole lines, by the numbers in `app_state`. Numbers shift after every change, so read `app_state` again before a second `replace_lines` in the same area.
- `insert` next to a unique anchor, or at the start or end of the file.
- `set_text` only to rewrite the whole file. The user's view merges it with what they are typing line by line, but where both change the same lines theirs is lost or refused, so avoid it while they are editing.

Line breaks in your text are always written as `\n`. The Editor writes the file's own line endings (CRLF stays CRLF) and keeps its byte-order mark.

## When an operation is refused

- **The anchor no longer matches**: the user or another program changed that text. Read `app_state` again and retry on the current text.
- **The file can't be read** (it changed outside Mirador into something the Editor can't open, or it was deleted or moved): operations are refused until it reads again. Tell the user rather than retrying.
- **The user undid your change** in the app tab: the recent changes `app_state` lists mark it "(the user undid it)". Don't apply it again unless they ask.

## What the Editor doesn't open

Binary files, files that aren't UTF-8, files with lone CR line breaks, and files over 1 MB are refused at open. Use your own tools for those.

## Operations

<!-- Kept identical to OPERATIONS_HELP in core/ops.ts; tests/guide.test.ts checks it. -->

```
Operations (apply takes one at a time; line numbers are 1-based, as listed above):
- {"op":"replace","find":"old text","with":"new text"}: find must occur exactly once (add surrounding text to make it unique), or pass "all":true to replace every occurrence.
- {"op":"insert","text":"...","after":"unique text"} or "before":"unique text", or "at":"start"|"end" (of the file). The text goes in exactly as given; end it with \n to insert whole lines.
- {"op":"replace_lines","from":12,"to":14,"text":"new lines"}: replaces lines 12 to 14 (without their last line break); "to": from - 1 inserts the text as new lines before line "from".
- {"op":"set_text","text":"..."}: replaces the whole file; prefer the smaller operations.
```
