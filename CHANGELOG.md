# Changelog

## 2.1.0

- Speed up parameter binding and reuse crossing costs during exact small-layer layout.
- Refine large layers with adjacent swaps that strictly reduce the layer crossing score.
- Account for unavoidable bends during route search.
- Merge shared wires and locate junctions by interval sweep, avoiding per-cell expansion during rendering.

## 2.0.0

- Index source units by text and macro configuration. Follow transitive module and interface dependencies across trusted workspaces, including standalone Verilog and header definitions.
- Export a snapshot of the analyzed module and its diagram connections, including hidden and unresolved entries.
- Score orthogonal routing candidates by connected branch count, physical crossings and path length.
- Run larger routing jobs in a bundled local worker. Retain the diagram across tab changes, cache completed routes, index selections and batch viewport updates.

## 1.9.2 — nested interface bindings

- Walk explicit static object paths through nested instances, constant-index arrays (including multiple dimensions), supported generate scopes and declared modport views. Preserve exact object identities, not common path prefixes.
- Keep an explicit neutral source-reference connection for a typed interface binding whose nested target cannot be proven. Invalid paths are not promoted to interface identities; dynamic selections remain unresolved.
- Preserve independent parent, child, sibling and scalar-member connections, masks, source navigation and collapsed sections.
- Add the supplied BFM testbench as a regression fixture with structural test doubles and missing-definition variants.

## 1.9.1 — stable interface connections

- Collapse bottom sections without changing their block footprint, individual pins, shared interface identities or routes. Masks remain independent.
- Reserve directional routing clearance below blocks based on bottom pin count, including restored positions, dragging, keyboard movement and alignment.
- Route bottom banks first; retry congested routing plans with different group order and a bounded wider search. Keep the plan with the most valid branches. Report unavailable routes explicitly on affected pins.
- Verify separate bottom nets, same-block loops, fan-out, dense stacked blocks, mask independence and collapse/expand stability.

## 1.9.0 — correctness and navigation

- Use strongly connected components and longest-path ranks on the visual flow graph. Keep neutral connections neutral. Exactly optimize the layer-pair crossing objective for layers of at most 10 nodes (within bounded small diagrams), with weighted same-layer span as a tie-breaker; align columns by the integer L1 median. Larger layers retain bounded barycentric sweeps.
- Count directional evidence using actual intersecting packed intervals; preserve per-bit connectivity in the interval spanning forest. Reject reversed packed selections and invalid interface object identities; resolve compatible explicit modport views without treating incompatible views as verified.
- Index formal bindings and interface declarations instead of repeatedly scanning them.
- Reveal precise unique port bindings, handle wildcard and generated ambiguity, select the lexical module directly, and reject ambiguous same-file module definitions. Use half-open UTF-16 spans and indexed line positions. Invalidate outdated diagnostics and navigation/export requests on source changes. Diagnose truncated source discovery and reject malformed UTF-8.
- Preserve the existing view, masks, portable layouts, SVG/draw.io exports, packaging workflow and zero runtime dependencies. The module-definition view still uses default parameters; full SystemVerilog elaboration remains out of scope.
- Add independent brute-force and graph-invariant regression tests.

## 1.8.2 — portable layouts

- Export/import the current module layout as a versioned `.yepbd-layout.json` file, including displayed block positions, explicit masks and section overrides.
- Validate module identity, matching object IDs, bounded grid coordinates and file size; ignore obsolete settings. Import replaces visual preferences with Undo support. RTL and routing remain source-driven.

## 1.8.1 — automatic isolation masks

- Mask disconnected instances, open ports and nets without a drawable branch by default, based on the complete unmasked diagram graph. Preserve constants and explicit unresolved bindings.
- Store explicit Mask/Unmask overrides independently of computed defaults; restore across sessions and Undo/Redo. Reset View State returns to automatic masking.
- Reveal masked signals in the inventory without changing visibility or opening another diagram.
- Keep structural verification and RTL unchanged.

## 1.8.0 — compact interface view and instance masks

- Project whole-interface bindings as neutral shared object hyperedges using exact static instance identity; keep electrical member analysis separate.
- Hide implicit interface members; show explicit scalar taps on the opposite side of consistent ordinary-port direction evidence, with neutral fallback. Preserve independent scalar ranges and unresolved reference links.
- Support persistent visual instance masks, multi-selection, inventory filters, Undo/Redo and export of visible objects. Masking never changes semantic verification. Old file-format instance masks remain discarded.
- Retain separate generate instances, normalize known modport selectors, and do not invent dynamic object identities.
- Preserve CI packaging fixes, existing shortcuts, parameter defaults and offline operation.

