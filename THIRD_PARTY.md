# Third-party code

## neo-manuscript

Parts of this plugin are copied from [neo-manuscript](https://github.com/akanto/neo-manuscript) v0.3.3, commit
`f5a9b3cf0c41a45b7c0a74666628a10eee8837ab`, under its MIT license. Each copied file records the source commit and its
changes in its first line.

Files copied from it:

- `core/ops.ts`
- `core/diff.ts`
- `core/document.ts` (`lineAt` and `lineStarts` only)
- `scripts/build.ts` (the view build and its blob-URL loader)
- `view/sync.ts`
- `view/files.ts` (adapted)
- `view/changes.ts` (adapted)
- `view/editor.ts` (the flash effect only)

```
MIT License

Copyright (c) 2026 Attila Kanto

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## fast-diff

[fast-diff](https://github.com/jhchen/fast-diff) 1.3.0, Apache License 2.0, Copyright 2014-2023 Jason Chen. It is a
dependency of `core/diff.ts`, and the view bundles it. Its license text is in `node_modules/fast-diff/LICENSE` after
`bun install`, and at <http://www.apache.org/licenses/LICENSE-2.0>.

## CodeMirror

[CodeMirror](https://codemirror.net/) 6 (the `@codemirror/*` packages and `@lezer/*`), MIT License, Copyright (C) 2018-2021 by Marijn
Haverbeke <marijn@haverbeke.berlin>, Adrian Heine and others. The view bundles it. Each package's license text is in
`node_modules/@codemirror/<package>/LICENSE` after `bun install`.

## codemirror-vim

[@replit/codemirror-vim](https://github.com/replit/codemirror-vim), MIT License, Copyright (C) 2018-2021 by Marijn Haverbeke and others (the vim mode from CodeMirror 5, ported by Replit).
