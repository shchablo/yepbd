import type { Design, Layout, Location } from './model.js';

export const maskKey = (kind: 'net' | 'port' | 'instance', id: string) => JSON.stringify([kind, id]);
export const isMasked = (layout: Layout, key: string) => layout.masks[key] === true;
export interface ListEntry {
    key: string;
    name: string;
    group: string;
    detail: string;
    location?: Location;
    node?: string;
    ports: string[];
}
// Electrical nets and explicit unresolved source references are distinct entries.
// A port already represented by a net is not listed a second time.
export function signalEntries(design: Design): ListEntry[] {
    const attached = new Set<string>();
    const issues = new Map<string, Set<string>>();
    for (const i of design.issues) {
        const k = JSON.stringify([i.owner, i.name]);
        const statuses = issues.get(k) ?? new Set<string>();
        statuses.add(i.status); issues.set(k, statuses);
    }
    const result = design.nets.map(n => {
        const ports = n.endpoints.map(e => e.port);
        ports.forEach(p => attached.add(p));
        const status = n.kind === 'reference' ? 'Source reference · unverified' : n.uncertain ? 'Unknown connectivity' : [...(issues.get(JSON.stringify([design.module, n.name])) ?? [])].join(', ') || 'Resolved';
        return {key: maskKey('net', n.id), name: n.name, group: n.group ?? '', detail: `${n.width === undefined ? '' : `${n.width} bit · `}${status}`, location: n.location, ports};
    });
    for (const node of design.nodes) for (const p of node.ports) if (!attached.has(p.id)) {
        const status = p.status === 'constant' ? `Constant ${p.constant ?? ''}` : p.status === 'open' ? 'Open port' : p.status === 'unknown' ? 'Unknown connectivity' : 'Connected';
        result.push({key: maskKey('port', p.id), name: `${node.name}.${p.name}`, group: node.interfaceInstance ? node.name : p.group ? `${node.name}.${p.group}` : '', detail: `${p.direction} · ${p.width === undefined ? '' : `${p.width} bit · `}${status}`, location: p.location, ports: [p.id]});
    }
    return result;
}
export function instanceEntries(design: Design): ListEntry[] {
    return design.nodes.filter(n => n.kind === 'instance').map(n => ({key: maskKey('instance', n.id), name: n.name, group: '', detail: `${n.type}${n.interfaceInstance ? ' · interface' : n.unresolved ? ' · unresolved' : ''}`, location: n.location, node: n.id, ports: []}));
}
// Shared endpoint remains visible if at least one of its signals is visible.
export function hiddenPorts(entries: ListEntry[], layout: Layout): Set<string> {
    const hidden = new Set<string>(), visible = new Set<string>();
    for (const entry of entries) for (const port of entry.ports) (isMasked(layout, entry.key) ? hidden : visible).add(port);
    for (const port of visible) hidden.delete(port);
    return hidden;
}

import type { Endpoint, Net, Node, Port } from './model.js';
export const nodeVisible = (n:Node,l:Layout) => n.kind !== 'instance' || !isMasked(l,maskKey('instance',n.id));
export const rangesOverlap = (a:Endpoint,b:Endpoint) => !a.range || !b.range || a.range[0]<=b.range[1] && b.range[0]<=a.range[1];
export const drives = (e:Endpoint) => e.role==='driver'||e.role==='both';
export function portSide(p:Port): 'left'|'right' {return p.direction==='output' || p.direction==='unknown'&&p.referenceOnly&&!p.group ? 'right':'left';}
// Connections in the visible projection are based on the original net, not invented drivers.
// A masked driver does not break the real common net shared by its remaining consumers.
export function visiblePairs(net:Net,visible:Set<string>): [Endpoint,Endpoint][] {
    const endpoints=net.endpoints.filter(e=>visible.has(e.node));
    const visibleDrivers=endpoints.filter(drives), maskedDrivers=net.endpoints.filter(e=>!visible.has(e.node)&&drives(e));
    const candidates:[Endpoint,Endpoint][]=[];
    if(net.kind==='reference'){
        if(endpoints.length)for(const e of endpoints.slice(1))if(rangesOverlap(endpoints[0],e))candidates.push([endpoints[0],e]);
    }else{
        for(const a of visibleDrivers)for(const b of endpoints)if(a.port!==b.port&&rangesOverlap(a,b))candidates.push([a,b]);
        // If a driver was masked, still connect consumers sharing its same covered bits.
        for(const driver of maskedDrivers){const consumers=endpoints.filter(e=>rangesOverlap(driver,e));for(let i=0;i<consumers.length;i++)for(let j=i+1;j<consumers.length;j++)if(rangesOverlap(consumers[i],consumers[j])&&(!driver.range||!consumers[i].range||!consumers[j].range||Math.max(driver.range[0],consumers[i].range![0],consumers[j].range![0])<=Math.min(driver.range[1],consumers[i].range![1],consumers[j].range![1])))candidates.push([consumers[i],consumers[j]]);}
    }
    // Prefer a spanning forest rather than drawing a complete graph for fan-out.
    const parents=new Map<string,string>();
    const root=(id:string)=>{while(parents.has(id))id=parents.get(id)!;return id;};
    const result:[Endpoint,Endpoint][]=[];
    for(const [a,b] of candidates){const ar=root(a.port),br=root(b.port);if(ar!==br){parents.set(br,ar);result.push([a,b]);}}
    return result;
}
export function projectedHiddenPorts(d:Design,l:Layout):Set<string>{
    const entries=signalEntries(d), hidden=hiddenPorts(entries,l), visible=new Set(d.nodes.filter(n=>nodeVisible(n,l)).map(n=>n.id));
    const retained=new Set<string>(), orphaned=new Set<string>();
    for(const n of d.nets){if(isMasked(l,maskKey('net',n.id)))continue;
        const pairs=visiblePairs(n,visible);const joined=new Set(pairs.flatMap(pair=>pair.map(e=>e.port)));
        const removed=n.endpoints.some(e=>!visible.has(e.node));
        for(const e of n.endpoints)if(visible.has(e.node)){
            if(!removed||joined.has(e.port))retained.add(e.port);else orphaned.add(e.port);
        }
    }
    for(const p of orphaned)if(!retained.has(p))hidden.add(p);
    return hidden;
}