## 1.7.1 — packaging fix

- Replace README with a concise user guide without relative links.
- Supply commit-specific content and image base URLs to VSCE in GitHub Actions, preventing unresolved repository links during packaging.
- Keep the 1.7.0 runtime and backend unchanged.

## 1.7.0 — measured graph and routing optimization

- Replace quadratic mixed-range pair enumeration with a sorted interval spanning forest; retain the linear same-range fan-out path and independent routing buckets.
- Aggregate visual direction evidence by net rather than scanning fan-out for each endpoint; preserve unknown electrical roles.
- Count layer-pair crossings exactly with a Fenwick tree and retain the best deterministic barycentric sweep, including the former ordering as a candidate.
- Use single-target A* for each candidate tree attachment, with admissible Manhattan lower bounds and explicit terminal approach costs. Cache rooted components and use a sparse tile index; validate the simplified, geometrically identical route against all bodies.
- Reuse the visible pair projection during dragging; avoid quadratic instance-list selection scans. No UI, state format, parser or runtime dependency changes.
- Add randomized comparison tests against brute-force interval graphs, inversion counting and independent Dijkstra, plus large fan-out, disconnected routing tree and obstacle-index tests. Benchmark medians and limits are documented in README.
- 115 core tests, strict core/webview compilation and Chromium export smoke checks pass locally. Official Extension Host/VSIX and desktop integration remain CI checks; npm registry access and the required development types were unavailable locally.

## 1.6.1 — editable draw.io export

- Parameters are collapsed by default; signal sections remain expanded. Explicit stored overrides still apply.
- Export draw.io as native editable mxGraph cells on named Blocks and Connections layers, with child labels and port terminals, exact routed waypoints, shared trunks and junctions. Preserve masks, independent ranges, neutral bottom pins and uncertain styling.
- Fix auto-layout barycenter fallback for nodes with no neighbors in the adjacent column.
- 107 core tests pass; strict core/webview compilation and Chromium smoke tests with a mocked VS Code bridge pass. The exported XML was parsed and its eight network geometries compared to the SVG, including shared paths. Masking, bottom terminals, explicit parameter expansion and SVG export were checked. Opening the file in diagrams.net and official desktop VS Code/VSIX integration remain unverified locally.

## 1.6.0

- Default view is fully expanded: parameters and all signal sections open by default.
- Improved deterministic auto-layout ordering to reduce wire crossings within placement columns.
- Added Export draw.io command for `.drawio` structural export.

## 1.5.0 — neutral bottom ports

- Keep declared inputs on the left and outputs on the right. Use the bottom edge for bidirectional ports and unknown interface or logic directions when visual evidence is missing or contradictory. Remove arbitrary and block-balance fallback guesses. Preserve semantic directions, endpoint roles and uncertain connections.
- Extend the integer grid router with vertical bottom exits and approaches, including obstacle avoidance and compatible shared routing trees. Bottom signal labels can collapse independently, with distinct grid anchors and automatically restored workspace preferences. Existing signal highlighting, navigation, masking and keyboard movement are unchanged.
- 103 regression tests and compiled SVG Chromium smoke checks; no new dependencies, toolbar controls or project metadata.

## 1.4.0 — structural coverage and verification

- Retain explicit bindings to declared wires even when the child definition, port direction or width is unresolved; display these connections as uncertain, never as inferred electrical drivers. Keep invalid/extra binding names and original expressions available for inspection.
- Draw physically shared declared wires even without a known driver; linear same-range fan-out projection avoids quadratic work for ordinary networks. Preserve range separation and obstacle-aware grid routing.
- Recover known procedural loop, case, timing, fork and assertion boundaries; continue analyzing real subsequent instances. Preserve supported procedural statements inside static generate blocks.
- Support ordinary RTL attributes, simple non-ANSI port declarations, local numeric macros and explicitly resolvable preprocessor branches, `$clog2`, integer ternaries, and whole-signal input concatenation/ternary PL boundaries. Unknown preprocessor conditions are not guessed.
- Add conservative Problems warnings for undriven consumed nets, open inputs, partial driver coverage and potentially overlapping known drivers; show a compact partial-analysis notice instead of implying a complete elaboration.
- Port context menu: Highlight Signal and Go to Binding/Port Source. Reveal selects all generated instances sharing the declaration, without opening a new diagram or changing its viewport.
- 96 core regression tests and compiled SVG Chromium smoke checks; no project metadata, runtime dependencies or extra toolbar controls.


