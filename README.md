# YepBD — SystemVerilog Block Design

**See your RTL. Follow your signals. Understand your design.**

YepBD turns existing SystemVerilog into interactive block diagrams directly in Visual Studio Code. Explore module hierarchy, trace connections and spot structural issues without leaving your editor.

Works offline, keeps your RTL untouched and remembers your view automatically. No extra layout files in your project.

## Installation

Requires desktop Visual Studio Code 1.90 or later.

1. Download the latest `.vsix` file from the **Releases** section of this repository.
2. In VS Code, open **Extensions → … → Install from VSIX…**.
3. Select the downloaded file.

## Getting started

Open a SystemVerilog (`.sv`) file, right-click in the editor and select **YepBD: Open Block Design**.

- **Explore:** double-click a resolved instance to open its internal diagram. Use **Back** to return.
- **Navigate:** right-click a block or port to jump to its RTL declaration or binding. Use **Reveal in Block Design** from the text editor to highlight an object in an already open diagram.
- **Trace:** select a signal to highlight its network, or use **Focus** on an instance to reduce distractions.
- **Organize:** move blocks freely on the grid, or choose **Auto Layout** from the diagram's context menu. Connections update automatically.
- **Filter:** use the bottom **Signals / Instances** panel to search, inspect and mask signals. Restore hidden signals with **Unmask**.
- **Inspect:** click section headings to expand or collapse signals and parameters. Signals are expanded by default; parameters are collapsed.

Try the bundled example design to get familiar with the interface.

## Reading the diagram

| Symbol | Meaning |
| --- | --- |
| Left ports | Inputs or likely inputs |
| Right ports | Outputs or likely outputs |
| Bottom ports | Bidirectional or undetermined direction |
| Solid line | Resolved connection |
| Dashed line | Uncertain connection or source reference |
| Thick line | Bus |
| Junction dot | Connected branches |

A crossing without a junction dot does not indicate a connection. Hover over a port or wire for details.

## Shortcuts

| Action | Control |
| --- | --- |
| Move blocks | Drag or arrow keys |
| Select multiple blocks | Ctrl / Cmd + click |
| Pan | Drag the background or use the middle mouse button |
| Zoom | Mouse wheel |
| Fit to view | `F` |
| Undo / Redo | Ctrl / Cmd + Z / Shift + Z |
| Clear selection and focus | Esc |

## Export

Right-click the diagram background and choose **Export SVG** or **Export draw.io**. SVG is useful for documentation; draw.io provides editable blocks, ports and connections in separate layers. Both exports reflect the current view and signal masks.

## Good to know

Open the project folder for better source discovery. If definitions are missing, check **Settings → YepBD** to specify source files, filelists or defines. Project-wide discovery and export require a trusted workspace.

YepBD reports supported structural issues in the VS Code **Problems** panel. It is not a simulator or a full SystemVerilog compiler: complex constructs and unresolved definitions may produce partial diagrams. Uncertainty is indicated rather than silently treated as a verified connection. If a route cannot be drawn safely, try moving blocks or using **Auto Layout**.

Your layout and display preferences are saved automatically in VS Code, locally to your workspace. Editing the diagram or an exported file never changes the RTL.

## License

Released under the MIT license.
