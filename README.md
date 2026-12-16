# YepBD — SystemVerilog Block Design

A small, offline VS Code extension for visualizing structural SystemVerilog. RTL is the single source of truth. Moving blocks, adjusting routes and masking signals or instances never edits RTL.

**Status:** v0.3.0 source candidate. Core tests and a Chromium renderer smoke test passed; this update still needs its own GitHub Actions build and desktop VS Code verification. This is not a full SystemVerilog compiler.

## Install from GitHub

1. Open this repository's **Releases** page and download `yepbd-0.3.0.vsix` (or a newer release).
2. In desktop VS Code (1.90 or later), open the Extensions view menu and choose **Install from VSIX…**. Select the downloaded file. Alternatively: `code --install-extension yepbd-0.3.0.vsix`.
3. Open an `.sv` file, then choose **YepBD: Open Block Design** from the editor context menu, or **Open With… → YepBD Block Design**.

If no release exists yet, the repository owner can open **Actions → Build and release → Run workflow**, leave **Publish a GitHub Release** checked, and run it. The workflow builds and tests on Linux, Windows and macOS, runs a desktop integration test on Linux, packages with official `vsce`, then publishes the VSIX and SHA-256 checksum only if all jobs succeed. Version tags matching `package.json` (for example `v0.3.0`) also trigger releases. Ordinary pushes build downloadable CI artifacts without publishing a release. No Marketplace credentials are needed.

The first CI run generates a genuine `package-lock.json` if it is absent. Download the `yepbd-ubuntu-latest` build artifact and commit its lockfile for reproducible subsequent builds. Direct development dependencies are pinned; transitive dependencies are not locked until that step. The delivery environment could not access npm, so no fabricated lockfile is included.

## Use

- Select a module (by default `top` if present, otherwise the last declared module). One level of hierarchy is displayed. The source remains editable beside the diagram.
- Drag blocks or connection branches to adjust their waypoints. Drag the background to pan; scroll to zoom; use **Fit** to see everything.
- All supported signals and instances are visible by default. Interface groups start expanded; click a group name to collapse or expand it. Solid lines are resolved electrical nets; dashed lines indicate uncertain connectivity or explicit source-reference links, not proven electrical connections. Open ports and constants have textual markers.
- The inventory is **below** the diagram. Switch between **Signals** (all extracted nets, explicit references, unbound ports and constants, grouped by interface) and **Instances** (actual module/interface instances, including unresolved ones). Use **All**, **Unmasked**, or **Masked only**, and the text filter. **List** toggles the bottom panel.
- Right-click a signal row, port label, or routed connection and choose **Mask**. A masked signal is removed from the diagram, but remains in the inventory; use **Unmask** there to restore it. A port shared with an unmasked signal stays visible. Right-click a block or instance row and choose **Mask** to hide that instance and its drawn connections. Signal and instance masks are independent. Hiding an instance does not change the signal inventory or electrical model. Neither action modifies RTL.
- Right-click a real instance (in the diagram or inventory) and choose **Go to Instance** to reveal its declaration in the original RTL file, reusing an existing text editor when possible. Signal rows with source locations offer **Go to Source**. Stale source offsets are rejected. Synthetic PL and Top Level are not instances.
- **Save layout** writes one JSON sidecar for the source, covering all its modules. **Reset** resets the current module's positions, routes, collapse overrides and masks. Closing a dirty diagram prompts Save or Discard; cancelling or failed saving retains it in RAM until reopening or VS Code exits. Save explicitly before quitting. No hidden persistent recovery draft or viewport file is written.


Try `examples/design.sv` and its saved layout. `docs/renderer-preview.png` shows the actual compiled renderer with the example analyzer output in Chromium using a mocked VS Code bridge. It is not a screenshot of a running VS Code extension.

## Configuration

Only the selected source is analyzed by default. Explicit instance declarations and supported object references (including nested members and fixed integer indices) remain visible without loading the child definitions. To resolve electrical directions, widths and interface members, configure the actual source files or filelists; missing definitions do not make explicit source-reference links disappear. Configure other files in the workspace's `.vscode/settings.json`:

```json
{
  "yepbd.sources": ["rtl/**/*.sv", "shared/common.sv"],
  "yepbd.filelists": ["files.f"],
  "yepbd.defines": {"DATA_W": "8"},
  "yepbd.exclude": ["**/generated/**"]
}
```

