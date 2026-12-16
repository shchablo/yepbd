# Changelog

## 0.3.0

- One bottom inventory for all supported signals or actual instances, with interface groups and All / Unmasked / Masked only filters.
- Right-click Mask / Unmask for signals, lines, ports and instances; Go to Instance from the block or list reveals its RTL declaration.
- Store masks in the existing per-source JSON sidecar, compatible with older layouts; remove settings-based masks and separate persistent recovery drafts.
- Expand interface groups by default; retain masked elements in the inventory and preserve electrical analysis.
- Add inventory, masking, migration and source-offset regression tests.

## 0.2.1 — testbench and unresolved instance visibility

- Parse module-item package imports without stopping at the first import. Imported declarations remain unresolved.
- Show every supported explicit instance, including interface objects and missing definitions; hide empty top-level containers when child blocks exist.
- Render explicit object/member references (including fixed indices) as separate dashed reference links, never as inferred electrical connectivity. Include simple continuous assignments in PL even if the target object is unresolved.
- Separate reference routing lanes; keep source paths in tooltips and allow block/route dragging and source navigation. An unrelated source parse failure no longer freezes a readable selected module.
- Add four regression tests (36 total). Core/webview TypeScript and Chromium renderer smoke checks passed; desktop extension and VSIX packaging still require CI verification.

## 0.2.0 — ten review and improvement passes

1. Lexer: CR line endings, safe delimiter maps, bounded integer expressions and shifts.
2. Connectivity: unresolved signals, interface errors, invalid overrides and incomplete analyses cannot appear confirmed.
3. PL: nested `if/else`, asynchronous reset and conservative read/write reference extraction.
4. Parameters and interfaces: localparam override validation, modport member checks, maskable member issues.
5. Layout: wildcard matcher without regex backtracking; validated visualization-only recovery drafts.
6. Host: draft recovery, explicit sidecar conflict confirmation, better module defaults and revision-aware messages.
7. Renderer: predictable initial grid, stable existing positions, cancel-safe route edits, hideable issue panel and stale styling.
8. Resolution: bounded token/source processing, deterministic source order, macro conflict diagnostics, source-version guards.
9. Delivery: one GitHub Actions build/release workflow, first-run lockfile bootstrap, Linux desktop integration step, checksums and concise installation instructions.
10. Regression review: 32 core tests, strict webview compilation, actual renderer smoke test and clean repository ZIP verification.

Full extension host build, official VSIX generation and desktop integration are pending GitHub verification; no fabricated lockfile or package is included.

## 0.1.0 — initial source candidate

Structural analyzer, SVG visualization, custom editor, layout persistence, example, tests and initial CI definitions.
