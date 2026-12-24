import * as vscode from 'vscode';
import * as path from 'node:path';
import { Source, Diagnostic } from './model';
import { parseFilelist } from './filelist';
const MAX_FILES = 4000, MAX_BYTES = 48000000;
export interface Context {
    sources: Source[];
    primary: Set<string>;
    macros: Record<string, string>;
    versions: Map<string, number>;
    diagnostics: Diagnostic[];
    uris: Set<string>;
}
export async function resolve(document: vscode.TextDocument, needsDiscovery?:(context:Context)=>boolean): Promise<Context> {
    const config = vscode.workspace.getConfiguration('yepbd', document.uri), folder = vscode.workspace.getWorkspaceFolder(document.uri), root = folder?.uri ?? vscode.Uri.file(path.dirname(document.uri.fsPath));
    const result: Context = { sources: [], primary:new Set(), macros: Object.create(null), diagnostics: [], uris: new Set(), versions: new Map() };
    const warn = (message: string, severity: Diagnostic['severity'] = 'warning') => result.diagnostics.push({ message, severity, location: { uri: document.uri.toString(), start: 0, end: 0 } });
    const paths = new Map<string, vscode.Uri>([[document.uri.toString(), document.uri]]);
    const includeRoots=new Map<string,vscode.Uri>();
    const lists = new Set<string>();
    // Prefer current open documents; host rejects results if a relevant document changes.
    const snapshots = new Map(vscode.workspace.textDocuments.filter(d=>d.uri.scheme==='file').map(d => [d.uri.toString(), d]));
    snapshots.set(document.uri.toString(), document);
    let bytes = 0;
    function listSetting(name: string): string[] { const v = config.get<unknown>(name, []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 4096) : []; }
    const macroConfig = config.get<unknown>('defines', {});
    if (macroConfig && typeof macroConfig === 'object' && !Array.isArray(macroConfig))
        for (const [k, v] of Object.entries(macroConfig))
            if (/^[A-Za-z_]\w*$/.test(k) && typeof v === 'string' && /^\d+$/.test(v))
                result.macros[k] = v;
            else
                warn(`Unsupported macro setting ${k}`);
    const exclude = listSetting('exclude');
    const allowed = (uri: vscode.Uri) => uri.scheme === 'file' && (vscode.workspace.isTrusted || !!folder && vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() === folder.uri.toString());
    function resolvePath(base: vscode.Uri, p: string): vscode.Uri | undefined { if (!p || /[\0`$;|<>]/.test(p)) {
        warn(`Invalid configured path ${p}`);
        return;
    } const uri = vscode.Uri.file(path.resolve(base.fsPath, p)); if (!allowed(uri)) {
        warn(`Path not permitted: ${p}`);
        return;
    } return uri; }
    function add(uri: vscode.Uri) {if(!allowed(uri))return; if (paths.size >= MAX_FILES && !paths.has(uri.toString())) {
        if(!result.diagnostics.some(d=>d.message.startsWith('Source limit')))warn('Source limit reached (4000 files)');
        return;
    } paths.set(uri.toString(), uri); }
    async function read(uri: vscode.Uri): Promise<string> { const s = snapshots.get(uri.toString()); if (s !== undefined) {
        const text = s.getText();
        result.versions.set(uri.toString(), s.version);
        if (text.length > MAX_BYTES) throw Error('Open document exceeds source size limit');
        return text;
    } const stat = await vscode.workspace.fs.stat(uri); if (stat.size > MAX_BYTES)
        throw Error('File exceeds size limit'); const bytes=await vscode.workspace.fs.readFile(uri);if(bytes.length>MAX_BYTES)throw Error('File exceeds size limit');return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    async function filelist(uri: vscode.Uri, depth = 0) { const key = uri.toString(); if (lists.has(key))
        return; if (depth > 16 || lists.size >= 100) {
        warn('Filelist limit reached');
        return;
    } lists.add(key); result.uris.add(key); try {
        const f = parseFilelist(await read(uri)), base = vscode.Uri.file(path.dirname(uri.fsPath));
        f.errors.forEach(e => warn(`${uri.fsPath}: ${e}`));
        for (const [k,v] of Object.entries(f.macros)) {
            if (Object.hasOwn(result.macros,k) && result.macros[k] !== v) warn(`Conflicting configured macro ${k}`);
            else result.macros[k] = v;
        }
        for(const dir of f.includes){const u=resolvePath(base,dir);if(u)includeRoots.set(u.toString(),u);}
        for (const p of f.files) {
            const u = resolvePath(base, p);
            if (u)
                add(u);
        }
        for (const p of f.lists) {
            const u = resolvePath(base, p);
            if (u)
                await filelist(u, depth + 1);
        }
    }
    catch (e) {
        warn(`Cannot read filelist: ${String(e)}`);
    } }
    const loaded=new Set<string>();
    async function loadBatch(){
    for (const key of paths.keys()) result.uris.add(key);
    const entries=[...paths].filter(([key])=>!loaded.has(key));
    for(let i=0;i<entries.length;i+=8){
        const batch=await Promise.all(entries.slice(i,i+8).map(async ([key,uri])=>{
            try{return {key,text:await read(uri)};}catch(e){warn('Cannot read '+uri.fsPath+': '+String(e));return;}
        }));
        for(const item of batch){
            if(!item)continue;
            const {key,text}=item;loaded.add(key);
            bytes += text.length;
            if (bytes > MAX_BYTES) {
                warn('Total source size limit reached (48 million UTF-16 units)');
                return;
            }
            result.sources.push({ uri: key, text });
        }
    }
    }
    if (document.uri.scheme !== 'file') {
        warn('Only local file projects are supported');
        return { ...result, sources: [{ uri: document.uri.toString(), text: document.getText() }] };
    }
    if (vscode.workspace.isTrusted) {
        for (const p of listSetting('sources')) {
            if (/[?*\[{]/.test(p)) {
                if (!folder || path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
                    warn(`Unsupported source glob ${p}`);
                    continue;
                }
                try {
                    const matches = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, p), `{**/node_modules/**,**/.git/**,**/dist/**,**/build/**${exclude.length ? ',' + exclude.join(',') : ''}}`, MAX_FILES+1);
                    if(matches.length>MAX_FILES)warn(`Configured source glob limited to ${MAX_FILES} files: ${p}`);
                    for (const uri of matches.sort((a, b) => a.toString() < b.toString() ? -1 : a.toString() > b.toString() ? 1 : 0).slice(0,MAX_FILES))
                        add(uri);
                }
                catch (e) {
                    warn(`Invalid source glob: ${String(e)}`);
                }
            }
            else {
                const uri = resolvePath(root, p);
                if (uri)
                    add(uri);
            }
        }
        for (const p of listSetting('filelists')) {
            const uri = resolvePath(root, p);
            if (uri)
                await filelist(uri);
        }
        const configured=listSetting('sources').length||listSetting('filelists').length;
        if(configured)for(const key of paths.keys())result.primary.add(key);
        // Probe the selected module and its explicit compilation units first.
        // Fall back to the wider index only for missing or incomplete dependencies.
        if(folder&&needsDiscovery){
            await loadBatch();
            if(!needsDiscovery(result))return result;
        }
        if(folder){
            const pattern='**/*.{sv,v,svh,vh}';
            const ignore='{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/tmp/**'+(exclude.length?','+exclude.join(','):'')+'}';
            const roots=[folder.uri,...includeRoots.values()];
            for(const dir of listSetting('includeDirectories')){
                const u=resolvePath(root,dir);if(u)roots.push(u);
            }
            for(const base of roots){
                const matches=await vscode.workspace.findFiles(new vscode.RelativePattern(base,pattern),ignore,MAX_FILES+1);
                if(matches.length>MAX_FILES)warn('Source discovery truncated at '+MAX_FILES+' files');
                for(const u of matches.sort((a,b)=>a.toString().localeCompare(b.toString())).slice(0,MAX_FILES))add(u);
            }
        }
        if(!configured)for(const key of paths.keys())result.primary.add(key);
    }
    else
        warn('Untrusted workspace: only the selected source is analyzed');
    await loadBatch();
    return result;
}
