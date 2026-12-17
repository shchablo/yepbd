# YepBD — SystemVerilog Block Design

A small offline VS Code extension for exploring existing RTL. SystemVerilog is the source of truth. Diagram operations never edit it. TypeScript, native SVG, zero third-party runtime dependencies.

## Install

Push version **1.2.0** to the GitHub repository's default branch. The **Build and release** workflow checks the project and publishes a new Release if every job succeeds and that version is not yet published. Download `yepbd-1.2.0.vsix` from Releases and use **Extensions → … → Install from VSIX…** in desktop VS Code 1.90 or later. No Marketplace account is necessary.

When upgrading the source repository, remove obsolete files that were tracked by 1.1.0: `schemas/layout.schema.json`, `media/layout.svg`, and `tmp/yepbd/examples/design.yepbd`. An overlay upload does not delete old files. Existing user-project layout files are separate and must not be deleted before migration.

## Use

Open an `.sv` file and choose **YepBD: Open Block Design** from the editor context menu or **Open With… → YepBD Block Design**. Try `examples/design.sv` and `examples/hierarchy/top.sv` in a trusted workspace.

- Drag blocks on the fixed 16-logical-pixel grid. Ctrl/Cmd-click selects multiple blocks; scroll to zoom, drag the canvas or use the middle button to pan. F fits the view. Ctrl/Cmd-Z undoes visual edits, Ctrl/Cmd-Y or Ctrl/Cmd-Shift-Z redoes them. Escape clears selection/focus.
- Right-click an instance for **Go to Instance**, **Go to Definition**, **Open Block Design**, **Focus**, and alignment when applicable. Double-click a resolved instance to open its own diagram (including another source file). Back returns to the parent. **Reveal in Block Design** in the text editor provides reverse navigation. Child diagrams show source definitions, not fully elaborated per-instance parameter contexts.
- Inputs are left, outputs right; unknown directions remain semantically unknown and use a visual placement hint. Interface members appear as individual signals. Click Parameters or the input/output signal section headings to expand/collapse labels. Parameters are read-only and show evaluated values where supported or the original expression otherwise. Collapsed signals retain independent port anchors.
- The resizable bottom inventory switches between Signals and Instances. Select an entry to highlight the corresponding net, port or block. Search and mask filters apply in Signals mode; only signals and signal groups can be masked. Instances cannot be masked. Unmask from the inventory. Focus is temporary.
- Right-click the background for Fit, Auto Layout, Reset View State, Undo/Redo, Refresh and Export SVG. Auto Layout removes manual position overrides. No manual wire routing or diagram-specific Ctrl+S is needed. Export creates a local `.svg` only when explicitly selected.

The grid applies to block positions, dimensions, port anchors, and orthogonal routes. The router uses bounded unit-grid search, obstacles, occupancy, and reusable compatible-net routing trees. Solid lines represent supported electrical connectivity, dashed lines represent uncertainty or source references. Bus lines are thicker. A crossing without a junction dot is not an electrical connection. If no safe route is found within the search budget, the semantic net remains in the inventory and a status message is shown. For large diagrams, wires may be temporarily hidden during dragging and recomputed at release rather than drawn through a moving block.

## Automatic preferences — no layout files

YepBD 1.2.0 does not create `.yepbd`, `.yepbd.json`, or `tmp/yepbd/` files. VS Code's `workspaceState` stores only manual grid positions, signal masks, non-default section collapse flags and viewport preferences, keyed by source URI and module. Empty source records are retained as migration markers. Computed positions, routes, sizes, RTL and connectivity are not saved. Changes are automatically saved on completed operations; viewport persistence is debounced. Undo/redo is a bounded in-memory history (40 visual operations per module). The same source's open views share the current module and layout; different sources use separate sessions. Preferences are workspace-local and do not travel with Git. Storage retains the most recent 200 source records (up to 200 modules per record), with a total serialized size budget of about 4 million characters.

On first use of a source, a trusted local workspace can import a previous central `tmp/yepbd/<relative source>.yepbd`, adjacent `.sv.yepbd.json` or adjacent `.yepbd`. Old pixel positions are rounded to the grid; stored positions are treated as manual overrides since the old format did not distinguish them. Old routes and instance masks are ignored; compatible signal masks and section overrides are imported. Originals are never overwritten or deleted. Once the source record has been stored, migration is not repeated while that record is retained. The separate `.yepbd` editor and schema have been removed. Open the `.sv` instead.

## Analysis and limitations

Explicit configured sources/filelists take priority; otherwise bounded `.sv` discovery within the owning workspace is used. Unsaved open documents take precedence. Configure `yepbd.sources`, `yepbd.filelists`, `yepbd.defines`, `yepbd.exclude` when required. Include directories may be recorded, but include expansion is not fully implemented. No build scripts are executed. Untrusted workspaces analyze only the selected source and do not import legacy files or export SVG.

Supports token-based ANSI structural modules/interfaces, common scalar and packed signals, basic integer parameters/localparams, simple modports, named/positional/implicit/wildcard bindings, multiple instances per statement, fixed bit/part selections, common continuous/procedural references and package import statements. Missing definitions remain visible with explicit source references and unknown directions. Declared instance arrays are shown as objects; indexed member references are not full element elaboration. Unsupported explicit generate, function, task and class scopes are skipped at known boundaries so later structural declarations remain visible. Unsupported preprocessing, implicit generate elaboration, full multidimensional/interface-array elaboration, concatenations, complex expressions and package types/constants remain limitations. See Problems for analysis diagnostics. Very dense or large designs may exceed the bounded router's search budget; move blocks, mask nonessential signals or use Auto Layout. No guarantee of an optimal or crossing-free net layout is made.

## Develop and verify

Node 22 and desktop VS Code are development requirements only. If the lockfile is absent, run `npm install --package-lock-only --ignore-scripts` once; then `npm ci`, `npm run lint`, `npm run build`, `npm test`, `npm run package`. CI generates a genuine lockfile if absent; retrieve it from the build artifact and commit it for reproducible subsequent builds. Direct development dependencies are pinned. F5 opens an Extension Development Host; the integration test is available in the launch configuration. After building, `node test/benchmark.cjs` measures the analyzer and grid routing separately.

Verification of this delivery: 66 Node tests pass; strict core and webview TypeScript compile. The actual compiled SVG renderer was smoke-tested in Chromium with a mocked VS Code bridge, checking grid coordinates, collision-free routes, collapse, masking, dragging, undo/redo messages, restoration, navigation and SVG export. The 250-consumer synthetic fan-out routes all 250 branches safely. Desktop host files were syntax-transpiled; full official host type checking, VSIX packaging, actual desktop integration, CI and installed offline testing remain unverified in this environment (npm registry DNS failure and no desktop VS Code). The included CI must pass before publication. Large arbitrary designs and actual VS Code themes still require broader testing.

MIT license. No telemetry, external services, external parsers or vendor tools required at runtime.
