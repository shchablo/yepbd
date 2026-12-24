import * as vscode from 'vscode';
import { analyze, moduleAt, SourceIndex } from './analyzer';
import { emptyLayout, emptySource, cloneLayout, importLegacy, point, pruneLayout, record, sectionKeys, setCollapsed, viewport, WorkspaceLayouts } from './layout';
import type { SourceState } from './layout';
import { Design, Layout, ToView } from './model';
import { layoutPath } from './paths';
import * as path from 'node:path';
import { revealTarget, signalEntries, verificationDiagnostics, diagramDesign, instanceEntries } from './display';
import { resolve } from './resolver';
import { sourcePositionIndex } from './lexer';
import {layoutSuffix, layoutLimit, readLayout, writeLayout} from './portable';
const TYPE = 'yepbd.blockDesign';
interface Destination { uri: vscode.Uri; module: string; }
function projectRoot(uri: vscode.Uri) { return vscode.workspace.getWorkspaceFolder(uri)?.uri ?? uri.with({path: path.posix.dirname(uri.path)}); }
function relativeTo(root: vscode.Uri, uri: vscode.Uri) { return path.posix.relative(root.path,uri.path); }
interface Session {
    document: vscode.TextDocument;
    panels: Set<vscode.WebviewPanel>;
    metadata: SourceState;
    revision: number;
    design?: Design;
    index:SourceIndex;
    diagnosticRevision?: number;
    modules: string[];
    module: string;
    stale: boolean;
    relevant: Set<string>;
    sources: Map<string, string>;
    timer?: ReturnType<typeof setTimeout>;
    viewportTimer?: ReturnType<typeof setTimeout>;
    loading: Promise<void>;
    parents: Destination[];
    history: Map<string,{undo:Layout[];redo:Layout[]}>;
    pendingReveal?: {offset:number;version:number;module:string};
}
class Provider implements vscode.CustomTextEditorProvider, vscode.Disposable {
    private readonly store: WorkspaceLayouts;
    private sessions = new Map<string, Session>();
    private active: Session | undefined;
    private pending = new Map<string,{module:string;parents:Destination[]}>();
    private readonly disposables: vscode.Disposable[] = [];
    private readonly problems = vscode.languages.createDiagnosticCollection('YepBD');
    private readonly projections = new WeakMap<Design,Design>();
    private projection(d:Design):Design {let p=this.projections.get(d);if(!p){p=diagramDesign(d);this.projections.set(d,p);}return p;}
    constructor(private readonly context: vscode.ExtensionContext) {
        this.store = new WorkspaceLayouts(context.workspaceState.get('yepbd.views.v2'), snapshot=>context.workspaceState.update('yepbd.views.v2',snapshot), error=>{void vscode.window.showWarningMessage(`YepBD: preferences could not be saved: ${String(error)}`);});
        const changed = (uri: vscode.Uri) => { for (const s of this.sessions.values())
            if (s.panels.size && (s.relevant.has(uri.toString()) || s.document.uri.toString() === uri.toString() ||
                (/\.(sv|svh|v|vh|f)$/i.test(uri.path) && !!vscode.workspace.getWorkspaceFolder(uri) &&
                    vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() === vscode.workspace.getWorkspaceFolder(s.document.uri)?.uri.toString())))
                this.schedule(s); };
        this.disposables.push(vscode.workspace.onDidChangeTextDocument(e => { if (!e.contentChanges.length) return; for (const s of this.sessions.values()) if (s.panels.size && s.relevant.has(e.document.uri.toString())) this.schedule(s); }), vscode.workspace.onDidSaveTextDocument(d => changed(d.uri)), vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('yepbd'))
            for (const s of this.sessions.values())
                if (s.panels.size)
                    this.schedule(s); }), vscode.workspace.onDidGrantWorkspaceTrust(() => { for (const s of this.sessions.values())
            if (s.panels.size)
                this.schedule(s); }));
        const watcher = vscode.workspace.createFileSystemWatcher('**/*.{sv,svh,v,vh,f}');
        this.disposables.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
    }
    private async load(s: Session) {
        const key=s.document.uri.toString();
        if(this.store.has(key)){s.metadata=this.store.get(key);return;}
        let initial=emptySource();
        if(vscode.workspace.isTrusted&&s.document.uri.scheme==='file'&&/\.sv$/i.test(s.document.uri.path)){
            const uri=s.document.uri,root=projectRoot(uri),relative=layoutPath(relativeTo(root,uri));
            const candidates=[...(relative?[vscode.Uri.joinPath(root,...relative.split('/'))]:[]),uri.with({path:uri.path+'.yepbd.json'}),uri.with({path:uri.path.replace(/\.sv$/i,'.yepbd')})];
            for(const candidate of candidates){try{
                const stat=await vscode.workspace.fs.stat(candidate);
                if(stat.size>2000000)throw Error('Legacy layout exceeds 2 MB');
                initial=importLegacy(new TextDecoder().decode(await vscode.workspace.fs.readFile(candidate)));break;
            }catch(e){if(!(e instanceof vscode.FileSystemError&&e.code==='FileNotFound'))void vscode.window.showWarningMessage(`YepBD: legacy layout ignored: ${String(e)}`);}}
        }
        s.metadata=this.store.get(key,initial);void this.store.persist();
    }
    async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
        const key = document.uri.toString();
        const requested=this.pending.get(key);this.pending.delete(key);
        let s = this.sessions.get(key);
        if (!s) {
            s = { document, index:new SourceIndex(), panels: new Set(), metadata: emptySource(), revision: 0, modules: [], module: '', stale: false, relevant: new Set([key]), sources: new Map(), loading: Promise.resolve(), parents: [], history: new Map() };
            this.sessions.set(key, s);
            s.loading = this.load(s);
        }
        const state = s;
        state.document = document;
        if(requested){state.module=requested.module;state.parents=requested.parents;state.pendingReveal=undefined;}
        state.panels.add(panel);
        this.active = state;
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media'), vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'web')] };
        const base = this.context.extensionUri;
        const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(base, 'media', 'index.html')));
        const worker=await vscode.workspace.fs.readFile(vscode.Uri.joinPath(base,'dist','web','router.bundle.js'));
        const csp = `default-src 'none'; worker-src blob:; script-src ${panel.webview.cspSource}; style-src ${panel.webview.cspSource}; img-src ${panel.webview.cspSource}; connect-src 'none';`;
        panel.webview.html = html.replace('{{ROUTER}}',Buffer.from(worker).toString('base64')).replace('{{CSP}}', csp).replace('{{CSS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'media', 'style.css')).toString()).replace('{{JS}}', panel.webview.asWebviewUri(vscode.Uri.joinPath(base, 'dist', 'web', 'webview', 'main.js')).toString());
        const messages = panel.webview.onDidReceiveMessage((m: unknown) => { void this.receive(state, m, panel).catch(e => void vscode.window.showErrorMessage(`YepBD: ${String(e)}`)); });
        const visibility = panel.onDidChangeViewState(e => { if (e.webviewPanel.active) this.active=state;  });
        panel.onDidDispose(() => { messages.dispose(); visibility.dispose(); state.panels.delete(panel); if (!state.panels.size) {
            clearTimeout(state.timer);
            state.revision++;
            if (this.active === state)
                this.active = undefined;
            if(state.viewportTimer){clearTimeout(state.viewportTimer);void this.store.persist(key);}
            this.sessions.delete(key);this.store.release(key);
            this.publishProblems();
        } });
        await state.loading;
        if (!state.panels.has(panel))
            return;
        this.schedule(state, 0);
    }
    private post(s: Session, m: ToView) { for (const p of s.panels)
        void p.webview.postMessage(m); }
    private layout(s: Session) { return s.metadata.modules[s.module] ?? (s.metadata.modules[s.module] = emptyLayout()); }
    private send(s: Session) { if (s.design) this.post(s, { type: 'design', revision: s.revision, design: this.projection(s.design), modules: s.modules, layout: s.metadata.modules[s.design.module] ?? emptyLayout(), stale: s.stale, viewport: s.metadata.modules[s.design.module]?.viewport, canBack: s.parents.length>0 }); }
    private schedule(s: Session, delay = 180) { clearTimeout(s.timer); const hadDiagnostics=s.diagnosticRevision===s.revision,revision = ++s.revision; if (s.design && !s.stale) {
        s.stale = true;
        this.post(s,{type:'stale',revision});
    } if(hadDiagnostics)this.publishProblems();s.timer = setTimeout(() => void this.refresh(s, revision), delay); }
    private async refresh(s: Session, revision: number) { try {
        await s.loading;
        const context = await resolve(s.document,c=>{
            if(revision!==s.revision)return false;
            const r=s.index.link(c.sources,c.macros,c.primary,s.document.uri.toString(),s.module,true);
            return !!r.missing.size||!r.chosen||r.project.diagnostics.some(d=>d.severity!=='info')||
                [...r.project.definitions.values()].some(defs=>defs.some(d=>d.generates.length||d.uncertain));
        });
        if (revision !== s.revision || !s.panels.size)
            return;
        // Documents that became relevant during resolution can change before their first analysis.
        if ([...context.versions].some(([uri, version]) => vscode.workspace.textDocuments.find(d=>d.uri.toString()===uri)?.version !== version)) {
            this.schedule(s); return;
        }
        s.relevant = context.uris;
        s.sources = new Map(context.sources.map(source => [source.uri, source.text]));
        const {project:p,modules,chosen,missing}=s.index.link(context.sources,context.macros,context.primary,s.document.uri.toString(),s.module);
        p.diagnostics.push(...context.diagnostics);
        if(missing.size&&chosen){
            const location=p.definitions.get(chosen)?.[0]?.location;
            if(location)p.diagnostics.push({location,severity:'warning',message:'Unresolved dependency types ('+missing.size+'): '+[...missing].slice(0,20).join(', ')});
        }
        if (!chosen || p.unreliableSources.has(s.document.uri.toString()) || (p.definitions.get(chosen)?.filter(d=>d.kind==='module'&&d.source.uri===s.document.uri.toString()).length??0)!==1) {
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
            s.diagnosticRevision=revision;
            this.publishProblems();
            return;
        }
        const design = analyze(p, s.document.uri.toString(), chosen);
        if (missing.size)design.incomplete=true;
        if (context.diagnostics.some(d=>d.severity !== 'info')) {
            design.incomplete=true;
            for(const a of design.interfaceAttachments??[])a.uncertain=true;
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
        s.diagnosticRevision=revision;
        s.stale = false;
        // Do not discard saved positions on partially understood intermediate RTL edits.
        if (design.reliable && !design.nets.some(n => n.uncertain && n.kind !== 'reference') && !design.diagnostics.some(d => d.severity !== 'info'))
            s.metadata.modules[chosen] = pruneLayout(this.layout(s), design);
        this.send(s);
        const reveal=s.pendingReveal;s.pendingReveal=undefined;
        if(reveal&&reveal.version===s.document.version&&reveal.module===chosen){const target=revealTarget(this.projection(design),s.document.uri.toString(),reveal.offset);if(target)this.post(s,{type:'reveal',...target});}
        this.publishProblems();
    }
    catch (e) {
        if (revision !== s.revision)
            return;
        s.stale = true;
        this.send(s);
        this.post(s, { type: 'status', message: `STALE — ${String(e)}` });
    } }
    private publishProblems() {
        this.problems.clear();const grouped=new Map<string,vscode.Diagnostic[]>(),seen=new Set<string>(),open=new Map(vscode.workspace.textDocuments.map(d=>[d.uri.toString(),d]));
        for(const s of this.sessions.values()){
            if(!s.panels.size||s.diagnosticRevision!==s.revision||!s.design)continue;
            const positions=new Map<string,(offset:number)=>vscode.Position>(),invalid=new Set<string>();
            for(const d of [...s.design.diagnostics,...(!s.stale?verificationDiagnostics(s.design):[])]){
                const {uri,start,end}=d.location,text=s.sources.get(uri),k=JSON.stringify(d);
                if(seen.has(k)||invalid.has(uri)||text===undefined||start<0||end<start||end>text.length)continue;
                let pos=positions.get(uri);
                if(!pos){const doc=open.get(uri);if(doc&&doc.getText()!==text){invalid.add(uri);continue;}
                    if(doc)pos=o=>doc.positionAt(o);else {const locate=sourcePositionIndex(text);pos=o=>{const p=locate(o);return new vscode.Position(p.line,p.character);};}positions.set(uri,pos);}
                seen.add(k);
                const item=new vscode.Diagnostic(new vscode.Range(pos(start),pos(end)),d.message,d.severity==='error'?vscode.DiagnosticSeverity.Error:d.severity==='warning'?vscode.DiagnosticSeverity.Warning:vscode.DiagnosticSeverity.Information);
                item.source='YepBD';const list=grouped.get(uri)??[];list.push(item);grouped.set(uri,list);
            }
        }
        for(const [uri,ds] of grouped)this.problems.set(vscode.Uri.parse(uri),ds);
    }
    private history(s:Session){let h=s.history.get(s.module);if(!h){h={undo:[],redo:[]};s.history.set(s.module,h);}return h;}
    private changed(s:Session,before:Layout,reset=false){const h=this.history(s);h.undo.push(before);if(h.undo.length>40)h.undo.shift();h.redo=[];void this.store.persist(s.document.uri.toString());this.sendLayout(s,reset);}
    private sendLayout(s:Session,reset=false){this.post(s,{type:'layout',revision:s.revision,module:s.module,layout:this.layout(s),reset});}
    private undo(s:Session,redo:boolean){if(!s.design||s.stale)return;const h=this.history(s),from=redo?h.redo:h.undo,to=redo?h.undo:h.redo;const next=from.pop();if(!next)return;const current=this.layout(s);to.push(cloneLayout(current));const restored=pruneLayout(next,s.design);if(current.viewport)restored.viewport=current.viewport;else delete restored.viewport;s.metadata.modules[s.module]=restored;void this.store.persist(s.document.uri.toString());this.sendLayout(s);}
    async openDestination(dest:Destination,parents:Destination[]=[],column=vscode.ViewColumn.Active){
        const key=dest.uri.toString(),existing=this.sessions.get(key);
        if(existing?.panels.size){existing.module=dest.module;existing.parents=parents;existing.pendingReveal=undefined;[...existing.panels][0].reveal(undefined,false);if(existing.stale||existing.design?.module!==dest.module)this.schedule(existing,0);else this.post(existing,{type:'backState',canBack:parents.length>0});return;}
        this.pending.set(key,{module:dest.module,parents});
        try{await vscode.commands.executeCommand('vscode.openWith',dest.uri,TYPE,column,{preview:false});}catch(e){this.pending.delete(key);throw e;}
    }
    async revealSource(editor:vscode.TextEditor){
        const document=editor.document,uri=document.uri.toString(),s=this.sessions.get(uri);
        // Reveal is deliberately separate from Open Block Design. Never create an editor here.
        if(!s?.panels.size){void vscode.window.showInformationMessage('YepBD: open Block Design first.');return;}
        const offset=document.offsetAt(editor.selection.active),version=document.version;
        const showExisting=()=>{if(![...s.panels].some(p=>p.visible))[...s.panels][0]?.reveal(undefined,true);};
        const target=s.design&&!s.stale&&s.sources.get(uri)===document.getText()?revealTarget(this.projection(s.design),uri,offset):undefined;
        if(target){s.pendingReveal=undefined;showExisting();this.post(s,{type:'reveal',...target});return;}
        // The file may contain several modules or be awaiting a source refresh. Select the
        // matching module in the same editor, without changing its hierarchy/back stack.
        const revision=s.revision,context=await resolve(document);
        if(this.sessions.get(uri)!==s||!s.panels.size||s.revision!==revision||document.version!==version||document.offsetAt(editor.selection.active)!==offset)return;
        const p=s.index.link(context.sources,context.macros,context.primary,uri,s.module).project;
        if(p.unreliableSources.has(uri))return;
        const module=moduleAt(p,uri,offset);
        if(!module||!revealTarget(diagramDesign(analyze(p,uri,module)),uri,offset)){void vscode.window.showInformationMessage('YepBD: no diagram object at the cursor.');return;}
        s.module=module;s.pendingReveal={offset,version,module};showExisting();this.schedule(s,0);
    }
    private async receive(s: Session, m: unknown, origin: vscode.WebviewPanel) {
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
            case 'reset':
                if(m.revision===s.revision&&!s.stale)this.reset(s);
                return;
            case 'select':
                if (typeof m.module === 'string' && s.modules.includes(m.module)&&m.module!==s.module) {
                    s.pendingReveal=undefined;
                    s.module = m.module;
                    this.schedule(s, 0);
                }
                return;
            case 'viewport':
                if (viewport(m.viewport) && s.design && !s.stale && m.revision===s.revision && m.module===s.module) {
                    const l=this.layout(s);const v=m.viewport;
                    if(!l.viewport||l.viewport.x!==v.x||l.viewport.y!==v.y||l.viewport.zoom!==v.zoom){l.viewport={x:v.x,y:v.y,zoom:v.zoom};for(const panel of s.panels)if(panel!==origin)void panel.webview.postMessage({type:'viewport',revision:s.revision,module:s.module,viewport:l.viewport} satisfies ToView);clearTimeout(s.viewportTimer);s.viewportTimer=setTimeout(()=>{s.viewportTimer=undefined;void this.store.persist(s.document.uri.toString());},250);}
                }
                return;
            case 'back': {if(m.revision!==s.revision||s.stale)return;const parent=s.parents.at(-1);if(parent)await this.openDestination(parent,s.parents.slice(0,-1));return;}
            case 'undo': case 'redo': if(m.revision===s.revision&&!s.stale)this.undo(s,m.type==='redo');return;
        }
        if (!s.design || s.stale || m.revision !== s.revision)
            return;
        const l = this.layout(s);
        const before = ['collapse','positions','masks'].includes(m.type)?cloneLayout(l):undefined;
        let changed = false;
        if (m.type === 'collapse' && typeof m.key === 'string' && typeof m.collapsed === 'boolean' && sectionKeys(s.design).has(m.key)) {
            setCollapsed(l,m.key,m.collapsed);changed=true;
        }
        else if(m.type==='positions'&&record(m.positions)&&Object.keys(m.positions).length<=s.design.nodes.length&&Object.entries(m.positions).every(([id,p])=>s.design!.nodes.some(n=>n.id===id)&&point(p))){
            if(m.clear===true)l.positions=Object.create(null);else for(const [id,p] of Object.entries(m.positions))if(point(p))l.positions[id]={x:p.x,y:p.y};
            changed=true;
        }
        else if(m.type==='masks'&&Array.isArray(m.keys)&&typeof m.masked==='boolean'){
            const valid=new Set([...signalEntries(this.projection(s.design)),...instanceEntries(s.design)].map(e=>e.key));
            if(m.keys.length>valid.size||!m.keys.every(k=>typeof k==='string'&&valid.has(k)))return;
            for(const k of m.keys)l.masks[k]=m.masked;changed=true;
        }
        else if(m.type==='openChild'&&typeof m.node==='string'){
            const child=s.design.nodes.find(n=>n.id===m.node&&n.kind==='instance');if(!child?.definition)return;
            const uri=vscode.Uri.parse(child.definition.uri),doc=await vscode.workspace.openTextDocument(uri);
            if(s.revision!==m.revision||s.stale||doc.getText()!==s.sources.get(uri.toString()))return;
            await this.openDestination({uri,module:child.type},[...s.parents,{uri:s.document.uri,module:s.module}].slice(-50));
        }
        else if(m.type==='exportLayout'||m.type==='importLayout'){
            if(!vscode.workspace.isTrusted){void vscode.window.showWarningMessage('YepBD: layout sharing requires a trusted workspace');return;}
            const revision=s.revision,module=s.module,design=this.projection(s.design);
            const valid=()=>s.panels.has(origin)&&s.revision===revision&&s.module===module&&!s.stale&&vscode.workspace.isTrusted;
            const filters={'YepBD Layout':['json']};
            if(m.type==='exportLayout'){
                if(!record(m.positions)||Object.keys(m.positions).length>10000)return;
                const ids=new Set(design.nodes.map(n=>n.id));
                const positions:Layout['positions']=Object.create(null);
                for(const [id,p] of Object.entries(m.positions)){if(!ids.has(id)||!point(p))return;positions[id]=p;}
                const content=writeLayout(design,l,positions);
                const target=await vscode.window.showSaveDialog({filters,defaultUri:s.document.uri.with({path:s.document.uri.path.replace(/\.sv$/i,'')+layoutSuffix})});
                if(!target||!valid())return;
                if(target.scheme!=='file'||!target.path.toLowerCase().endsWith(layoutSuffix)){void vscode.window.showWarningMessage(`YepBD: choose a local ${layoutSuffix} file`);return;}
                await vscode.workspace.fs.writeFile(target,new TextEncoder().encode(content));
                void vscode.window.showInformationMessage('YepBD: layout exported.');
            }else{
                const chosen=await vscode.window.showOpenDialog({filters,canSelectMany:false,canSelectFolders:false,openLabel:'Import Layout'});
                const target=chosen?.[0];if(!target||!valid())return;
                if(target.scheme!=='file'||!target.path.toLowerCase().endsWith(layoutSuffix))throw Error(`Choose a local ${layoutSuffix} file`);
                const stat=await vscode.workspace.fs.stat(target);if(stat.size>layoutLimit)throw Error('Layout exceeds the size limit');
                const bytes=await vscode.workspace.fs.readFile(target);if(bytes.length>layoutLimit)throw Error('Layout exceeds the size limit');
                const result=readLayout(new TextDecoder('utf-8',{fatal:true}).decode(bytes),design);
                if(!valid())return;
                const answer=await vscode.window.showWarningMessage(`Replace the visual layout of ${module}?`,{modal:true,detail:`${result.matched} matching settings; ${result.skipped} obsolete settings ignored. RTL is unchanged. Undo restores the previous layout.`},'Import');
                if(answer!=='Import'||!valid())return;
                const before=cloneLayout(this.layout(s));
                s.metadata.modules[module]=result.layout;
                this.changed(s,before,true);
                void vscode.window.showInformationMessage(`YepBD: layout imported${result.skipped?` (${result.skipped} obsolete settings ignored)`:''}.`);
            }
        }
        else if(m.type==='connections'&&vscode.workspace.isTrusted){
            const revision=s.revision,design=s.design,suffix='.yepbd-connections.json';
            const target=await vscode.window.showSaveDialog({filters:{'YepBD connections':['json']},defaultUri:s.document.uri.with({path:s.document.uri.path.replace(/\.sv$/i,'')+suffix})});
            if(!target||!s.panels.has(origin)||revision!==s.revision||s.stale||!vscode.workspace.isTrusted)return;
            if(target.scheme!=='file'||!target.path.toLowerCase().endsWith(suffix))throw Error('Choose a local '+suffix+' file');
            const report={format:'YepBD connections',version:1,analysis:design,diagramNets:this.projection(design).nets};
            await vscode.workspace.fs.writeFile(target,new TextEncoder().encode(JSON.stringify(report,null,2)));
        }
        else if(m.type==='export'&&typeof m.content==='string'&&(m.format==='svg'||m.format==='drawio')){
            if(!vscode.workspace.isTrusted)return;
            const {format,content}=m,revision=s.revision;
            const valid=()=>s.panels.has(origin)&&s.revision===revision&&!s.stale&&vscode.workspace.isTrusted;
            if(content.length>=5000000){void vscode.window.showWarningMessage('YepBD: export exceeds the 5 MB limit');return;}
            // Export is generated locally. Reject active/external markup before saving.
            if(format==='svg'&&(!content.startsWith('<svg')||/<\s*(?:script|foreignObject|iframe|image|use|a)\b|\son[a-z]+\s*=|(?:href|src)\s*=|url\s*\(/i.test(content)))return;
            if(format==='drawio'&&(!content.startsWith('<mxfile ')||!content.endsWith('</mxfile>')||/<(?!\/?(?:mxfile|diagram|mxGraphModel|root|mxCell|mxGeometry|mxPoint|Array|object)(?:\s|\/?>))/i.test(content)||/\s(?:href|src|link|on[a-z]+)\s*=|html=1;|(?:image|link)=https?:/i.test(content)))return;
            const target=await vscode.window.showSaveDialog({filters:format==='svg'?{SVG:['svg']}:{'draw.io':['drawio']},defaultUri:s.document.uri.with({path:s.document.uri.path.replace(/\.sv$/i,`.${format}`)})});
            if(target&&valid()){
                if(target.scheme!=='file'||!target.path.toLowerCase().endsWith(`.${format}`)){void vscode.window.showWarningMessage(`YepBD: choose a local .${format} export file`);return;}
                await vscode.workspace.fs.writeFile(target,new TextEncoder().encode(content));
            }
        }
        else if (m.type === 'navigate') {
            const node = typeof m.node === 'string' ? s.design.nodes.find(n => n.id === m.node && n.kind === 'instance') : undefined;
            const location = typeof m.port === 'string' ? this.projection(s.design).nodes.flatMap(n=>n.ports).find(p=>p.id===m.port)?.location : typeof m.node === 'string' ? (m.definition === true ? node?.definition : node?.location) : typeof m.signal === 'string' ? signalEntries(this.projection(s.design)).find(e => e.key === m.signal)?.location : undefined;
            if (!location)
                return;
            const revision = s.revision;
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(location.uri));
            if (revision !== s.revision || s.stale || doc.getText() !== s.sources.get(location.uri)||location.start<0||location.end<location.start||location.end>doc.getText().length)
                return;
            const existing = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === doc.uri.toString());
            const editor = await vscode.window.showTextDocument(doc, { viewColumn: existing?.viewColumn ?? vscode.ViewColumn.Beside, preserveFocus: false, preview: false });
            if (revision !== s.revision || s.stale || doc.getText() !== s.sources.get(location.uri))
                return;
            const range = new vscode.Range(doc.positionAt(location.start), doc.positionAt(location.end));
            editor.selection = new vscode.Selection(range.start, range.end);
            editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
        if(changed&&before){if(JSON.stringify(before)!==JSON.stringify(l))this.changed(s,before);else this.sendLayout(s);}
    }
    reset(s=this.active){if(!s||!s.design||s.stale)return;const before=cloneLayout(this.layout(s));s.metadata.modules[s.module]=emptyLayout();this.changed(s,before,true);}
    refreshActive() { if (this.active)
        this.schedule(this.active, 0); }
    fitActive() { if (this.active)
        this.post(this.active, { type: 'fit' }); }
    flush(){return this.store.persist();}
    dispose() { for (const s of this.sessions.values())
        {clearTimeout(s.timer);clearTimeout(s.viewportTimer);} void this.store.persist(); this.disposables.forEach(d => d.dispose()); this.problems.dispose(); }
}
let providerInstance: Provider|undefined;
export async function deactivate(){await providerInstance?.flush();}
export function activate(context: vscode.ExtensionContext) { const provider = new Provider(context);providerInstance=provider; context.subscriptions.push(provider, vscode.window.registerCustomEditorProvider(TYPE, provider, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }), vscode.commands.registerCommand('yepbd.reveal', async()=>{const editor=vscode.window.activeTextEditor;if(editor&&/\.(?:svh?|vh?)$/i.test(editor.document.uri.path))await provider.revealSource(editor);}), vscode.commands.registerCommand('yepbd.open', async (uri?: vscode.Uri) => { const target = uri ?? vscode.window.activeTextEditor?.document.uri; if (target && /\.(?:svh?|vh?)$/i.test(target.path))
    await vscode.commands.executeCommand('vscode.openWith', target, TYPE, vscode.ViewColumn.Beside);
else
    void vscode.window.showInformationMessage('YepBD: select an RTL source document.'); }), vscode.commands.registerCommand('yepbd.reset', () => provider.reset()), vscode.commands.registerCommand('yepbd.refresh', () => provider.refreshActive()), vscode.commands.registerCommand('yepbd.fit', () => provider.fitActive())); }
