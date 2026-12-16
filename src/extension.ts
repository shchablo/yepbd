import * as vscode from 'vscode';
import { analyze, modulesIn, parseProject } from './analyzer';
import { emptyLayout, emptyMetadata, groupKey, parseMetadata, point, pruneLayout, record, routeKey, sectionKey, serializeMetadata, viewport } from './layout';
import { Design, Layout, Metadata, ToView } from './model';
import { layoutPath, sourcePath } from './paths';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { signalEntries } from './display';
import { resolve } from './resolver';
const TYPE = 'yepbd.blockDesign', LAYOUT_TYPE = 'yepbd.layout';
interface Destination { uri: vscode.Uri; module: string; }
function projectRoot(uri: vscode.Uri) { return vscode.workspace.getWorkspaceFolder(uri)?.uri ?? uri.with({path: path.posix.dirname(uri.path)}); }
function relativeTo(root: vscode.Uri, uri: vscode.Uri) { return path.posix.relative(root.path,uri.path); }
function sidecarFor(uri: vscode.Uri) { const root=projectRoot(uri), relative=layoutPath(relativeTo(root,uri)); if(!relative) throw Error('Invalid SystemVerilog source path'); return vscode.Uri.joinPath(root,...relative.split('/')); }
function sourceFor(uri:vscode.Uri):vscode.Uri {
    const folder=vscode.workspace.getWorkspaceFolder(uri);
    const marker=uri.path.lastIndexOf('/tmp/yepbd/');
    const root=folder?.uri ?? (marker>=0 ? uri.with({path:uri.path.slice(0,marker)||'/'}) : undefined);
    const relative=root&&sourcePath(relativeTo(root,uri));
    if(!root||!relative)throw Error('Open a .yepbd file from the project tmp/yepbd folder');
    return vscode.Uri.joinPath(root,...relative.split('/'));
}
// Never follow a symlink outside the chosen project for metadata writes.
async function ensureLayoutDirectory(uri:vscode.Uri,target:vscode.Uri){
    const root=projectRoot(uri), rootReal=await fs.realpath(root.fsPath);
    const within=(actual:string)=>{const rel=path.relative(rootReal,actual);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
    let current=root.fsPath;
    for(const segment of relativeTo(root,target).split('/').slice(0,-1)){current=path.join(current,segment);try{const info=await fs.lstat(current);if(!info.isDirectory()||info.isSymbolicLink())throw Error('Unsafe layout directory: '+current);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;await fs.mkdir(current);}}
    if(!within(await fs.realpath(current)))throw Error('Layout directory escapes project');
    try{if((await fs.lstat(target.fsPath)).isSymbolicLink())throw Error('Layout is a symbolic link');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
}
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
    legacy?: {uri:vscode.Uri; text:string};
    parents: Destination[];
    history: Map<string,{undo:Layout[];redo:Layout[]}>;
    pendingReveal?: number;
}
class Provider implements vscode.CustomTextEditorProvider, vscode.Disposable {
    private sessions = new Map<string, Session>();
    private active: Session | undefined;
    private pending = new Map<string,{module:string;parents:Destination[];reveal?:number}>();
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
    private sidecar(s: Session) { return sidecarFor(s.document.uri); }
    private async readSidecar(s: Session, uri = this.sidecar(s)): Promise<string | undefined> { try {
        const stat = await vscode.workspace.fs.stat(uri);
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
        if (s.baseline !== undefined) s.metadata = parseMetadata(s.baseline);
        else if(vscode.workspace.isTrusted && s.document.uri.scheme==='file') {
            for(const uri of [s.document.uri.with({path:s.document.uri.path+'.yepbd.json'}),s.document.uri.with({path:s.document.uri.path.replace(/\.sv$/i,'.yepbd')})]){
                const text=await this.readSidecar(s,uri);if(text===undefined)continue;
                s.metadata=parseMetadata(text);s.legacy={uri,text};s.dirty=true;break;
            }
        }
    }
    catch (e) {
        s.invalid = true;
        void vscode.window.showWarningMessage(`YepBD: layout not applied: ${String(e)}. Existing file will not be overwritten.`);
    } }
    async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
        if(document.uri.path.endsWith('.yepbd')) document=await vscode.workspace.openTextDocument(sourceFor(document.uri));
        const key = document.uri.toString();
        const requested=this.pending.get(key);this.pending.delete(key);
        let s = this.sessions.get(key);
        if (!s) {
            s = { document, panels: new Set(), metadata: emptyMetadata(), baseline: undefined, invalid: false, dirty: false, revision: 0, modules: [], module: '', stale: false, relevant: new Set([key]), sources: new Map(), saving: false, loading: Promise.resolve(), parents: [], history: new Map() };
            this.sessions.set(key, s);
            s.loading = this.load(s);
        }
        const state = s;
        state.document = document;
        if(requested){state.module=requested.module;state.parents=requested.parents;state.pendingReveal=requested.reveal;}
        state.panels.add(panel);
        this.active = state;
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media'), vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'web')] };
        const base = this.context.extensionUri;
        const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(base, 'media', 'index.html')));
        const csp = `default-src 'none'; script-src ${panel.webview.cspSource}; style-src ${panel.webview.cspSource}; img-src ${panel.webview.cspSource}; connect-src 'none';`;
        panel.webview.html = html.replace('{{CSP}}', csp).replace('{{CSS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'media', 'style.css')).toString()).replace('{{JS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'dist', 'web', 'webview', 'main.js')).toString());
        const messages = panel.webview.onDidReceiveMessage((m: unknown) => { void this.receive(state, m).catch(e => void vscode.window.showErrorMessage(`YepBD: ${String(e)}`)); });
        const visibility = panel.onDidChangeViewState(e => { if (e.webviewPanel.active) this.active=state; if(e.webviewPanel.visible) this.send(state); });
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
    private send(s: Session) { if (s.design) this.post(s, { type: 'design', revision: s.revision, design: s.design, modules: s.modules, layout: s.metadata.modules[s.design.module] ?? emptyLayout(), dirty: s.dirty, stale: s.stale, viewport: s.metadata.modules[s.design.module]?.viewport, canBack: s.parents.length>0 }); }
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
        if(s.pendingReveal!==undefined){const offset=s.pendingReveal;s.pendingReveal=undefined;const node=design.nodes.find(n=>n.kind==='instance'&&n.location.start<=offset&&offset<=n.location.end);const signal=signalEntries(design).find(i=>i.location?.uri===s.document.uri.toString()&&i.location.start<=offset&&offset<=i.location.end);if(node)this.post(s,{type:'reveal',node:node.id});else if(signal)this.post(s,{type:'reveal',signal:signal.key});}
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
    private cloneLayout(l:Layout):Layout {return parseMetadata(serializeMetadata({version:1,modules:{current:l}})).modules.current;}
    private history(s:Session){let h=s.history.get(s.module);if(!h){h={undo:[],redo:[]};s.history.set(s.module,h);}return h;}
    private changed(s:Session, before:Layout){const h=this.history(s);h.undo.push(before);if(h.undo.length>40)h.undo.shift();h.redo=[];s.dirty=true;this.sendLayout(s);}
    private sendLayout(s:Session, reset=false){this.post(s,{type:'layout',revision:s.revision,module:s.module,layout:this.layout(s),dirty:s.dirty,reset});}
    private undo(s:Session,redo:boolean){if(!s.design||s.stale)return;const h=this.history(s),from=redo?h.redo:h.undo,to=redo?h.undo:h.redo;const next=from.pop();if(!next)return;to.push(this.cloneLayout(this.layout(s)));s.metadata.modules[s.module]=next;s.dirty=true;this.sendLayout(s,true);}
    async openDestination(dest:Destination,parents:Destination[]=[],reveal?:number,column=vscode.ViewColumn.Active){
        const key=dest.uri.toString(),existing=this.sessions.get(key);
        if(existing?.panels.size){existing.module=dest.module;existing.parents=parents;existing.pendingReveal=reveal;[...existing.panels][0].reveal(undefined,false);this.schedule(existing,0);return;}
        this.pending.set(key,{module:dest.module,parents,reveal});
        try{await vscode.commands.executeCommand('vscode.openWith',dest.uri,TYPE,column,{preview:false});}catch(e){this.pending.delete(key);throw e;}
    }
    async revealSource(editor:vscode.TextEditor){const uri=editor.document.uri,offset=editor.document.offsetAt(editor.selection.active);const context=await resolve(editor.document),p=parseProject(context.sources,context.macros);const modules=modulesIn(p,uri.toString());const mod=modules.find(name=>{const d=analyze(p,uri.toString(),name);return d.nodes.some(n=>n.kind==='instance'&&n.location.start<=offset&&offset<=n.location.end)||signalEntries(d).some(i=>i.location?.uri===uri.toString()&&i.location.start<=offset&&offset<=i.location.end);});await this.openDestination({uri,module:mod??''},[],offset,vscode.ViewColumn.Beside);}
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
                if(s.design&&!s.stale&&m.revision===s.revision&&m.module===s.module&&record(m.positions)&&Object.keys(m.positions).length<=s.design.nodes.length&&Object.entries(m.positions).every(([id,p])=>s.design!.nodes.some(n=>n.id===id)&&point(p))&&viewport(m.viewport)){const l=this.layout(s);for(const[id,p]of Object.entries(m.positions))if(point(p))l.positions[id]={x:p.x,y:p.y};l.viewport={x:m.viewport.x,y:m.viewport.y,zoom:m.viewport.zoom};s.dirty=true;}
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
                if (viewport(m.viewport) && s.design && !s.stale && m.revision===s.revision && m.module===s.module) {
                    const l=this.layout(s);const v=m.viewport;
                    if(!l.viewport||l.viewport.x!==v.x||l.viewport.y!==v.y||l.viewport.zoom!==v.zoom){l.viewport={x:v.x,y:v.y,zoom:v.zoom};s.dirty=true;this.post(s,{type:'dirty',dirty:true});}
                }
                return;
            case 'back': {const parent=s.parents.at(-1);if(parent)await this.openDestination(parent,s.parents.slice(0,-1));return;}
            case 'undo': case 'redo': this.undo(s,m.type==='redo');return;
        }
        if (!s.design || s.stale || m.revision !== s.revision)
            return;
        const l = this.layout(s);
        const before = ['move','collapse','route','mask','positions','masks'].includes(m.type)?this.cloneLayout(l):undefined;
        let changed = false;
        if (m.type === 'move' && typeof m.node === 'string' && s.design.nodes.some(n => n.id === m.node) && point(m.point)) {
            l.positions[m.node] = { x: m.point.x, y: m.point.y };
            changed = true;
        }
        else if (m.type === 'collapse' && typeof m.key === 'string' && typeof m.collapsed === 'boolean' && s.design.nodes.some(n => [sectionKey(n.id,'params'), sectionKey(n.id,'signals:left'), sectionKey(n.id,'signals:right'), ...n.ports.filter(p => p.group).map(p => groupKey(n.id, p.group!))].includes(m.key))) {
            l.collapsed[m.key] = m.collapsed;
            changed = true;
        }
        else if (m.type === 'route' && typeof m.key === 'string' && Array.isArray(m.points) && m.points.length <= 100 && m.points.every(point) && s.design.nets.some(n => n.endpoints.some(e => routeKey(n.id, e.port) === m.key))) {
            l.routes[m.key] = m.points.map(p => ({ x: p.x, y: p.y }));
            changed = true;
        }
        else if (m.type === 'mask' && typeof m.key === 'string' && typeof m.masked === 'boolean' && signalEntries(s.design).some(e => e.key === m.key)) {
            if (m.masked) l.masks[m.key] = true;
            else delete l.masks[m.key];
            changed = true;
        }
        else if(m.type==='positions'&&record(m.positions)&&Object.keys(m.positions).length<=s.design.nodes.length&&Object.entries(m.positions).every(([id,p])=>s.design!.nodes.some(n=>n.id===id)&&point(p))){
            for(const [id,p] of Object.entries(m.positions))if(point(p))l.positions[id]={x:p.x,y:p.y};
            if(m.clearRoutes===true)l.routes=Object.create(null);changed=true;
        }
        else if(m.type==='masks'&&Array.isArray(m.keys)&&typeof m.masked==='boolean'){
            const valid=new Set(signalEntries(s.design).map(e=>e.key));
            if(m.keys.length>valid.size||!m.keys.every(k=>typeof k==='string'&&valid.has(k)))return;
            for(const k of m.keys){if(m.masked)l.masks[k]=true;else delete l.masks[k];}changed=true;
        }
        else if(m.type==='openChild'&&typeof m.node==='string'){
            const child=s.design.nodes.find(n=>n.id===m.node&&n.kind==='instance');if(!child?.definition)return;
            const uri=vscode.Uri.parse(child.definition.uri),doc=await vscode.workspace.openTextDocument(uri);
            if(s.revision!==m.revision||s.stale||doc.getText()!==s.sources.get(uri.toString()))return;
            await this.openDestination({uri,module:child.type},[...s.parents,{uri:s.document.uri,module:s.module}].slice(-50));
        }
        else if(m.type==='export'&&typeof m.svg==='string'&&m.svg.length<5000000&&m.svg.startsWith('<svg')){
            // SVG is constructed from our own SVG DOM; reject script, external references and event attributes.
            if(/<\s*(?:script|foreignObject|iframe|image|use|a)\b|\son[a-z]+\s*=|(?:href|src)\s*=|url\s*\(/i.test(m.svg))return;
            const target=await vscode.window.showSaveDialog({filters:{SVG:['svg']},defaultUri:s.document.uri.with({path:s.document.uri.path.replace(/\.sv$/i,'.svg')})});
            if(target&&vscode.workspace.isTrusted)await vscode.workspace.fs.writeFile(target,new TextEncoder().encode(m.svg));
        }
        else if (m.type === 'navigate') {
            const node = typeof m.node === 'string' ? s.design.nodes.find(n => n.id === m.node && n.kind === 'instance') : undefined;
            const location = typeof m.node === 'string' ? (m.definition === true ? node?.definition : node?.location) : typeof m.signal === 'string' ? signalEntries(s.design).find(e => e.key === m.signal)?.location : undefined;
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
        if (changed && before) this.changed(s,before);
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
        await ensureLayoutDirectory(s.document.uri,this.sidecar(s));
        await vscode.workspace.fs.writeFile(this.sidecar(s), new TextEncoder().encode(text));
        if(s.legacy){const legacy=s.legacy;s.legacy=undefined;void Promise.resolve(vscode.window.showInformationMessage(`YepBD: migrated layout to ${this.sidecar(s).fsPath}. Old layout retained as backup.`,'Remove old layout')).then(async choice=>{if(choice==='Remove old layout'&&await this.readSidecar(s,legacy.uri)===legacy.text&&!vscode.workspace.textDocuments.some(d=>d.uri.toString()===legacy.uri.toString()&&d.isDirty))await vscode.workspace.fs.delete(legacy.uri);}).catch(e=>void vscode.window.showWarningMessage(String(e)));}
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
        return; const before=this.cloneLayout(s.metadata.modules[targetModule]??emptyLayout()); s.metadata.modules[targetModule] = emptyLayout(); s.dirty = true; if(s.module===targetModule&&!s.stale){const h=this.history(s);h.undo.push(before);if(h.undo.length>40)h.undo.shift();h.redo=[];this.sendLayout(s,true);} else this.send(s); }
    requestSave() { if (this.active) this.post(this.active, { type: 'requestSave' }); }
    refreshActive() { if (this.active)
        this.schedule(this.active, 0); }
    fitActive() { if (this.active)
        this.post(this.active, { type: 'fit' }); }
    dispose() { for (const s of this.sessions.values())
        clearTimeout(s.timer); this.disposables.forEach(d => d.dispose()); this.problems.dispose(); }
}
export function activate(context: vscode.ExtensionContext) { const provider = new Provider(context); context.subscriptions.push(provider, vscode.window.registerCustomEditorProvider(TYPE, provider, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }), vscode.window.registerCustomEditorProvider(LAYOUT_TYPE, provider, {webviewOptions:{retainContextWhenHidden:true},supportsMultipleEditorsPerDocument:true}), vscode.commands.registerCommand('yepbd.reveal', async()=>{const editor=vscode.window.activeTextEditor;if(editor&&/\.sv$/i.test(editor.document.uri.path))await provider.revealSource(editor);}), vscode.commands.registerCommand('yepbd.open', async (uri?: vscode.Uri) => { const target = uri ?? vscode.window.activeTextEditor?.document.uri; if (target && /\.sv$/i.test(target.path))
    await vscode.commands.executeCommand('vscode.openWith', target, TYPE, vscode.ViewColumn.Beside);
else
    void vscode.window.showInformationMessage('YepBD: select a SystemVerilog .sv document.'); }), vscode.commands.registerCommand('yepbd.save', () => provider.requestSave()), vscode.commands.registerCommand('yepbd.reset', () => provider.reset()), vscode.commands.registerCommand('yepbd.refresh', () => provider.refreshActive()), vscode.commands.registerCommand('yepbd.fit', () => provider.fitActive())); }
