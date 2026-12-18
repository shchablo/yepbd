import type { Design, Layout, Point, Viewport } from './model.js';
export const GRID = 16;
export const emptyLayout = (): Layout => ({ positions: Object.create(null), collapsed: Object.create(null), masks: Object.create(null) });
export function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e7;
export function point(x: unknown): x is Point { return record(x) && finite(x.x) && finite(x.y) && Number.isInteger(x.x) && Number.isInteger(x.y) && Math.abs(x.x)<=100000 && Math.abs(x.y)<=100000; }
export function viewport(x: unknown): x is Viewport { return record(x) && finite(x.x) && finite(x.y) && typeof x.zoom === 'number' && x.zoom >= .05 && x.zoom <= 8; }
export const sectionKey = (node: string, section: string) => JSON.stringify([node, '@', section]);
export const sectionKeys = (d: Design) => new Set(d.nodes.flatMap(n=>['params','signals:left','signals:right','signals:bottom'].map(s=>sectionKey(n.id,s))));
export const maskable = (k: string) => k.startsWith('["net",') || k.startsWith('["port",') || k.startsWith('["instance",');
export const collapseDefault = (k:string) => k.endsWith(',"@","params"]');
export function setCollapsed(l: Layout,k:string,value:boolean) { if(value===collapseDefault(k)) delete l.collapsed[k]; else l.collapsed[k]=value; }
export function cloneLayout(l:Layout):Layout {return cleanLayout(l);}
// Memento is untrusted data. Only bounded visual fields enter the model.
export function cleanLayout(raw: unknown, legacy=false): Layout {
    const l=emptyLayout(); if(!record(raw))return l;
    if(record(raw.positions))for(const [k,v] of Object.entries(raw.positions).slice(0,10000)){
        if(k.length>4096||!record(v))continue;
        const p=legacy&&finite(v.x)&&finite(v.y)?{x:Math.round(v.x/GRID),y:Math.round(v.y/GRID)}:v;
        if(point(p))l.positions[k]={x:p.x,y:p.y};
    }
    if(record(raw.collapsed))for(const [k,v] of Object.entries(raw.collapsed).slice(0,10000))if(k.length<=4096&&typeof v==='boolean'&&/,("@"),"(?:params|signals:left|signals:right|signals:bottom)"\]$/.test(k))setCollapsed(l,k,v);
    if(record(raw.masks))for(const [k,v] of Object.entries(raw.masks).slice(0,20000))if(k.length<=4096&&typeof v==='boolean'&&maskable(k)&&(!legacy||!k.startsWith('["instance",')))l.masks[k]=v;
    if(viewport(raw.viewport))l.viewport={x:raw.viewport.x,y:raw.viewport.y,zoom:raw.viewport.zoom};
    return l;
}
export function pruneLayout(l:Layout,d:Design):Layout {
    const out=cloneLayout(l),ids=new Set(d.nodes.map(n=>n.id)),keys=sectionKeys(d);
    for(const k of Object.keys(out.positions))if(!ids.has(k))delete out.positions[k];
    for(const k of Object.keys(out.collapsed))if(!keys.has(k))delete out.collapsed[k];
    const instanceKeys=new Set(d.nodes.filter(n=>n.kind==='instance').map(n=>JSON.stringify(['instance',n.id])));
    for(const k of Object.keys(out.masks))if(k.startsWith('["instance",')&&!instanceKeys.has(k))delete out.masks[k];
    return out;
}
export interface SourceState { version:2; modules:Record<string,Layout>; }
export const emptySource = ():SourceState => ({version:2,modules:Object.create(null)});
export function decodeSource(raw:unknown,legacy=false):SourceState {
    const result=emptySource();if(!record(raw)||raw.version!==(legacy?1:2)||!record(raw.modules))return result;
    for(const [name,value] of Object.entries(raw.modules).slice(0,200))if(name.length<=4096&&record(value)){const l=cleanLayout(value,legacy);if(Object.keys(l.positions).length||Object.keys(l.collapsed).length||Object.keys(l.masks).length||l.viewport)result.modules[name]=l;}
    return result;
}
export function importLegacy(text:string):SourceState {const raw:unknown=JSON.parse(text);if(!record(raw)||raw.version!==1||!record(raw.modules))throw Error('Unsupported legacy layout');return decodeSource(raw,true);}
// One in-memory source record shared by all panels; writes are serialized and coalesced.
export class WorkspaceLayouts {
    private sources=new Map<string,SourceState>();
    private generation=0;private written=0;private running?:Promise<void>;
    constructor(raw:unknown,private readonly write:(snapshot:unknown)=>PromiseLike<void>,private readonly error:(error:unknown)=>void){
        if(record(raw)&&raw.version===2&&Array.isArray(raw.sources))for(const entry of raw.sources.slice(-200))if(Array.isArray(entry)&&typeof entry[0]==='string'&&entry[0].length<=8192)this.sources.set(entry[0],decodeSource(entry[1]));
    }
    has(key:string){return this.sources.has(key);}
    get(key:string,initial=emptySource()):SourceState {const value=this.sources.get(key)??initial;this.sources.delete(key);this.sources.set(key,value);return value;}
    persist(key?:string):Promise<void>{if(key&&this.sources.has(key)){const state=this.sources.get(key)!;this.sources.delete(key);this.sources.set(key,state);}this.generation++;if(!this.running)this.running=Promise.resolve().then(()=>this.flush());return this.running;}
    private async flush(){try{while(this.written<this.generation){const target=this.generation;const sources:(readonly [string,SourceState])[]=[];let bytes=0;for(const [key,state] of [...this.sources].slice(-200).reverse()){const entry=[key,decodeSource(state)] as const;const size=JSON.stringify(entry).length;if(size>4000000)throw Error('A view exceeds the workspace preference storage limit');if(bytes+size>4000000)break;bytes+=size;sources.unshift(entry);}await this.write({version:2,sources});this.written=target;}}catch(e){this.error(e);}finally{this.running=undefined;}}
    release(key:string){if(this.sources.size>200)this.sources.delete(key);}
}
