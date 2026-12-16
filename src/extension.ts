import * as vscode from 'vscode';
import { analyze, modulesIn, parseProject } from './analyzer';
import { emptyLayout, emptyMetadata, groupKey, parseMetadata, point, pruneLayout, record, routeKey, serializeMetadata, viewport } from './layout';
import { Design, Metadata, ToView, Viewport } from './model';
import { signalEntries, instanceEntries } from './display';
import { resolve } from './resolver';
const TYPE = 'yepbd.blockDesign';
interface Session {
    document: vscode.TextDocument;
    panels: Set<vscode.WebviewPanel>;
    metadata: Metadata;
    baseline: string | undefined;
    invalid: boolean;
    dirty: boolean;
    revision: number;
    design?: Design;
    modules: string[];
    module: string;
    stale: boolean;
    relevant: Set<string>;
    sources: Map<string, string>;
    timer?: ReturnType<typeof setTimeout>;
    saving: boolean;
    loading: Promise<void>;
    viewport?: Viewport;
}
class Provider implements vscode.CustomTextEditorProvider, vscode.Disposable {
    private sessions = new Map<string, Session>();
    private active: Session | undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly problems = vscode.languages.createDiagnosticCollection('YepBD');
    constructor(private readonly context: vscode.ExtensionContext) {
        const changed = (uri: vscode.Uri) => { for (const s of this.sessions.values())
            if (s.panels.size && (s.relevant.has(uri.toString()) || s.document.uri.toString() === uri.toString() ||
                (/\.(sv|svh|v|f)$/i.test(uri.path) && !!vscode.workspace.getWorkspaceFolder(uri) &&
                    vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() === vscode.workspace.getWorkspaceFolder(s.document.uri)?.uri.toString())))
                this.schedule(s); };
        this.disposables.push(vscode.workspace.onDidChangeTextDocument(e => { if (!e.contentChanges.length) return; for (const s of this.sessions.values()) if (s.panels.size && s.relevant.has(e.document.uri.toString())) this.schedule(s); }), vscode.workspace.onDidSaveTextDocument(d => changed(d.uri)), vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('yepbd'))
            for (const s of this.sessions.values())
                if (s.panels.size)
                    this.schedule(s); }), vscode.workspace.onDidGrantWorkspaceTrust(() => { for (const s of this.sessions.values())
            if (s.panels.size)
                this.schedule(s); }));
        const watcher = vscode.workspace.createFileSystemWatcher('**/*.{sv,svh,v,f}');
        this.disposables.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
    }
    private sidecar(s: Session) { return s.document.uri.with({ path: s.document.uri.path + '.yepbd.json' }); }
    private async readSidecar(s: Session): Promise<string | undefined> { try {
        const uri = this.sidecar(s), stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > 2000000)
            throw Error('Layout exceeds 2 MB');
        return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    }
    catch (e) {
        if (e instanceof vscode.FileSystemError && e.code === 'FileNotFound')
            return undefined;
        throw e;
    } }
    private async load(s: Session) { try {
        s.baseline = await this.readSidecar(s);
        if (s.baseline !== undefined)
            s.metadata = parseMetadata(s.baseline);
    }
    catch (e) {
        s.invalid = true;
        void vscode.window.showWarningMessage(`YepBD: layout not applied: ${String(e)}. Existing file will not be overwritten.`);
    } }
    async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
        const key = document.uri.toString();
        let s = this.sessions.get(key);
        if (!s) {
            s = { document, panels: new Set(), metadata: emptyMetadata(), baseline: undefined, invalid: false, dirty: false, revision: 0, modules: [], module: '', stale: false, relevant: new Set([key]), sources: new Map(), saving: false, loading: Promise.resolve(), viewport: undefined };
            this.sessions.set(key, s);
            s.loading = this.load(s);
        }
        const state = s;
        state.document = document;
        state.panels.add(panel);
        this.active = state;
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media'), vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'web')] };
        const base = this.context.extensionUri;
        const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(base, 'media', 'index.html')));
        const csp = `default-src 'none'; script-src ${panel.webview.cspSource}; style-src ${panel.webview.cspSource}; img-src ${panel.webview.cspSource}; connect-src 'none';`;
        panel.webview.html = html.replace('{{CSP}}', csp).replace('{{CSS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'media', 'style.css')).toString()).replace('{{JS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'dist', 'web', 'webview', 'main.js')).toString());
        const messages = panel.webview.onDidReceiveMessage((m: unknown) => { void this.receive(state, m).catch(e => void vscode.window.showErrorMessage(`YepBD: ${String(e)}`)); });
        const visibility = panel.onDidChangeViewState(e => { if (e.webviewPanel.active)
            this.active = state; });
        panel.onDidDispose(() => { messages.dispose(); visibility.dispose(); state.panels.delete(panel); if (!state.panels.size) {
            clearTimeout(state.timer);
            state.revision++;
            if (this.active === state)
                this.active = undefined;
            if (state.dirty) {
                state.design = undefined;
                state.sources.clear();
                void this.closeDirty(state, key);
            }
            else
                this.sessions.delete(key);
            this.publishProblems();
        } });
        await state.loading;
        if (!state.panels.has(panel))
            return;
        this.schedule(state, 0);
    }
    private async closeDirty(s: Session, key: string) {
        const choice = await vscode.window.showWarningMessage(`YepBD: unsaved layout for ${s.document.fileName}.`, { modal: true }, 'Save Layout', 'Discard Layout');
        if (s.panels.size) return;
        if (choice === 'Save Layout') await this.save(s);
        else if (choice === 'Discard Layout') s.dirty = false;
        // If cancelled or saving failed, retain the layout in RAM until reopening.
        if (!s.dirty && !s.panels.size && this.sessions.get(key) === s) this.sessions.delete(key);
    }
    private post(s: Session, m: ToView) { for (const p of s.panels)
        void p.webview.postMessage(m); }
    private layout(s: Session) { return s.metadata.modules[s.module] ?? (s.metadata.modules[s.module] = emptyLayout()); }
    private send(s: Session) { if (s.design) this.post(s, { type: 'design', revision: s.revision, design: s.design, modules: s.modules, layout: s.metadata.modules[s.design.module] ?? emptyLayout(), dirty: s.dirty, stale: s.stale, viewport: s.viewport }); }
    private schedule(s: Session, delay = 180) { clearTimeout(s.timer); const revision = ++s.revision; if (s.design) {
        s.stale = true;
        this.send(s);
    } s.timer = setTimeout(() => void this.refresh(s, revision), delay); }
    private async refresh(s: Session, revision: number) { try {
        await s.loading;
        const context = await resolve(s.document);
        if (revision !== s.revision || !s.panels.size)
            return;
        // Documents that became relevant during resolution can change before their first analysis.
        if ([...context.versions].some(([uri, version]) => vscode.workspace.textDocuments.find(d=>d.uri.toString()===uri)?.version !== version)) {
            this.schedule(s); return;
        }
        s.relevant = context.uris;
        s.sources = new Map(context.sources.map(source => [source.uri, source.text]));
        const p = parseProject(context.sources, context.macros);
        p.diagnostics.push(...context.diagnostics);
        const modules = modulesIn(p, s.document.uri.toString());
        const chosen = modules.includes(s.module) ? s.module : modules.includes('top') ? 'top' : modules.at(-1);
        if (!chosen || p.unreliableSources.has(s.document.uri.toString())) {
            s.stale = true;
            s.modules = modules;
            if (s.design) {
                s.design = { ...s.design, diagnostics: p.diagnostics };
                this.send(s);
            }
            else {
                this.post(s, { type: 'status', message: 'No reliable module available; see Problems.' });
                s.design = { module: s.module, nodes: [], nets: [], issues: [], diagnostics: p.diagnostics, reliable: false };
                this.send(s);
            }
            this.publishProblems();
            return;
        }
        const design = analyze(p, s.document.uri.toString(), chosen);
        if (context.diagnostics.some(d=>d.severity !== 'info')) {
            for (const n of design.nets)
                n.uncertain = true;
            for (const issue of design.issues)
                if (issue.status !== 'Open port')
                    issue.status = 'Unknown connectivity';
        }
        if (revision !== s.revision)
            return;
        s.modules = modules;
        s.module = chosen;
        s.design = design;
        s.stale = false;
        // Do not discard saved positions on partially understood intermediate RTL edits.
        if (design.reliable && !design.nets.some(n => n.uncertain && n.kind !== 'reference') && !design.diagnostics.some(d => d.severity !== 'info'))
            s.metadata.modules[chosen] = pruneLayout(this.layout(s), design);
        this.send(s);
        this.publishProblems();
    }
    catch (e) {
        if (revision !== s.revision)
            return;
        s.stale = true;
        this.send(s);
        this.post(s, { type: 'status', message: `STALE — ${String(e)}` });
    } }
    private publishProblems() { this.problems.clear(); const grouped = new Map<string, vscode.Diagnostic[]>(); const seen = new Set<string>(); for (const s of this.sessions.values())
        if (s.panels.size)
            for (const d of s.design?.diagnostics ?? []) {
                const k = JSON.stringify(d);
                if (seen.has(k))
                    continue;
                seen.add(k);
                const doc = vscode.workspace.textDocuments.find(x => x.uri.toString() === d.location.uri);
                const text = s.sources.get(d.location.uri);
                if (!doc && text === undefined)
                    continue;
                const pos = (offset: number) => { if (doc)
                    return doc.positionAt(offset); const prefix = text!.slice(0, offset), lines = prefix.split(/\r\n|\r|\n/); return new vscode.Position(lines.length - 1, lines.at(-1)!.length); };
                const range = new vscode.Range(pos(d.location.start), pos(d.location.end));
                const item = new vscode.Diagnostic(range, d.message, d.severity === 'error' ? vscode.DiagnosticSeverity.Error : d.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
                item.source = 'YepBD';
                const a = grouped.get(d.location.uri) ?? [];
                a.push(item);
                grouped.set(d.location.uri, a);
            } for (const [uri, ds] of grouped)
        this.problems.set(vscode.Uri.parse(uri), ds); }
    private async receive(s: Session, m: unknown) {
        if (!record(m) || typeof m.type !== 'string')
            return;
        switch (m.type) {
            case 'ready':
                if (s.design)
                    this.send(s);
                else
                    this.schedule(s, 0);
                return;
            case 'refresh':
                this.schedule(s, 0);
                return;
            case 'save':
                await this.save(s);
                return;
            case 'reset':
                await this.reset(s);
                return;
            case 'select':
                if (typeof m.module === 'string' && s.modules.includes(m.module)) {
                    s.module = m.module;
                    this.schedule(s, 0);
                }
                return;
            case 'viewport':
                if (viewport(m.viewport)) {
                    s.viewport = m.viewport;
                }
                return;
        }
        if (!s.design || s.stale || m.revision !== s.revision)
            return;
        const l = this.layout(s);
        let changed = false;
        if (m.type === 'move' && typeof m.node === 'string' && s.design.nodes.some(n => n.id === m.node) && point(m.point)) {
            l.positions[m.node] = { x: m.point.x, y: m.point.y };
            changed = true;
        }
        else if (m.type === 'collapse' && typeof m.key === 'string' && typeof m.collapsed === 'boolean' && s.design.nodes.some(n => n.ports.some(p => p.group && groupKey(n.id, p.group) === m.key))) {
            l.collapsed[m.key] = m.collapsed;
            changed = true;
        }
        else if (m.type === 'route' && typeof m.key === 'string' && Array.isArray(m.points) && m.points.length <= 100 && m.points.every(point) && s.design.nets.some(n => n.endpoints.some(e => routeKey(n.id, e.port) === m.key))) {
            l.routes[m.key] = m.points.map(p => ({ x: p.x, y: p.y }));
            changed = true;
        }
        else if (m.type === 'mask' && typeof m.key === 'string' && typeof m.masked === 'boolean' && [...signalEntries(s.design), ...instanceEntries(s.design)].some(e => e.key === m.key)) {
            if (m.masked) l.masks[m.key] = true;
            else delete l.masks[m.key];
            changed = true;
        }
        else if (m.type === 'navigate') {
            const location = typeof m.node === 'string' ? s.design.nodes.find(n => n.id === m.node && n.kind === 'instance')?.location : typeof m.signal === 'string' ? signalEntries(s.design).find(e => e.key === m.signal)?.location : undefined;
            if (!location)
                return;
            const revision = s.revision;
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(location.uri));
            if (revision !== s.revision || s.stale || doc.getText() !== s.sources.get(location.uri))
                return;
            const existing = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === doc.uri.toString());
            const editor = await vscode.window.showTextDocument(doc, { viewColumn: existing?.viewColumn ?? vscode.ViewColumn.Beside, preserveFocus: false, preview: false });
            if (revision !== s.revision || s.stale || doc.getText() !== s.sources.get(location.uri))
                return;
            const range = new vscode.Range(doc.positionAt(location.start), doc.positionAt(location.end));
            editor.selection = new vscode.Selection(range.start, range.end);
            editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
        if (changed) {
            s.dirty = true;
            this.post(s, { type: 'layout', revision: s.revision, module: s.module, layout: l, dirty: true });
        }
    }
    async save(s = this.active) { if (!s || !s.dirty || s.saving)
        return; if (!vscode.workspace.isTrusted || s.document.uri.scheme !== 'file') {
        void vscode.window.showWarningMessage('YepBD: layout saving requires a trusted local workspace.');
        return;
    } s.saving = true; try {
        const current = await this.readSidecar(s);
        const open = vscode.workspace.textDocuments.find(d=>d.uri.toString()===this.sidecar(s).toString());
        if (open?.isDirty) throw Error('Save or close the manually edited sidecar first');
        if (s.invalid || current !== s.baseline) {
            const choice = await vscode.window.showWarningMessage('YepBD: the existing layout is invalid or changed externally. Replace it with the current layout?', {modal:true}, 'Replace Layout');
            if (choice !== 'Replace Layout') return;
            if (await this.readSidecar(s) !== current || open?.isDirty) throw Error('Layout changed again; existing file preserved');
        }
        const text = serializeMetadata(s.metadata);
        if (new TextEncoder().encode(text).length > 2000000) throw Error('Layout exceeds 2 MB; not saved');
        await vscode.workspace.fs.writeFile(this.sidecar(s), new TextEncoder().encode(text));
        s.baseline = text;
        s.invalid = false;
        s.dirty = serializeMetadata(s.metadata) !== text;
        this.post(s, { type: 'layout', revision: s.revision, module: s.design?.module ?? s.module, layout: s.metadata.modules[s.design?.module ?? s.module] ?? emptyLayout(), dirty: s.dirty });
    }
    catch (e) {
        void vscode.window.showErrorMessage(`YepBD: ${String(e)}`);
    }
    finally {
        s.saving = false;
    } }
    async reset(s = this.active) { if (!s || !s.module || s.stale)
        return; const targetModule = s.module; if (await vscode.window.showWarningMessage(`Reset layout for ${targetModule}?`, { modal: true }, 'Reset') !== 'Reset')
        return; s.metadata.modules[targetModule] = emptyLayout(); s.dirty = true; if (s.module === targetModule && !s.stale) this.post(s, { type: 'layout', revision: s.revision, module: s.module, layout: this.layout(s), dirty: true, reset: true }); else this.send(s); }
    refreshActive() { if (this.active)
        this.schedule(this.active, 0); }
    fitActive() { if (this.active)
        this.post(this.active, { type: 'fit' }); }
    dispose() { for (const s of this.sessions.values())
        clearTimeout(s.timer); this.disposables.forEach(d => d.dispose()); this.problems.dispose(); }
}
export function activate(context: vscode.ExtensionContext) { const provider = new Provider(context); context.subscriptions.push(provider, vscode.window.registerCustomEditorProvider(TYPE, provider, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }), vscode.commands.registerCommand('yepbd.open', async (uri?: vscode.Uri) => { const target = uri ?? vscode.window.activeTextEditor?.document.uri; if (target?.path.endsWith('.sv'))
    await vscode.commands.executeCommand('vscode.openWith', target, TYPE, vscode.ViewColumn.Beside);
else
    void vscode.window.showInformationMessage('YepBD: select a SystemVerilog .sv document.'); }), vscode.commands.registerCommand('yepbd.save', () => provider.save()), vscode.commands.registerCommand('yepbd.reset', () => provider.reset()), vscode.commands.registerCommand('yepbd.refresh', () => provider.refreshActive()), vscode.commands.registerCommand('yepbd.fit', () => provider.fitActive())); }
