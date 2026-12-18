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
        const status = n.kind === 'interface' ? (n.uncertain ? 'Interface / object binding · unverified' : 'Shared interface object') : n.kind === 'reference' ? 'Source reference · unverified' : n.uncertain ? 'Unknown connectivity' : [...(issues.get(JSON.stringify([design.module, n.name])) ?? [])].join(', ') || 'Resolved';
        return {key: maskKey('net', n.id), name: n.name, group: n.group ?? '', detail: `${n.width === undefined ? '' : `${n.width} bit · `}${status}`, location: n.location, ports};
    });
    for (const node of design.nodes) for (const p of node.ports) if (!attached.has(p.id)) {
        const status = p.status === 'constant' ? `Constant ${p.constant ?? ''}` : p.status === 'open' ? 'Open port' : p.status === 'unknown' ? 'Unknown connectivity' : 'Connected';
        result.push({key: maskKey('port', p.id), name: `${node.name}.${p.name}`, group: node.interfaceInstance ? node.name : p.group ? `${node.name}.${p.group}` : '', detail: `${p.interfaceObject ? 'Interface / object' : p.direction} · ${p.width === undefined ? '' : `${p.width} bit · `}${status}`, location: p.location, ports: [p.id]});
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
// Closed intervals. Intersection count = starts <= query.high minus ends < query.low.
// This also handles whole-net endpoints as [-Infinity, Infinity], without enumerating bits.
function overlapCounter(es:Endpoint[]):(e:Endpoint)=>number {
    if(!es.length)return ()=>0;const first=es[0];
    if(es.every(e=>e.range?.[0]===first.range?.[0]&&e.range?.[1]===first.range?.[1]))return e=>rangesOverlap(first,e)?es.length:0;
    const starts=es.map(e=>e.range?.[0]??-Infinity).sort((a,b)=>a-b);
    const ends=es.map(e=>e.range?.[1]??Infinity).sort((a,b)=>a-b);
    const bound=(values:number[],x:number,inclusive:boolean)=>{let lo=0,hi=values.length;while(lo<hi){const mid=(lo+hi)>>>1;if(values[mid]<x||inclusive&&values[mid]===x)lo=mid+1;else hi=mid;}return lo;};
    return e=>bound(starts,e.range?.[1]??Infinity,true)-bound(ends,e.range?.[0]??-Infinity,false);
}
export const drives = (e:Endpoint) => e.role==='driver'||e.role==='both';
export type PortSide = 'left'|'right'|'bottom';
export function portSide(p:Port):PortSide {return p.interfaceObject?'bottom':p.direction==='output'?'right':p.direction==='input'?'left':p.direction==='inout'?'bottom':p.displaySide??'bottom';}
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
    // Range-sensitive evidence: unrelated slices of the same bus must not vote.
    const evidenceOf=(e:Endpoint):[number,number]=>{const q=ports.get(e.port);
        if(e.role==='both'||e.role==='unknown'&&q?.direction==='inout')return [1,1];
        if(e.role==='driver'||e.role==='unknown'&&q?.direction==='output')return [1,0];
        if(e.role==='consumer'||e.role==='unknown'&&q?.direction==='input')return [0,1];return [0,0];};
    const votes=new Map<string,[number,number]>();
    const add=(id:string,a:number,b:number)=>{if(ports.get(id)?.direction!=='unknown')return;const v=votes.get(id)??[0,0];v[0]+=a;v[1]+=b;votes.set(id,v);};
    for(const n of nets){
        const unknown=n.endpoints.filter(e=>ports.get(e.port)?.direction==='unknown');if(!unknown.length)continue;
        if(n.kind==='reference'){
            const first=n.endpoints[0];if(!first)continue;const [a,b]=evidenceOf(first);
            for(const e of n.endpoints.slice(1)){if(e.port===first.port||!rangesOverlap(e,first))continue;const [c,d]=evidenceOf(e);add(first.port,c,d);add(e.port,a,b);}continue;
        }
        const drivers:Endpoint[]=[],consumers:Endpoint[]=[],own=new Map<string,Endpoint[]>();
        for(const e of n.endpoints){const [a,b]=evidenceOf(e);if(a)drivers.push(e);if(b)consumers.push(e);if((a||b)&&ports.get(e.port)?.direction==='unknown'){const list=own.get(e.port)??[];list.push(e);own.set(e.port,list);}}
        const countDrivers=overlapCounter(drivers),countConsumers=overlapCounter(consumers);
        const ownCounters=new Map([...own].map(([id,es])=>[id,[overlapCounter(es.filter(e=>evidenceOf(e)[0])),overlapCounter(es.filter(e=>evidenceOf(e)[1]))] as const]));
        for(const e of unknown){const self=ownCounters.get(e.port);add(e.port,countDrivers(e)-(self?.[0](e)??0),countConsumers(e)-(self?.[1](e)??0));}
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
/** Classify the complete visual graph, never the currently masked subgraph.
 * A net is useful when it has a drawable range-compatible branch. An instance
 * is useful when a branch reaches another node, or a literal/unknown explicit
 * binding must be preserved. Passive interface owners are not such bindings.
 * This is a view policy, not a proof of unused RTL. */
export function automaticMaskKeys(d:Design):Set<string>{
    const result=new Set<string>(),ids=new Set(d.nodes.map(n=>n.id));
    const ports=new Map(d.nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const)));
    const attached=new Set<string>(),connected=new Set<string>();
    const explicit=(p:Port|undefined)=>!!p&&(p.status==='constant'||p.status==='unknown'&&!p.referenceOnly&&!!p.reference);
    for(const net of d.nets){
        const pairs=visiblePairs(net,ids);
        let preserve=false;
        for(const e of net.endpoints){attached.add(e.port);if(explicit(ports.get(e.port)))preserve=true;}
        if(!pairs.length&&!preserve)result.add(maskKey('net',net.id));
        for(const [a,b] of pairs)if(a.node!==b.node){connected.add(a.node);connected.add(b.node);}
    }
    for(const n of d.nodes){
        for(const p of n.ports){
            if(explicit(p))connected.add(n.id);
            else if(!attached.has(p.id))result.add(maskKey('port',p.id));
        }
        if(n.kind==='instance'&&!connected.has(n.id))result.add(maskKey('instance',n.id));
    }
    return result;
}
/** Derived view only. Persist explicit true/false overrides, not defaults. */
export function applyMaskDefaults(l:Layout,defaults:ReadonlySet<string>):Layout{
    const masks:Layout['masks']=Object.create(null);
    for(const k of defaults)masks[k]=true;
    return {...l,masks:Object.assign(masks,l.masks)};
}
export function projectedHiddenPorts(d:Design,l:Layout):Set<string>{
    return hiddenPorts(signalEntries(d),l);
}


