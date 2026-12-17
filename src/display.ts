import type { Design, Layout, Location } from './model.js';

export const maskKey = (kind: 'net' | 'port' | 'instance', id: string) => JSON.stringify([kind, id]);
export const isMasked = (layout: Layout, key: string) => !key.startsWith('["instance",') && layout.masks[key] === true;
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
export const rangesOverlap = (a:Endpoint,b:Endpoint) => !a.range || !b.range || a.range[0]<=b.range[1] && b.range[0]<=a.range[1];
export const drives = (e:Endpoint) => e.role==='driver'||e.role==='both';
export type PortSide = 'left'|'right'|'bottom';
export function portSide(p:Port):PortSide {return p.direction==='output'?'right':p.direction==='input'?'left':p.direction==='inout'?'bottom':p.displaySide??'bottom';}
// Naming evidence is visual only. No fallback based on arbitrary port ordering or block balance.
function nameHint(name:string):number {
    const words=name.replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const first=words[0],last=words.at(-1)??'';
    const input=['i','in','input','rx','src','source','din'].includes(first)||['i','in','input','rx','din'].includes(last);
    const output=['o','out','output','tx','dst','dest','dout'].includes(first)||['o','out','output','tx','dout'].includes(last);
    if(input&&output)return 0;
    if(input)return -1;
    if(output)return 1;
    return words.some(w=>['clk','clock','rst','reset','resetn','rstn','aclk','aresetn'].includes(w))?-1:0;
}
export function inferVirtualSides(nodes:Node[],nets:Net[]):void {
    const ports=new Map(nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const)));
    if(![...ports.values()].some(p=>p.direction==='unknown'))return;
    const interfacePorts=new Set(nodes.filter(n=>n.interfaceInstance).flatMap(n=>n.ports.map(p=>p.id)));
    const roots=new Set(nets.filter(n=>n.kind==='reference').flatMap(n=>n.endpoints.length?[n.endpoints[0].port]:[]));
    const byPort=new Map<string,Net[]>();
    for(const n of nets)if(n.kind==='reference'&&n.endpoints.length){const id=n.endpoints[0].port,list=byPort.get(id)??[];list.push(n);byPort.set(id,list);}
    const side=(sign:number):PortSide=>sign<0?'left':sign>0?'right':'bottom';
    const signs=(values:number[])=>new Set(values.filter(Boolean));
    const result=(p:Port,evidence:Set<number>,hint:number,reason:string)=>{
        const v=evidence.size===1?[...evidence][0]:0;
        const conflict=evidence.size>1;
        p.displaySide=side(conflict?0:v||hint);
        p.displayReason=conflict?'Conflicting direction evidence':v?reason:hint?'Port naming convention':'Direction cannot be determined';
    };
    // Aggregate ordinary-net evidence once, rather than traversing a fan-out
    // for every unknown endpoint. Subtraction excludes the port itself.
    const evidenceOf=(e:Endpoint):[number,number]=>{const q=ports.get(e.port);
        if(e.role==='both'||e.role==='unknown'&&q?.direction==='inout')return [1,1];
        if(e.role==='driver'||e.role==='unknown'&&q?.direction==='output')return [1,0];
        if(e.role==='consumer'||e.role==='unknown'&&q?.direction==='input')return [0,1];return [0,0];};
    const votes=new Map<string,[number,number]>();
    const add=(id:string,a:number,b:number)=>{if(ports.get(id)?.direction!=='unknown')return;const v=votes.get(id)??[0,0];v[0]+=a;v[1]+=b;votes.set(id,v);};
    for(const n of nets){
        if(!n.endpoints.some(e=>ports.get(e.port)?.direction==='unknown'))continue;
        if(n.kind==='reference'){
            const first=n.endpoints[0];if(!first)continue;const [a,b]=evidenceOf(first);
            for(const e of n.endpoints.slice(1)){const [c,d]=evidenceOf(e);add(first.port,c,d);add(e.port,a,b);}continue;
        }
        let a=0,b=0;const own=new Map<string,[number,number]>();
        for(const e of n.endpoints){const [x,y]=evidenceOf(e),v=own.get(e.port)??[0,0];v[0]+=x;v[1]+=y;own.set(e.port,v);a+=x;b+=y;}
        for(const [id,[x,y]] of own)add(id,a-x,b-y);
    }
    for(const p of ports.values()){
        if(p.direction!=='unknown')continue;
        const hint=roots.has(p.id)||interfacePorts.has(p.id)?0:nameHint(p.name),[a,b]=votes.get(p.id)??[0,0];
        result(p,signs([a?-1:0,b?1:0]),hint,'Declared direction of connected port');
    }
    // An object reference can face its binding endpoint only if the latter has
    // consistent evidence. Neutral or contradictory peers stay on the bottom.
    const initialSides=new Map([...ports.values()].map(p=>[p.id,portSide(p)]));
    for(const p of ports.values()){
        if(p.direction!=='unknown'||!roots.has(p.id))continue;
        const evidence:number[]=[];let neutral=false;
        for(const n of byPort.get(p.id)??[])if(n.kind==='reference'&&n.endpoints[0]?.port===p.id)for(const e of n.endpoints.slice(1)){
            const q=ports.get(e.port);if(!q)continue;
            const s=initialSides.get(q.id);if(s==='bottom')neutral=true;else evidence.push(s==='left'?1:-1);
        }
        if(neutral||signs(evidence).size>1){p.displaySide='bottom';p.displayReason='Unresolved or conflicting connected port directions';}
        else if(evidence.length)result(p,signs(evidence),0,'Direction evidence of connected port(s)');
    }
}
// Connections in the visible projection are based on the original net, not invented drivers.
export function visiblePairs(net:Net,visible:Set<string>): [Endpoint,Endpoint][] {
    const endpoints=net.endpoints.filter(e=>visible.has(e.node));
    if(endpoints.length<2)return [];
    const first=endpoints.find(drives)??endpoints[0];
    const sameRange=endpoints.every(e=>e.range?.[0]===first.range?.[0]&&e.range?.[1]===first.range?.[1]);
    // Normal fan-out is a star in O(n), including undriven or explicitly uncertain declared wires.
    if(sameRange)return endpoints.filter(e=>e.port!==first.port).map(e=>[first,e]);
    // Interval-graph spanning forest: process by left endpoint and keep the
    // interval with the furthest right endpoint. A gap starts a new component.
    // An unselected (whole-net) endpoint overlaps every interval.
    const ordered=[...endpoints].sort((a,b)=>(a.range?.[0]??-Infinity)-(b.range?.[0]??-Infinity)||Number(drives(b))-Number(drives(a)));
    const result:[Endpoint,Endpoint][]=[];
    let frontier=ordered[0],high=frontier.range?.[1]??Infinity;
    for(const e of ordered.slice(1)){
        const lo=e.range?.[0]??-Infinity,hi=e.range?.[1]??Infinity;
        if(lo<=high){if(frontier.port!==e.port)result.push(drives(e)&&!drives(frontier)?[e,frontier]:[frontier,e]);}
        else {frontier=e;high=hi;continue;}
        if(hi>high){frontier=e;high=hi;}
    }
    return result;
}
export function projectedHiddenPorts(d:Design,l:Layout):Set<string>{
    return hiddenPorts(signalEntries(d),l);
}