Paths are relative to the owning workspace (or selected file's directory without a workspace). Explicit paths may be absolute in trusted workspaces; globs need a workspace. Globs exclude `node_modules`, `.git`, `dist`, `build` and configured exclusions. Explicit source paths override glob exclusions. Unsaved open documents take precedence over disk. Untrusted workspaces analyze only the selected source and cannot write sidecars.

Filelists: UTF-8, one entry per line; blank lines and `#`/`//` comments are ignored. Supports source paths (double quotes for spaces), nested `-f path`/`-F path` relative to the containing list, `+define+NAME=123+OTHER` and `+incdir+dir1+dir2`. Include directories can also be recorded in `yepbd.includeDirectories`, but actual include preprocessing is not implemented. Shell expressions and build scripts are never executed. Conflicting defines are diagnosed.

## Supported RTL

| Construct | Supported subset |
|---|---|
| Definitions | Named modules and interfaces, multiple definitions per file, duplicate detection |
| Ports/signals | ANSI declarations, common scalar net/variable keywords, one packed range, inherited comma declarations |
| Instances | One named instance per statement; named, positional, implicit and unambiguous wildcard bindings; visible unresolved instances and explicit object-reference links |
| Package imports | Module-item `import pkg::*;` and `import pkg::name;` are consumed without stopping structural parsing; imported declarations are not evaluated |
| Parameters | Basic integer expressions, decimal and known based literals, named/positional overrides, localparam evaluation |
| Connectivity | Declared signal references, fixed bit/part selections, fan-out, top-level directions, bidirectional endpoints, exact-width bindings, open ports and direct input constants |
| Interfaces | Simple members and direction/name modports, interface instances and typed interface ports, masks |
| Procedural logic (PL) | Whole-signal assignments, simple operators, event controls, nested `begin/end` and `if/else` in `always*`/`initial`; static read/write boundaries, not runtime guarantees |
| Port expressions | Basic whole-signal input expressions become a PL boundary, not a fictional direct net |

Unsupported or incomplete: general preprocessing (`include`, conditional compilation, inline macro definitions), non-ANSI declarations, user-defined types, unpacked/multidimensional arrays, multiple instances per statement, implicit resizing, full signed and vector-orientation semantics, indexed part selects, concatenations, procedural loops/case, tasks/functions/calls, generate elaboration, imported package declarations and constants, full hierarchical/interface-array elaboration, interface header connections and generic interfaces. A configured decimal object-like macro can be substituted; unsupported directives make the analysis unreliable. Unknown or partially understood source produces diagnostics and uncertain or stale diagrams rather than confirmed connections.

The router is orthogonal and intentionally basic: crossings, overlap, and dense or multi-driver diagrams can require manual adjustment. No obstacle-avoidance engine or compiler-grade elaboration is included. Source limits: 500 files, 12 million UTF-16 units total, 500,000 tokens per file, 100 filelists with nesting limit 16. The VS Code host and large SVG diagrams need additional profiling.

## Layout files

`source.sv.yepbd.json` is the only persistent visualization file for each `.sv` file, including all modules in that file. It contains schema version, module identity, user positions, interface collapse overrides, route waypoints and mask keys. Existing version-1 sidecars without `masks` load unchanged; the next Save adds the new field. The `masks` object stores true flags using stable IDs, not source offsets. Masking does not remove semantic data, and temporarily missing entities retain their mask flags. Old settings-based `yepbd.interfaceMasks` are no longer used: masks are now explicitly managed in the inventory and saved in the sidecar. Old unsaved workspace drafts are not imported. Zoom, pan, list selection and filters are transient. The schema is `schemas/layout.schema.json`. Semantic models and RTL are never stored. Explicit Save writes the sidecar; pointer movement does not. Malformed files or externally changed files are never silently overwritten; explicit replacement confirmation is required. The baseline check is not an atomic filesystem compare-and-swap.

## Develop

Node.js 22 and desktop VS Code are development requirements only. The installed extension has no third-party runtime packages, external executables, network services or telemetry.

```sh
# First time only, if the lockfile is absent:
npm install --package-lock-only
npm ci
npm run lint
npm run build
npm test
npm run package
```

`npm run lint` is strict no-emit TypeScript checking; `npm run package` invokes official `vsce` (which runs `vscode:prepublish` to compile). Press F5 in VS Code to run the Extension Development Host. Select **YepBD integration tests** to run the actual editor-opening integration test. Core tests use Node's built-in runner. `node test/benchmark.cjs` after building measures the independent analyzer.

### Verification and offline smoke test

In the v0.3.0 delivery environment: 40 Node tests passed and strict core/webview TypeScript compilation passed. Chromium smoke testing with the compiled renderer (local inlined modules and a mocked VS Code bridge) covered the bottom inventory, interface grouping, all mask filters, hiding/restoring signals and instances, restoring masks on reload, and the Go to Instance navigation message. Core tests verified exact instance declaration offsets after source edits, mask persistence, old-layout compatibility and unchanged semantic data. Full host type check, official packaging, GitHub workflow execution and desktop integration were not run locally; the official development dependencies and desktop VS Code were unavailable. Windows/macOS support and installed offline operation remain unverified.

After a successful GitHub build, install its VSIX on desktop VS Code, disconnect the network, open the bundled example and select `top`. Drag a block and route, collapse a group, mask a signal and instance, use each filter, unmask, navigate to an instance, save and reopen the layout, edit RTL and observe refresh. Confirm the source file is byte-identical after graphical operations and no sidecar is created until Save (test on a copy of the source without its bundled sidecar). Check malformed/external sidecars and the unsaved-layout close prompt. These manual checks are required before treating the release as production-qualified.

MIT license. No vendor tools or additional VS Code extensions are required at runtime.