## 1.3.0

- Infer a stable visual side for unknown ports using actual neighbouring directions, naming conventions and object/instance context. Keep electrical direction and roles unchanged; explain the placement in the tooltip.
- Elaborate supported static explicit/implicit generate-for, if/else and case constructs, including nested scopes, genvar-dependent overrides, local signals and indexed part selections. Preserve original source locations and stable hierarchical names.
- Resolve supported static hierarchical references to generated objects. Bound expansion and skip unresolved branches without inventing instances.
- Add a public generate example and regression tests; preserve workspace state, grid routing and existing navigation behavior.

## 1.2.1 — object bindings and keyboard navigation

- Preserve explicit whole-object bindings when definitions cannot be resolved, including `.sig_vif(sig_vif)`. Show a dashed source-reference link, not an invented electrical direction; resolved interfaces still expand into member signals.
- Move selected blocks by one grid cell with the arrow keys. Multi-selection, collision clearance, automatic routing, persistence and Undo/Redo use existing visual edits.
- Reveal in Block Design highlights an object in an existing diagram only; no new tab, no forced pan or zoom, and no loss of source editor focus. If a matching module is in the same source, select it in the existing diagram.
- Add analyzer, placement and cursor-location regressions, plus desktop tab-reuse assertions.

## 1.2.0 — minimal grid architecture

- Replace project metadata files with automatically persisted VS Code workspace preferences; serialize concurrent writes, debounce viewport updates, retain only manual overrides, validate stored data and bound retention.
- Import old layouts read-only, converting pixel positions to integer grid cells; discard manual routes and legacy instance masks. Remove the `.yepbd` editor, schema, save commands, save prompts and tracked example metadata.
- Use a single 16-pixel grid for blocks, ports, routing vertices and junctions. Reject colliding block moves; use deterministic connectivity-aware auto layout and bounded automatic routing trees with compatible-net sharing.
- Remove wire dragging. Keep only the module navigation and Fit above the diagram; preserve the bottom Signals/Instances inventory, signal masks, section collapse, hierarchy navigation, visual history and SVG export.
- Safely skip unsupported explicit structural scopes at known boundaries. Preserve declared instance arrays as objects without fabricating elaborated connectivity.
- Add state, grid, routing, recovery and fan-out tests. Update the desktop integration test to check absence of generated project metadata. Default-branch CI publishes ordinary releases automatically after all checks pass.

Local verification: 66 Node tests pass; strict core/webview compile and Chromium smoke test passed. Official desktop host type check and packaging require CI; no prerelease suffix is used.

## 1.1.0

- Remove instance masking, including legacy mask flags; retain signal masks.
- Flatten interface members and remove redundant object links when resolved.
- Use clean signal labels, preserve known port directions and keep unknown direction information in tooltips.
- Add collapsible signal and parameter sections; retain independent connection anchors when collapsed.
- Show instance overrides, defaults and localparams; preserve unresolved expressions.
- 59 core tests and Chromium renderer smoke test passed; desktop VS Code verification remains pending.

## 1.0.0-rc.1

- Cross-file child Block Design navigation and parent return; direct source navigation and reveal.
- Central per-source `.yepbd` metadata under `tmp/yepbd/`, preserving relative paths; direct opening, legacy migration and saved viewport.
- Obstacle-checked orthogonal routing, shared branches, mask-aware visible connectivity and flow-oriented layout.
- Minimal UI, collapsible inventory, grouped masks, multi-selection, focus, alignment, undo/redo and SVG export.
- Bounded workspace source discovery and multiple instances per statement.
- Default-branch release automation, regression tests and cross-file example.
- Release candidate: full VS Code host and packaging verification remain pending.

## 0.4.0

- Simplify the chrome: remove the list toggle from the header and keep one compact bottom inventory only.
- Differentiate block styling from connections for a cleaner, more professional diagram.
- Keep inputs on the left and outputs on the right consistently across nodes and interface members.
- Route connections through outer corridors so they do not cross module bodies in the default layout.
- When an instance is masked, rebuild visible connectivity and hide now-orphaned visual ports on the remaining blocks.
- Keep one per-source JSON sidecar for positions, routes, collapse state and masks.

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
