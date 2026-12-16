# YepBD — SystemVerilog Block Design

A small offline VS Code extension for exploring existing RTL. SystemVerilog is the source of truth; diagram operations never edit it. Native SVG, TypeScript, no runtime package dependencies.

**1.0.0-rc.2** is a release candidate, not a production-qualified release.

## Install

Push the repository to GitHub's default branch. The **Build and release** workflow checks the project and publishes a new version to Releases if all jobs succeed. Download `yepbd-1.0.0-rc.2.vsix` from the prerelease and use **Extensions → … → Install from VSIX…** in desktop VS Code 1.90 or later. No Marketplace account is necessary.

## Work with diagrams

Open a `.sv` file and choose **YepBD: Open Block Design** from its context menu, or open a saved `.yepbd` directly.

- Drag blocks; scroll to zoom; drag the canvas to pan. Ctrl/Cmd-click for multiple selection. F fits the view. Ctrl/Cmd-S saves, Ctrl/Cmd-Z undoes, Ctrl/Cmd-Y or Ctrl/Cmd-Shift-Z redoes visual changes.
- Right-click an instance: **Go to Instance** reveals its declaration in the parent RTL; **Go to Definition** opens the resolved module's source; **Open Block Design** (also double-click) opens its own diagram, even in a different `.sv` file. Back returns to the parent. Each module has its own layout. An ambiguous or missing definition cannot be opened automatically.
- **Focus** highlights an instance and its directly related connections. Escape clears selection/focus. The bottom inventory switches between signals and instances, supports search and group selection. Mask filters and Mask/Unmask apply only to signals; instances are always visible.
- Right-click the background for Auto Layout, Fit, Save, Reset, Refresh, Undo/Redo and Export SVG. The inventory can be resized or collapsed. Select a signal to highlight its network. Use **YepBD: Reveal in Block Design** from the text editor to locate an instance or signal.
- Inputs are left, outputs right; unknown directions remain unknown and use a visual placement hint only. Interface members appear as individual signals. Click a block section heading to expand/collapse signal labels or parameters. Collapsed signals retain separate connection anchors. Parameters are read-only and show evaluated values where supported, otherwise source expressions. Solid lines represent supported electrical connectivity, dashed lines represent uncertain links/source references. Bus lines are thicker. Routing checks obstacles, merges shared segments, and skips routes that cannot be found safely within its search budget. Crossings between different nets may remain. Masking only changes visibility, never the RTL or connectivity analysis.

Try `examples/design.sv` and `examples/hierarchy/top.sv` with the repository opened as a workspace.

## Layout files

One JSON document with extension `.yepbd` per source, under the owning workspace folder:

```text
project/rtl/top.sv
project/rtl/core/stage.sv
project/tmp/yepbd/rtl/top.yepbd
project/tmp/yepbd/rtl/core/stage.yepbd
```

The relative source directory is preserved to avoid name collisions. Without a workspace, the source directory is the project root. All modules in a source share the same metadata file, with separate positions, waypoints, masks, collapsed groups and viewport. Save explicitly; no RTL, netlist, AST or computed routing is persisted. Old adjacent `.sv.yepbd.json` or `.yepbd` layouts are read for migration when the new file is absent. Save migrates to the new location and offers explicit removal of the old backup. Exclude generated `tmp/yepbd/` from source control if desired. Only the generic example layout is tracked here.

## Analysis and limitations

Explicit configured sources/filelists take priority; otherwise bounded `.sv` discovery within the owning workspace is used. Unsaved open files take precedence. Set `yepbd.sources`, `yepbd.filelists`, `yepbd.defines`, `yepbd.exclude` in workspace settings when required. Include directories may be recorded, but include expansion is not fully implemented. No build scripts are executed. Untrusted workspaces have limited analysis and cannot save layouts.

Supports token-based ANSI structural modules/interfaces, common scalar and packed signals, basic integer parameters and localparams, simple modports, named/positional/implicit/wildcard bindings, multiple instances per statement, fixed bit selections, common continuous/procedural read/write references and package import statements. Missing definitions remain visible with explicit source references and unknown directions. Nested object/index references do not imply full elaboration. Unsupported preprocessing, generate elaboration, concatenations, complex arrays/expressions and package types/constants remain limitations. Child diagrams show source definitions, not fully elaborated per-instance parameter contexts. Problems reports analysis limitations; unsupported code is not intentionally rendered as proven connectivity.

## Develop and verify

Node 22 and desktop VS Code are development requirements only. Use `npm ci`, `npm run lint`, `npm run build`, `npm test`, `npm run package`. If no lockfile exists, first run `npm install --package-lock-only --ignore-scripts`. CI generates a genuine lockfile if absent; retrieve it from the build artifact and commit it for reproducibility. F5 opens an Extension Development Host; the integration test is available in the launch configuration.

Local verification for this candidate: 59 Node tests, strict core/webview TypeScript compilation, Chromium smoke test with the actual compiled renderer and a mocked VS Code bridge. Desktop host compilation, integration, VSIX packaging, GitHub workflow execution and offline installation have not been verified in the delivery environment (npm registry DNS unavailable, desktop VS Code absent). Cross-platform and large-design behavior require further testing. Do not treat this candidate as a certified 1.0 release.

MIT license. No telemetry, external services or vendor tools required at runtime.