// Resolve a text cursor only against the requested source and current semantic model.
export function revealTarget(design:Design,uri:string,offset:number):{node:string}|{nodes:string[]}|{signal:string}|undefined {
    const contains=(location:Location|undefined)=>location?.uri===uri&&location.start<=offset&&offset<=location.end;
    const nodes=design.nodes.filter(n=>n.kind==='instance'&&contains(n.location));
    if(nodes.length>1)return {nodes:nodes.map(n=>n.id)};
    if(nodes.length===1)return {node:nodes[0].id};
    const signal=signalEntries(design).find(i=>contains(i.location));
    if(signal)return {signal:signal.key};
    return undefined;
}

// A small verification projection for VS Code Problems. Keep speculative findings out.
export function verificationDiagnostics(design:Design):import('./model.js').Diagnostic[]{
    if(design.incomplete||!design.reliable)return [];
    const nets=new Map(design.nets.map(n=>[n.name,n]));
    return design.issues.flatMap(i=>{
        const net=nets.get(i.name);
        if(i.status==='Undriven'&&!net?.endpoints.some(e=>e.role==='consumer'))return [];
        if(!['Undriven','Partial driver coverage','Potential multiple drivers'].includes(i.status)&&!(i.status==='Open port'&&i.direction==='input'))return [];
        return [{message:`${i.owner}.${i.name}: ${i.status}`,location:i.location,severity:'warning' as const}];
    });
}