/** Quotient projection: contract only explicit whole-interface bindings of the
 * same static object. No scalar member is electrically merged with that object. */
export function diagramDesign(d:Design):Design {
    const attachments=d.interfaceAttachments??[];
    if(!attachments.length)return d;
    const removed=new Set(attachments.filter(a=>!a.owner).flatMap(a=>a.ports));
    const nodes=d.nodes.map(n=>({...n,ports:n.ports.filter(p=>!removed.has(p.id))}));
    const byNode=new Map(nodes.map(n=>[n.id,n]));
    const byPort=new Map(nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const)));
    // Interface members on the declaration object are passive visual taps. Show
    // them only when an ordinary port or PL explicitly accesses the member.
    const ownerIds=new Set(attachments.filter(a=>a.owner).map(a=>a.node));
    const passive=new Set(nodes.flatMap(n=>n.ports.filter(p=>
        n.interfaceInstance||n.kind==='top'&&!!p.interfaceType||ownerIds.has(n.id)&&!!p.referenceOnly
    ).map(p=>p.id)));
    const used=new Set<string>(),votes=new Map<string,Set<PortSide>>();
    const nets:Net[]=[];
    for(const n of d.nets){
        const endpoints=n.endpoints.filter(e=>!removed.has(e.port));
        const explicit=endpoints.filter(e=>!passive.has(e.port));
        // Unused interface declaration members and contracted member-only nets
        // are not entries in the diagram. Ordinary standalone signals remain.
        if(!explicit.length&&(endpoints.some(e=>passive.has(e.port))||n.endpoints.some(e=>removed.has(e.port))||n.group))continue;
        const bySide:Record<PortSide,Endpoint[]>={left:[],right:[],bottom:[]};
        for(const q of explicit){const p=byPort.get(q.port);bySide[p?portSide(p):'bottom'].push(q);}
        const counters=([['left','right'],['right','left'],['bottom','bottom']] as const).map(([source,target])=>({target,count:overlapCounter(bySide[source])}));
        for(const e of endpoints){
            used.add(e.port);
            if(!passive.has(e.port))continue;
            const signs=votes.get(e.port)??new Set<PortSide>();
            for(const {target,count} of counters)if(count(e)>0)signs.add(target);
            votes.set(e.port,signs);
        }
        nets.push({...n,endpoints});
    }
    for(const node of nodes)node.ports=node.ports.flatMap(p=>{
        if(!passive.has(p.id))return [p];
        if(!used.has(p.id))return [];
        const sides=votes.get(p.id)??new Set<PortSide>();
        return [{...p,direction:'unknown' as const,displaySide:sides.size===1?[...sides][0]:'bottom' as const,displayReason:'Interface member tap: opposite of consistently resolved or inferred scalar port side'}];
    });
    const objects=new Map<string,Net>(),fallbacks=new Map<string,Net>(),visualIds=new Set(nodes.flatMap(n=>n.ports.map(p=>p.id)));
    for(const a of attachments){
        const node=byNode.get(a.node);if(!node)continue;
        const id=JSON.stringify([node.id,'interface-object',a.name,a.object??'']);
        if(visualIds.has(id))continue;visualIds.add(id);
        const p:Port={id,name:a.name,location:a.location,direction:'unknown',status:a.object?(a.uncertain?'unknown':'connected'):a.expression?'unknown':'open',reference:a.expression??a.object,referenceOnly:!!a.owner,interfaceObject:true,displayReason:'Whole interface / object binding; member directions are not shown'};
        node.ports.push(p);
        if(a.object===undefined){
            const f=a.fallback;if(!f)continue;
            const owner=byNode.get(f.node);if(!owner)continue;
            const key=JSON.stringify([f.node,f.path]),ownerPort=JSON.stringify([f.node,'interface-reference',f.path]);
            let n=fallbacks.get(key);
            if(!n){
                if(!visualIds.has(ownerPort)){visualIds.add(ownerPort);owner.ports.push({id:ownerPort,name:f.name,location:f.location,direction:'unknown',status:'unknown',reference:f.path,referenceOnly:true,interfaceObject:true,displayReason:'Unverified typed interface source reference'});}
                n={id:JSON.stringify([d.module,'interface-reference',f.node,f.path]),name:f.path,group:f.path,location:a.location,kind:'reference',uncertain:true,endpoints:[{node:f.node,port:ownerPort,role:'unknown'}]};
                fallbacks.set(key,n);
            }
            n.endpoints.push({node:a.node,port:id,role:'unknown'});continue;
        }
        let n=objects.get(a.object);
        if(!n){n={id:JSON.stringify([d.module,'interface-object',a.object]),name:a.object,group:a.object,location:a.location,kind:'interface',uncertain:false,endpoints:[]};objects.set(a.object,n);}
        n.uncertain||=a.uncertain;
        n.endpoints.push({node:a.node,port:id,role:'unknown'});
    }
    return {...d,interfaceAttachments:undefined,nodes,nets:[...nets,...objects.values(),...fallbacks.values()]};
}
export function visibleNodes(d:Design,l:Layout):Node[]{
    return d.nodes.filter(n=>n.kind!=='instance'||!isMasked(l,maskKey('instance',n.id)));
}

