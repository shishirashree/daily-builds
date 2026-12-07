# Daily Build — standing instructions

These apply to every daily project, in addition to the scheduled prompt.

## Every project must be deployed with a live link

The owner wants a clickable live demo for **every** project.

- The site is GitHub Pages served from `main`, repo root: `https://shishirashree.github.io/daily-builds/`.
  Each project's demo lives at `https://shishirashree.github.io/daily-builds/NNN-slug/` — i.e. put an
  `index.html` in the project folder. `.nojekyll` at the root keeps files like `__init__.py` servable.
- Web projects: the app itself is the `index.html` (static, no build step, or commit the built output).
- CLI / library projects (Python, Node, Go, Rust...): ship a browser version that runs the **same core
  code**, not a re-implementation, where possible:
  - Python → load it with Pyodide from `https://cdn.jsdelivr.net/npm/pyodide@0.26.4/` and `fetch()` the
    package's `.py` files by relative URL (see `001-bill-splitter/index.html`).
  - Node/TS → bundle-free ES modules imported by the page.
  - Go/Rust → compile to WebAssembly and commit the `.wasm` (keep it small), or port the core to JS with
    shared test vectors if WASM is impractical.
  - Things that can't run in a browser at all (e.g. a GitHub Action, a file-system organizer): make the
    page an interactive demo on sample/uploaded data using the same logic, and say what the real tool does.
- The page must open showing the sample result immediately (no blank screen while a runtime loads),
  work at phone width, and handle bad input with a visible error.
- Test the page in headless Chromium before committing (jsdelivr is blocked in the cloud sandbox: get the
  same package from registry.npmjs.org with `npm pack` and serve it to Playwright via `page.route`).
- Add the live link at the top of the project README and in the **Live demo** column of the root README.
- Add the project to the list in the root `index.html`.
- Also publish the page with the Artifact tool when available and include that link in the final report.

## Commit as the owner (so commits count on their GitHub contribution graph)

Every commit in this repo must be authored and committed as the owner, not as Claude:

```bash
git -c user.name="shishirashree" -c user.email="shishirashree130706@gmail.com" commit ...
```

(Or set both with `git config user.name/user.email` in the clone before committing.) Keep the
`Co-Authored-By` / `Claude-Session` trailers at the end of the message as usual.
