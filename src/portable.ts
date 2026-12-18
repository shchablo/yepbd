import type {Design, Layout, Point} from './model.js';
import {cleanLayout, emptyLayout, GRID, point, record, sectionKeys, setCollapsed} from './layout.js';
import {instanceEntries, signalEntries} from './display.js';

export const layoutSuffix = '.yepbd-layout.json';
export const layoutLimit = 2_000_000;
const format = 'YepBD layout';

/** Portable IDs are module-relative, never paths or source offsets. */
export function readLayout(text:string, design:Design):{layout:Layout; matched:number; skipped:number} {
    if(text.length>layoutLimit)throw Error('Layout exceeds the size limit');
    const raw:unknown=JSON.parse(text);
    if(!record(raw)||raw.format!==format||raw.version!==1||raw.grid!==GRID||!record(raw.layout))throw Error('Unsupported YepBD layout file');
    if(raw.module!==design.module)throw Error('Layout belongs to a different module');
    const l=emptyLayout(), ids=new Set(design.nodes.map(n=>n.id)), sections=sectionKeys(design), masks=new Set([...signalEntries(design),...instanceEntries(design)].map(e=>e.key));
    let matched=0,skipped=0;
    for(const field of ['positions','collapsed','masks'] as const){
        const values=raw.layout[field];
        if(!record(values))throw Error(`Invalid layout ${field}`);
        const entries=Object.entries(values);
        if(entries.length>(field==='masks'?20000:10000))throw Error('Too many layout entries');
        const allowed=field==='positions'?ids:field==='collapsed'?sections:masks;
        for(const [k,v] of entries){
            if(k.length>4096||(field==='positions'?!point(v):typeof v!=='boolean'))throw Error(`Invalid layout ${field} entry`);
            if(!allowed.has(k)){skipped++;continue;}
            matched++;
            if(field==='positions'&&point(v))l.positions[k]={x:v.x,y:v.y};
            else if(field==='collapsed'&&typeof v==='boolean')setCollapsed(l,k,v);
            else if(field==='masks'&&typeof v==='boolean')l.masks[k]=v;
        }
    }
    if(!matched&&skipped)throw Error('No matching objects in the current module');
    return {layout:l,matched,skipped};
}
export function writeLayout(design:Design, current:Layout, positions:Record<string,Point>):string {
    const l=cleanLayout(current);
    // Freeze the actual displayed positions, including automatic placement. Keep
    // saved positions of hidden nodes, but never export computed mask defaults.
    for(const [k,p] of Object.entries(positions))l.positions[k]={...p};
    delete l.viewport;
    const encode=(layout:Layout)=>JSON.stringify({format,version:1,grid:GRID,module:design.module,layout},null,2)+'\n';
    const result=readLayout(encode(l),design);
    const text=encode(result.layout);
    if(new TextEncoder().encode(text).length>layoutLimit)throw Error('Layout exceeds the size limit');
    return text;
}