// Resolve a text cursor only against the requested source and current semantic model.
export function revealTarget(design:Design,uri:string,offset:number):{node:string}|{nodes:string[]}|{signal:string}|undefined {
    // Source locations are half-open UTF-16 spans, just like VS Code ranges.
    const contains=(location:Location|undefined)=>location?.uri===uri&&location.start<=offset&&offset<location.end;
    const nodes=design.nodes.filter(n=>n.kind==='instance'&&contains(n.location));
    const entries=signalEntries(design),byPort=new Map<string,Set<string>>();
    for(const e of entries)for(const p of e.ports){const keys=byPort.get(p)??new Set<string>();keys.add(e.key);byPort.set(p,keys);}
    // A precise binding wins over its enclosing instance only if it identifies
    // exactly one signal. Shared wildcard/generate spans must not pick a random net.
    const candidates=nodes.flatMap(n=>n.ports.filter(p=>contains(p.location)&&(p.location.start>n.location.start||p.location.end<n.location.end)));
    const keys=new Set(candidates.flatMap(p=>[...(byPort.get(p.id)??[])]));
    if(candidates.length&&keys.size===1&&candidates.every(p=>byPort.get(p.id)?.size===1))return {signal:[...keys][0]};
    if(nodes.length>1)return {nodes:nodes.map(n=>n.id)};
    if(nodes.length===1)return {node:nodes[0].id};
    const matching=entries.filter(i=>contains(i.location));
    if(matching.length===1)return {signal:matching[0].key};
    // Several members can share the declaration span of a whole interface.
    // Prefer its unique object attachment, never an arbitrary scalar member.
    const objects=new Set(design.nets.filter(n=>n.kind==='interface').map(n=>maskKey('net',n.id)));
    const whole=matching.filter(i=>objects.has(i.key));
    if(whole.length===1)return {signal:whole[0].key};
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
