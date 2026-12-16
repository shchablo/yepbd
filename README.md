# YepBD — SystemVerilog Block Design

A small, offline VS Code extension for visualizing structural SystemVerilog. RTL is the single source of truth. Moving blocks, adjusting routes and hiding interface members never edits RTL.

**Status:** v0.2.0 source candidate. Core tests and a Chromium renderer smoke test passed; desktop VS Code and VSIX packaging still need a successful GitHub Actions run. This is not a full SystemVerilog compiler.

## Install from GitHub

1. Open this repository's **Releases** page and download `yepbd-0.2.0.vsix` (or a newer release).
2. In desktop VS Code (1.90 or later), open the Extensions view menu and choose **Install from VSIX…**. Select the downloaded file. Alternatively: `code --install-extension yepbd-0.2.0.vsix`.
3. Open an `.sv` file, then choose **YepBD: Open Block Design** from the editor context menu, or **Open With… → YepBD Block Design**.

If no release exists yet, the repository owner can open **Actions → Build and release → Run workflow**, leave **Publish a GitHub Release** checked, and run it. The workflow builds and tests on Linux, Windows and macOS, runs a desktop integration test on Linux, packages with official `vsce`, then publishes the VSIX and SHA-256 checksum only if all jobs succeed. Version tags matching `package.json` (for example `v0.2.0`) also trigger releases. Ordinary pushes build downloadable CI artifacts without publishing a release. No Marketplace credentials are needed.

The first CI run generates a genuine `package-lock.json` if it is absent. Download the `yepbd-ubuntu-latest` build artifact and commit its lockfile for reproducible subsequent builds. Direct development dependencies are pinned; transitive dependencies are not locked until that step. The delivery environment could not access npm, so no fabricated lockfile is included.

## Use

- Select a module (by default `top` if present, otherwise the last declared module). One level of hierarchy is displayed. The source remains editable beside the diagram.
- Drag blocks or connection branches to adjust their waypoints. Drag the background to pan; scroll to zoom; use **Fit** to see everything.
- Click interface group names to expand or collapse members. Use **Signals** to hide/show the filterable issues panel. Solid lines are resolved; dashed lines indicate uncertain or stale connectivity. Open ports and constants have textual markers.
- Right-click an instance and choose **Go to Instance**; click an issue to navigate to its source. Source offsets are checked against the analyzed text. Stale diagrams do not allow navigation or layout editing.
- **Save layout** writes a JSON sidecar; **Reset** resets only the current module's visual arrangement. A dirty indicator is independent of unsaved RTL. Committed layout edits also have a local recovery draft; on close choose Save Layout, Discard Layout or Keep Draft.

Try `examples/design.sv` and its saved layout. `docs/renderer-preview.png` shows the actual compiled renderer with the example analyzer output in Chromium using a mocked VS Code bridge. It is not a screenshot of a running VS Code extension.

## Configuration

Only the selected source is analyzed by default. Configure other files in the workspace's `.vscode/settings.json`:

```json
{
  "yepbd.sources": ["rtl/**/*.sv", "shared/common.sv"],
  "yepbd.filelists": ["files.f"],
  "yepbd.defines": {"DATA_W": "8"},
  "yepbd.exclude": ["**/generated/**"],
  "yepbd.interfaceMasks": {"stream_*": ["debug*", "valid?"]}
}
```

Paths are relative to the owning workspace (or selected file's directory without a workspace). Explicit paths may be absolute in trusted workspaces; globs need a workspace. Globs exclude `node_modules`, `.git`, `dist`, `build` and configured exclusions. Explicit source paths override glob exclusions. Unsaved open documents take precedence over disk. Untrusted workspaces analyze only the selected source and cannot write sidecars.

Filelists: UTF-8, one entry per line; blank lines and `#`/`//` comments are ignored. Supports source paths (double quotes for spaces), nested `-f path`/`-F path` relative to the containing list, `+define+NAME=123+OTHER` and `+incdir+dir1+dir2`. Include directories can also be recorded in `yepbd.includeDirectories`, but actual include preprocessing is not implemented. Shell expressions and build scripts are never executed. Conflicting defines are diagnosed.

## Supported RTL

| Construct | Supported subset |
|---|---|
| Definitions | Named modules and interfaces, multiple definitions per file, duplicate detection |
| Ports/signals | ANSI declarations, common scalar net/variable keywords, one packed range, inherited comma declarations |
| Instances | One named instance per statement; named, positional, implicit and unambiguous wildcard bindings |
| Parameters | Basic integer expressions, decimal and known based literals, named/positional overrides, localparam evaluation |
| Connectivity | Declared signal references, fixed bit/part selections, fan-out, top-level directions, bidirectional endpoints, exact-width bindings, open ports and direct input constants |
| Interfaces | Simple members and direction/name modports, interface instances and typed interface ports, masks |
| Procedural logic (PL) | Whole-signal assignments, simple operators, event controls, nested `begin/end` and `if/else` in `always*`/`initial`; static read/write boundaries, not runtime guarantees |
| Port expressions | Basic whole-signal input expressions become a PL boundary, not a fictional direct net |

Unsupported or incomplete: general preprocessing (`include`, conditional compilation, inline macro definitions), non-ANSI declarations, user-defined types, unpacked/multidimensional arrays, multiple instances per statement, implicit resizing, full signed and vector-orientation semantics, indexed part selects, concatenations, procedural loops/case, tasks/functions/calls, generate elaboration, package imports, interface header connections and generic interfaces. A configured decimal object-like macro can be substituted; unsupported directives make the analysis unreliable. Unknown or partially understood source produces diagnostics and uncertain or stale diagrams rather than confirmed connections.

The router is orthogonal and intentionally basic: crossings, overlap, and dense or multi-driver diagrams can require manual adjustment. No obstacle-avoidance engine or compiler-grade elaboration is included. Source limits: 500 files, 12 million UTF-16 units total, 500,000 tokens per file, 100 filelists with nesting limit 16. The VS Code host and large SVG diagrams need additional profiling.

## Layout files

`source.sv.yepbd.json` contains only schema version, module identity, user positions, interface collapse overrides and route waypoints. The schema is `schemas/layout.schema.json`. Semantic models and RTL are never stored. Explicit Save writes the sidecar; pointer movement does not. Malformed files or externally changed files are never silently overwritten; explicit replacement confirmation is required. The baseline check is not an atomic filesystem compare-and-swap. Local workspace state stores viewport preferences and recovery drafts (visual metadata plus a sidecar fingerprint); no source text or connectivity. Recovery is best effort, not a guarantee against process termination or storage failure. Save important layouts explicitly.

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

In the v0.2.0 delivery environment: 32 Node tests passed, strict core/webview TypeScript compilation passed, and the Chromium renderer smoke test passed (mocked VS Code bridge). Full host type check, official packaging, GitHub workflow execution and desktop integration were blocked locally by unavailable npm registry access and missing VS Code. Windows/macOS support and installed offline operation remain unverified.

After a successful GitHub build, install its VSIX on desktop VS Code, disconnect the network, open the bundled example and select `top`. Drag a block and route, collapse a group, filter issues, navigate to an instance, save and reopen the layout, edit RTL and observe refresh. Confirm the source file is byte-identical after graphical operations and no sidecar is created until Save (test on a copy of the source without its bundled sidecar). Check malformed/external sidecars and reopening an unsaved draft. These manual checks are required before treating the release as production-qualified.

MIT license. No vendor tools or additional VS Code extensions are required at runtime.
