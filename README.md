# YepBD — SystemVerilog Block Design

**See your RTL. Follow your signals. Understand your design.**

YepBD turns existing SystemVerilog into interactive block diagrams directly in Visual Studio Code. Explore module hierarchy, trace connections and spot structural issues without leaving your editor.

Works offline, keeps your RTL untouched and remembers your view automatically. No automatic layout files in your project.

## Installation

Requires desktop Visual Studio Code 1.90 or later.

1. Download the latest `.vsix` file from the **Releases** section of this repository.
2. In VS Code, open **Extensions → … → Install from VSIX…**.
3. Select the downloaded file.

## Getting started

Open a SystemVerilog or Verilog source file (`.sv`, `.v`, `.svh`, `.vh`), right-click in the editor and select **YepBD: Open Block Design**.

- **Explore:** double-click a resolved instance to open its module definition diagram. Use **Back** to return. The definition view uses default module parameters, not a fully elaborated instance-specific hierarchy.
- **Navigate:** right-click a block or port to jump to its RTL declaration or binding. Use **Reveal in Block Design** from the text editor to highlight an object in an already open diagram. A unique port binding selects its signal; ambiguous generated bindings select the corresponding instances.
- **Trace:** select a signal to highlight its network, or use **Focus** on an instance to reduce distractions.
- **Organize:** move blocks freely on the grid, or choose **Auto Layout** from the diagram's context menu. Connections update automatically.
- **Filter:** use the bottom **Signals / Instances** panel to search, inspect and mask signals or entire instances. Right-click a block or a list entry and choose **Mask**. Restore hidden objects in the corresponding list using **Masked only** and **Unmask**. Disconnected instances and signals are masked automatically. Constants and explicit unresolved bindings stay visible for inspection. Use Unmask to keep an item visible even after refresh or reopening. Reset View State restores automatic masking. Masking changes only the view, not RTL or structural checks.
- **Inspect:** click section headings to expand or collapse signals and parameters. Signals are expanded by default; parameters are collapsed. Collapsing the bottom section hides its labels while preserving each interface, bidirectional and unresolved connection and its pin position. Blocks leave space below bottom pins for routing.

Try the bundled example design to get familiar with the interface.

## Following connections across files

Open the project folder so YepBD can find dependencies. It starts with the selected source and configured compilation files. If definitions are missing, it searches the trusted workspace and additional include directories. Use **YepBD: Refresh Diagram** after changing external sources. Duplicate candidates stay ambiguous. Standalone declarations in headers are supported. Textual include expansion and arbitrary package functions are outside the supported subset.

Choose **Export Connections** from the canvas menu to save the current module’s connectivity as JSON. It includes masked objects, ports, open bindings, uncertainty, source locations and the diagram connections. Check the report for local paths and source expressions before sharing it.

Larger drawings route in the background. You can pan, zoom and select blocks while connections are calculated. Wait for routing to finish before exporting an image.

## Reading the diagram

| Symbol | Meaning |
| --- | --- |
| Left ports | Inputs or likely inputs |
| Right ports | Outputs or likely outputs |
| Bottom ports | Whole interface objects, bidirectional or undetermined signals |
| Solid line | Resolved scalar connection or known shared interface binding |
| Dashed line | Uncertain connection or source reference |
| Thick line | Bus or whole interface connection |
| Junction dot | Connected branches |

A crossing without a junction dot does not indicate a connection. Hover over a port or wire for details.

Modules bound to the same actual interface instance share one neutral connection below their blocks. Nested instances and constant-index array elements (for example, `vif.channels[0].bfm`) have their own connections; parent objects and sibling elements are never merged. If the nested declaration cannot be resolved, an explicit static reference is still shown as unverified. Different instances of the same interface type stay separate. Interface members are hidden unless explicitly accessed through an ordinary signal port or procedural logic. Those member connections remain independent, on the matching left or right side where direction evidence is consistent. Unresolved directions stay below.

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

Right-click the diagram background and choose **Export SVG** or **Export draw.io**. SVG is useful for documentation; draw.io provides editable blocks, ports and connections in separate layers. Both exports reflect the current view, instance masks and signal masks.

## Share your layout

Right-click the diagram background and choose **Export Layout** to save a `.yepbd-layout.json` file. Send it to a colleague or commit it to your project if you want to share a preferred view.

To restore it, open the same module and choose **Import Layout**. Block positions, manual signal and instance masks (including Unmask overrides), and expanded/collapsed sections are restored. Confirm the replacement; Undo restores your previous preferences. New objects use automatic layout and obsolete settings are ignored. Connections are calculated from the recipient’s RTL. No absolute source paths or RTL contents are included. Import/export is explicit and requires a trusted workspace.

## Good to know

Open the project folder for better source discovery. If definitions are missing, check **Settings → YepBD** to specify source files, filelists or defines. Project-wide discovery and export require a trusted workspace.

YepBD reports supported structural issues in the VS Code **Problems** panel. It is not a simulator or a full SystemVerilog compiler: complex constructs and unresolved definitions may produce partial diagrams. Uncertainty is indicated rather than silently treated as a verified connection. If a route cannot be drawn safely, the affected pins are marked and the status bar reports it. Try moving blocks or using **Auto Layout**. Existing positions may be adjusted to leave sufficient routing clearance.

Your layout and display preferences are saved automatically in VS Code, locally to your workspace. Editing the diagram or an exported file never changes the RTL.

## License

Released under the MIT license.
