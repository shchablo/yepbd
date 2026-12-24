import { blockGeometry } from '../block.js';
import type { Row } from '../block.js';
import { drawioDocument } from '../drawio.js';
import type { DiagramBlock, DiagramLabel, DiagramNet, DiagramBranch } from '../drawio.js';
import type { Design, Layout, Point, ToHost, ToView, Viewport } from '../model';
import { emptyLayout, GRID, point } from '../layout.js';
import { instanceEntries, isMasked, maskKey, hiddenPorts, signalEntries, visiblePairs, visibleNodes, automaticMaskKeys, applyMaskDefaults } from '../display.js';
import type { ListEntry } from '../display.js';
import { automaticPositions, freePosition, routeBranches, mergeSegments, placementConflict } from '../geometry.js';
import type { Anchor, Rect, BlockSize, RouteRequest } from '../geometry.js';
declare function acquireVsCodeApi(): {postMessage(message:ToHost):void};
const api=acquireVsCodeApi(),send=(message:ToHost)=>api.postMessage(message);
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const svg=document.getElementById('diagram') as unknown as SVGSVGElement;
const world=document.getElementById('world') as unknown as SVGGElement;
const NS='http://www.w3.org/2000/svg';
function el<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>={},text?:string):SVGElementTagNameMap[K]{const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;return e;}
let defaultMasks=new Set<string>();
let design:Design|undefined,layout:Layout=emptyLayout(),revision=0,stale=false,view:Viewport={x:20,y:20,zoom:1};
const positions=new Map<string,Point>(),sizes=new Map<string,BlockSize>(),anchors=new Map<string,Anchor>(),nodeEls=new Map<string,SVGGElement>(),netEls=new Map<string,SVGGElement>();
const exportLabels=new Map<string,DiagramLabel[]>();
const routedPairs=new Map<string,ReturnType<typeof visiblePairs>>();
let exportNets:DiagramNet[]=[];
const selected=new Set<string>(),selectedSignals=new Set<string>(),closedList=new Set<string>();
let fitNext=false;
let routing:Worker|undefined,routerUrl:string|undefined,fitAfterRoute=false;
function stopRouting(){routing?.terminate();routing=undefined;}
const routeCache=new Map<string,(Point[]|undefined)[]>();
function startRouting(data:[Rect[],Anchor[],RouteRequest[]],paint:(routes:(Point[]|undefined)[])=>void){
    stopRouting();
    // Geometry and ordered routing groups are the full input to the router.
    // Cache completed plans only, never interrupted jobs or drag previews.
    const key=drag?'':JSON.stringify(data);
    const cached=routeCache.get(key);
    if(cached){paint(cached);return;}
    const complete=(paths:(Point[]|undefined)[])=>{
        if(key&&key.length<4000000&&paths.length<=2000){
            if(routeCache.size>=4)routeCache.delete(routeCache.keys().next().value!);
            routeCache.set(key,paths);
        }
        paint(paths);
    };
    const encoded=document.body.dataset.router;
    if(data[2].length>=12&&encoded&&!encoded.startsWith('{')){
        try{
            routerUrl??=URL.createObjectURL(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'text/javascript'}));
            const worker=routing=new Worker(routerUrl);
            const finish=(paths?:(Point[]|undefined)[])=>{
                if(worker!==routing)return;
                stopRouting();complete(paths??routeBranches(...data));
                if(fitAfterRoute){fitAfterRoute=false;fit(false);saveView();}
            };
            worker.onmessage=e=>finish(e.data);worker.onerror=e=>{e.preventDefault();finish();};
            worker.postMessage(data);updateStatus();return;
        }catch{stopRouting();}
    }
    complete(routeBranches(...data,!drag));
}
window.addEventListener('unload',()=>{stopRouting();if(routerUrl)URL.revokeObjectURL(routerUrl);});

let deferRouting=false,largeDiagram=false;
const nudges:Point[]=[];
let nudgePending=false;
let focusNode:string|undefined,signals:ListEntry[]=[],instances:ListEntry[]=[],hidden=new Set<string>(),connections:SVGGElement,blocks:SVGGElement,frame=0,routeFailures=0;
let lastNodeClick:{id:string;time:number;point:Point}|undefined;
let drag:{kind:'node';pointer:number;start:Point;original:Map<string,Point>;clicked:string}|{kind:'pan';pointer:number;start:Point;original:Point}|undefined;
const setView=()=>{world.setAttribute('transform',`translate(${view.x} ${view.y}) scale(${view.zoom})`);const pattern=document.getElementById('grid-pattern')!;pattern.setAttribute('patternTransform',`translate(${view.x} ${view.y}) scale(${view.zoom})`);document.getElementById('grid-background')!.setAttribute('opacity',String(view.zoom<.3?0:Math.min(1,(view.zoom-.3)*2)));};
// Read the canvas origin once per input frame. Repeated reads after SVG
// writes can synchronously force style and layout for the entire drawing.
let canvasRect:DOMRect|undefined,transformFrame=0;
function queueTransform(){
    if(!transformFrame)transformFrame=requestAnimationFrame(()=>{transformFrame=0;setView();});
}
const screen=(e:PointerEvent|WheelEvent):Point=>{
    if(!canvasRect){canvasRect=svg.getBoundingClientRect();requestAnimationFrame(()=>{canvasRect=undefined;});}
    return {x:e.clientX-canvasRect.left,y:e.clientY-canvasRect.top};
};
const local=(e:PointerEvent|WheelEvent):Point=>{const p=screen(e);return{x:(p.x-view.x)/view.zoom,y:(p.y-view.y)/view.zoom};};
let viewFrame=0;
const saveView=()=>{if(viewFrame)return;const rev=revision;viewFrame=requestAnimationFrame(()=>{viewFrame=0;if(design&&revision===rev)send({type:'viewport',revision,module:design.module,viewport:{...view}});});};
const shown=()=>design?visibleNodes(design,layout).filter(n=>n.kind!=='top'||n.ports.length||n.parameters.length||design!.nodes.length===1):[];
const rect=(id:string):Rect|undefined=>{const p=positions.get(id),s=sizes.get(id);return p&&s?{...p,...s}:undefined;};
const bodies=()=>[...nodeEls.keys()].flatMap(id=>{const r=rect(id);return r?[r]:[];});
function automatic(){return design?automaticPositions(design,shown(),layout,sizes):new Map<string,Point>();}
function render(){if(!design)return;stopRouting();deferRouting=false;if(frame){cancelAnimationFrame(frame);frame=0;}signals=signalEntries(design);signalIndex.clear();for(const e of signals)signalIndex.set(e.key,e);instances=instanceEntries(design);if(focusNode&&isMasked(layout,maskKey('instance',focusNode)))focusNode=undefined;hidden=hiddenPorts(signals,layout);world.replaceChildren();connections=el('g');blocks=el('g');world.append(connections,blocks);anchors.clear();nodeEls.clear();sizes.clear();netEls.clear();exportLabels.clear();svg.classList.toggle('stale',stale);
    positions.clear();routedPairs.clear();const visibleIds=new Set(shown().map(n=>n.id));for(const net of design.nets)if(!isMasked(layout,maskKey('net',net.id)))routedPairs.set(net.id,visiblePairs(net,visibleIds));
    for(const n of design.nodes)if(layout.positions[n.id])positions.set(n.id,{...layout.positions[n.id]});
    const geometry=shown().map(n=>{
        const g=blockGeometry(n,layout,hidden);
        sizes.set(n.id,{w:g.w,h:g.h,below:g.below});return g;
    });
    const defaults=automatic(),occupied:Rect[]=[];
    // Existing positions reserve space before adding new nodes. Never overlap block bodies.
    for(const {n,w,h,below} of [...geometry].sort((a,b)=>Number(positions.has(b.n.id))-Number(positions.has(a.n.id)))){const p=freePosition(positions.get(n.id)??defaults.get(n.id)!,{w,h,below},occupied);positions.set(n.id,p);occupied.push({...p,w,h,below});}
    for(const {n,left,right,bottom,bottomPins,bottomWidth,mainH,w,h} of geometry){const p=positions.get(n.id)!;const g=el('g',{class:`node ${n.kind}${n.interfaceInstance?' interface':''}${n.unresolved?' unresolved':''}`,transform:`translate(${p.x*GRID} ${p.y*GRID})`,'data-node':n.id});nodeEls.set(n.id,g);g.append(el('rect',{width:w*GRID,height:h*GRID,rx:3}),el('text',{x:10,y:19,class:'node-name'},n.name),el('text',{x:10,y:35,class:'node-type'},n.type));g.append(el('title',{},`${n.name} · ${n.type}${n.unresolved?' · definition unresolved':''}${n.definition?(n.parameters.length?' · double-click to open module definition (default parameters)':' · double-click to open module definition'):''}`));
        const labels:DiagramLabel[]=[{text:n.name,x:10,y:19,align:'start',kind:'name'},{text:n.type,x:10,y:35,align:'start',kind:'type'}];exportLabels.set(n.id,labels);
        const renderRow=(r:Row,x:number,y:number,alignment:'start'|'end'|'middle',pin?:{x:number;y:number;side:Anchor['side']})=>{
            if(r.kind!=='stub')labels.push({text:r.label,x,y,align:alignment,kind:r.kind});
            const text=el('text',{x,y,'text-anchor':alignment,class:r.kind==='section'?'section-label':r.kind==='param'?'param-label':'port-label'},r.label);if(r.kind!=='stub')g.append(text);text.append(el('title',{},r.tip??r.label));if(r.ports.length)text.setAttribute('data-port',r.ports[0].id);
            let line:SVGLineElement|undefined;
            if(pin&&r.ports.length){const dx=pin.side===2?0:pin.side,dy=pin.side===2?1:0;line=el('line',{x1:pin.x*GRID,x2:(pin.x+dx)*GRID,y1:pin.y*GRID,y2:(pin.y+dy)*GRID,class:'port-line','data-port':r.ports[0].id});line.append(el('title',{},r.tip??r.label));g.append(line);for(const port of r.ports)anchors.set(port.id,{x:pin.x+dx,y:pin.y+dy,side:pin.side});}
            const portMenu=(e:MouseEvent)=>{const ids=new Set(r.ports.map(p=>p.id));const entries=signals.filter(item=>item.ports.some(p=>ids.has(p)));const actions:MenuAction[]=[...(r.key?[{label:r.closed?'Expand':'Collapse',run:()=>send({type:'collapse',revision,key:r.key!,collapsed:!r.closed})}]:[])];if(r.kind==='port'||r.kind==='stub'){if(r.ports.length===1)actions.push({label:r.ports[0].referenceOnly?'Go to Port Source':'Go to Binding',run:()=>send({type:'navigate',revision,port:r.ports[0].id})});if(entries.length)actions.push({label:'Highlight Signal',run:()=>{focusNode=undefined;selected.clear();selectedSignals.clear();for(const item of entries)selectedSignals.add(item.key);applySelection();}});actions.push(...maskActions(entries));}if(actions.length)showMenu(e,actions);};text.addEventListener('contextmenu',portMenu);line?.addEventListener('contextmenu',portMenu);
            if(r.key){text.addEventListener('pointerdown',e=>e.stopPropagation());text.addEventListener('click',()=>{if(!stale)send({type:'collapse',revision,key:r.key!,collapsed:!r.closed});});}
        };
        for(const side of ['left','right']as const){const list=side==='left'?left:right;let offset=3;for(const r of list){const x=side==='left'?0:w,y=offset+1,sign=side==='left'?-1:1;offset+=r.height;renderRow(r,x*GRID-sign*10,y*GRID+4,side==='left'?'start':'end',{x,y,side:sign});}}
        if(bottom.length){
            const heading=bottom[0];heading.tip='Whole interface objects, bidirectional or unresolved signals. Collapse hides labels only; independent pins and routes stay in place.';
            renderRow(heading,w*GRID/2,(mainH+1)*GRID,'middle');
            // Every bottom pin has its own grid-aligned column, also when collapsed.
            let x=Math.floor((w-bottomWidth)/2);
            for(const {row,span} of bottomPins){const center=x+Math.floor(span/2);renderRow(row,center*GRID,(h-1)*GRID,'middle',{x:center,y:h,side:2});x+=span;}
        }
        blocks.append(g);
        g.addEventListener('pointerdown',e=>{if(e.button!==0||stale)return;e.stopPropagation();hideMenu();svg.focus({preventScroll:true});if(e.ctrlKey||e.metaKey||e.shiftKey){if(selected.has(n.id))selected.delete(n.id);else selected.add(n.id);}else if(!selected.has(n.id)){selected.clear();selected.add(n.id);}selectedSignals.clear();applySelection();const original=new Map([...selected].flatMap(id=>positions.has(id)&&nodeEls.has(id)?[[id,{...positions.get(id)!}] as [string,Point]]:[]));if(original.size){drag={kind:'node',pointer:e.pointerId,start:local(e),original,clicked:n.id};svg.setPointerCapture(e.pointerId);}});
        g.addEventListener('contextmenu',e=>{const item=instances.find(i=>i.node===n.id);if(item){if(!selected.has(n.id)){selected.clear();selected.add(n.id);applySelection();}showEntryMenu(e,item);}else showMenu(e,canvasActions());});
    }
    portIndex.clear();
    for(const e of blocks.querySelectorAll<SVGElement>('[data-port]')){
        const id=e.dataset.port!,list=portIndex.get(id)??[];list.push(e);portIndex.set(id,list);
    }
    drawConnections();setView();renderList();updateStatus();
}
function anchor(node:string,port:string):Anchor|undefined{const p=positions.get(node),a=anchors.get(port);return p&&a?{x:p.x+a.x,y:p.y+a.y,side:a.side}:undefined;}
const pathData=(points:Point[])=>points.map((p,i)=>`${i?'L':'M'} ${p.x*GRID} ${p.y*GRID}`).join(' ');
function drawConnections(){if(!design)return;connections.replaceChildren();netEls.clear();routeFailures=0;exportNets=[];const obstacles=bodies();
    const allAnchors=shown().flatMap(n=>n.ports.flatMap(p=>{const a=anchor(n.id,p.id);return a?[a]:[];}));
    const requests:RouteRequest[]=[],indices=new Map<string,(number|undefined)[]>();
    for(const net of design.nets){
        const ids:(number|undefined)[]=[];indices.set(net.id,ids);
        for(const [a,b] of routedPairs.get(net.id)??[]){
            const start=anchor(a.node,a.port),end=anchor(b.node,b.port);if(!start||!end){ids.push(undefined);continue;}
            const range=JSON.stringify([a.range??null,b.range??null]);ids.push(requests.length);requests.push({start,end,group:JSON.stringify([net.id,range]),net:net.id});
        }
    }
    startRouting([obstacles,allAnchors,requests],routes=>{
    if(!design)return;
    const failedPorts=new Set<string>();
    for(const net of design.nets){if(isMasked(layout,maskKey('net',net.id)))continue;const pairs=routedPairs.get(net.id)??[],group=el('g',{class:`net-group${net.uncertain||stale?' uncertain':''}`,'data-net':net.id});netEls.set(net.id,group);const paths=new Map<string,DiagramBranch[]>(),hits:SVGPathElement[]=[],key=maskKey('net',net.id),css=`net${net.uncertain||stale?' uncertain':''}${(net.width??1)>1||net.kind==='interface'?' bus':''}`;
        for(const [i,[a,b]]of pairs.entries()){
            const rangeKey=JSON.stringify([a.range??null,b.range??null]),index=indices.get(net.id)?.[i],points=index===undefined?undefined:routes[index];
            if(!points){routeFailures++;failedPorts.add(a.port);failedPorts.add(b.port);continue;}
            const bucket=paths.get(rangeKey)??[];bucket.push({source:a.port,target:b.port,points});paths.set(rangeKey,bucket);
            const hit=el('path',{d:pathData(points),class:'net-hit'});hit.append(el('title',{},`${net.name}${b.range?` [${b.range[1]}:${b.range[0]}]`:''}${net.kind==='interface'?' — shared interface / object; not a scalar net':net.kind==='reference'?' — source reference; direction unverified':net.uncertain?' — uncertain':''}`));hits.push(hit);
            hit.addEventListener('contextmenu',e=>{const item=signalIndex.get(key);if(item)showEntryMenu(e,item);});
            hit.addEventListener('pointerdown',e=>{if(e.button!==0||stale)return;e.stopPropagation();hideMenu();selected.clear();if(!(e.ctrlKey||e.metaKey))selectedSignals.clear();selectedSignals.add(key);applySelection();svg.focus({preventScroll:true});});
        }
        for(const [range,bucket] of paths){exportNets.push({name:net.name,id:net.id,range,uncertain:net.uncertain||stale,bus:(net.width??1)>1||net.kind==='interface',branches:bucket});const merged=mergeSegments(bucket.map(b=>b.points));const d=merged.segments.map(s=>pathData([s.a,s.b])).join(' ');if(d)group.append(el('path',{d,class:css}));for(const p of merged.junctions)group.append(el('circle',{cx:p.x*GRID,cy:p.y*GRID,r:3,class:'junction'}));}
        group.append(...hits);if(group.childNodes.length){group.addEventListener('pointerenter',()=>group.classList.add('hover'));group.addEventListener('pointerleave',()=>group.classList.remove('hover'));connections.append(group);}
    }
    for(const line of blocks.querySelectorAll<SVGLineElement>('.port-line'))line.classList.toggle('route-unavailable',failedPorts.has(line.getAttribute('data-port')??''));
    lastFocus=undefined;applySelection();updateStatus();
    });
}
const signalIndex=new Map<string,ListEntry>(),portIndex=new Map<string,SVGElement[]>(),rowIndex=new Map<string,HTMLElement>();
const highlighted=new Set<Element>();
let lastFocus:string|undefined;
function applySelection(){
    for(const e of highlighted)e.classList.remove('selected','linked','port-selected');
    highlighted.clear();
    const mark=(e:Element|undefined,cls='selected')=>{if(e){e.classList.add(cls);highlighted.add(e);}};
    for(const id of selected){mark(nodeEls.get(id));mark(rowIndex.get(maskKey('instance',id)));}
    for(const key of selectedSignals){
        mark(rowIndex.get(key));
        const entry=signalIndex.get(key);if(!entry)continue;
        if(key.startsWith('["net",'))mark(netEls.get(JSON.parse(key)[1]));
        for(const id of entry.ports)for(const e of portIndex.get(id)??[]){mark(e,'port-selected');mark(e.parentElement??undefined,'linked');}
    }
    if(focusNode===lastFocus)return;
    lastFocus=focusNode;
    const peers=new Set([focusNode]);
    for(const n of design?.nets??[]){
        const related=!!focusNode&&n.endpoints.some(e=>e.node===focusNode);
        if(related)for(const e of n.endpoints)peers.add(e.node);
        netEls.get(n.id)?.classList.toggle('dimmed',!!focusNode&&!related);
    }
    for(const [id,g] of nodeEls)g.classList.toggle('dimmed',!!focusNode&&!peers.has(id));
}
function renderList(){rowIndex.clear();const list=$('items');list.replaceChildren();const q=$<HTMLInputElement>('filter').value.toLowerCase(),filter=$<HTMLSelectElement>('mask-filter').value,source=$<HTMLSelectElement>('list-kind').value==='instances'?instances:signals,groups=new Map<string,ListEntry[]>();let count=0;
    $('mask-filter').hidden=false;
    for(const item of source){const masked=isMasked(layout,item.key);if((filter==='visible'&&masked||filter==='masked'&&!masked)||!`${item.group} ${item.name} ${item.detail}`.toLowerCase().includes(q))continue;const group=groups.get(item.group)??[];group.push(item);groups.set(item.group,group);count++;}
    const fragment=document.createDocumentFragment();for(const[group,entries]of [...groups].sort(([a],[b])=>a.localeCompare(b))){if(source===signals){const h=document.createElement('button');h.className='list-group';h.textContent=`${closedList.has(group)?'▸':'▾'} ${group||'Signals'}`;h.addEventListener('click',()=>{if(closedList.has(group))closedList.delete(group);else closedList.add(group);renderList();});h.addEventListener('contextmenu',e=>showMenu(e,[{label:closedList.has(group)?'Expand':'Collapse',run:()=>h.click()},...maskActions(signals.filter(i=>i.group===group))]));fragment.append(h);if(closedList.has(group)&&!q)continue;}
        for(const item of entries.sort((a,b)=>a.name.localeCompare(b.name))){const row=document.createElement('button');row.type='button';row.className=`list-row${isMasked(layout,item.key)?' masked':''}`;row.dataset.key=item.key;rowIndex.set(item.key,row);const name=document.createElement('span');name.className='name';name.textContent=item.name;const detail=document.createElement('span');detail.className='detail';detail.textContent=item.detail;const state=document.createElement('span');state.className='mask-state';state.textContent=isMasked(layout,item.key)?'Masked':'';row.append(name,detail);row.append(state);row.title=item.detail;
            row.addEventListener('click',e=>{if(!(e.ctrlKey||e.metaKey||e.shiftKey)){selected.clear();selectedSignals.clear();}const set=item.node?selected:selectedSignals,id=item.node??item.key;if(set.has(id)&&(e.ctrlKey||e.metaKey||e.shiftKey))set.delete(id);else set.add(id);applySelection();});row.addEventListener('dblclick',()=>{const n=design?.nodes.find(n=>n.id===item.node);if(n?.definition)send({type:'openChild',revision,node:n.id});else navigate(item);});row.addEventListener('contextmenu',e=>{if(item.node?!selected.has(item.node):!selectedSignals.has(item.key)){selected.clear();selectedSignals.clear();if(item.node)selected.add(item.node);else selectedSignals.add(item.key);applySelection();}showEntryMenu(e,item);});row.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){const r=row.getBoundingClientRect();showEntryMenu(new MouseEvent('contextmenu',{clientX:r.left,clientY:r.bottom,cancelable:true}),item);}});fragment.append(row);
        }}if(!count){const empty=document.createElement('div');empty.className='empty-list';empty.textContent='No matching items';fragment.append(empty);}list.append(fragment);$('list-count').textContent=`${count}/${source.length}`;applySelection();}
function updateStatus(message?:string){const text=message??(stale?'STALE — source analysis incomplete':routing?'Routing connections…':[design?.incomplete?'Partial RTL analysis — see Problems':'',routeFailures?`${routeFailures} connection routes unavailable — move blocks or use Auto Layout`:''].filter(Boolean).join(' · '));$('status').textContent=text;$('status').hidden=!text;}
function navigate(item:ListEntry){if(!stale&&item.location)send(item.node?{type:'navigate',revision,node:item.node}:{type:'navigate',revision,signal:item.key});}
interface MenuAction{label:string;run:()=>void;}
function maskActions(items:ListEntry[]):MenuAction[]{if(!items.length)return[];const visible=items.filter(i=>!isMasked(layout,i.key)),masked=items.filter(i=>isMasked(layout,i.key));const action=(entries:ListEntry[],mask:boolean):MenuAction=>({label:`${mask?'Mask':'Unmask'}${items.length>1?' selection':''}`,run:()=>send({type:'masks',revision,keys:entries.map(i=>i.key),masked:mask})});return[...(visible.length?[action(visible,true)]:[]),...(masked.length?[action(masked,false)]:[])];}
function showEntryMenu(e:MouseEvent,item:ListEntry){const entries=item.node?instances.filter(i=>i.node&&(selected.has(i.node)||i.key===item.key)):signals.filter(i=>selectedSignals.has(i.key)||i.key===item.key);const actions:MenuAction[]=[];if(item.location)actions.push({label:item.node?'Go to Instance':'Go to Source',run:()=>navigate(item)});const n=design?.nodes.find(n=>n.id===item.node);if(n?.definition)actions.push({label:'Open Block Design',run:()=>send({type:'openChild',revision,node:n.id})},{label:'Go to Definition',run:()=>send({type:'navigate',revision,node:n.id,definition:true})});if(n&&!isMasked(layout,item.key))actions.push({label:focusNode===n.id?'Clear Focus':'Focus',run:()=>{focusNode=focusNode===n.id?undefined:n.id;applySelection();}});actions.push(...maskActions(entries));if(item.node&&selected.size>1)actions.push({label:'Align left',run:()=>align('x')},{label:'Align top',run:()=>align('y')});showMenu(e,actions);}
function align(axis:'x'|'y'){const ids=[...selected].filter(id=>nodeEls.has(id));if(ids.length<2)return;const value=Math.min(...ids.map(id=>positions.get(id)![axis])), proposed=Object.fromEntries(ids.map(id=>[id,{...positions.get(id)!,[axis]:value}]));const rects=[...nodeEls.keys()].map(id=>({...proposed[id]??positions.get(id)!,...sizes.get(id)!}));if(rects.some((r,i)=>rects.slice(i+1).some(q=>placementConflict(r,q)))){updateStatus('Alignment would violate block or connection clearance');return;}send({type:'positions',revision,positions:proposed});}
// One completed keyboard step is one ordinary positions edit, with the same grid and clearance as dragging.
function nextNudge(){
    if(nudgePending||drag||stale)return;
    while(nudges.length){
        const delta=nudges.shift()!,ids=[...selected].filter(id=>nodeEls.has(id));
        if(!ids.length){nudges.length=0;return;}
        const moving=new Set(ids),stationary=[...nodeEls.keys()].filter(id=>!moving.has(id)).flatMap(id=>{const r=rect(id);return r?[r]:[];});
        const changes=Object.fromEntries(ids.map(id=>{const p=positions.get(id)!;return[id,{x:p.x+delta.x,y:p.y+delta.y}];}));
        if(Object.entries(changes).some(([id,p])=>!point(p)||stationary.some(o=>placementConflict({...p,...sizes.get(id)!},o))))continue;
        nudgePending=true;send({type:'positions',revision,positions:changes});return;
    }
}
const arrowDelta:Record<string,Point>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}};
function autoLayout(){if(stale)return;fitNext=true;send({type:'positions',revision,positions:{},clear:true});}
function exportSvg(){if(routing){updateStatus();return;}if(!design||!nodeEls.size||drag)return;if(frame){cancelAnimationFrame(frame);frame=0;drawConnections();}const transient=[...world.querySelectorAll<SVGElement>('.selected,.linked,.dimmed,.hover,.port-selected')].map(e=>[e,e.getAttribute('class')??''] as const);for(const [e]of transient)e.classList.remove('selected','linked','dimmed','hover','port-selected');const clone=world.cloneNode(true) as SVGGElement,original=[world,...world.querySelectorAll<SVGElement>('*')],copies=[clone,...clone.querySelectorAll<SVGElement>('*')];for(let i=0;i<original.length;i++){const css=getComputedStyle(original[i]);for(const prop of ['fill','stroke','stroke-width','stroke-dasharray','font-size','font-weight','font-family','opacity','text-anchor'])copies[i].setAttribute(prop,css.getPropertyValue(prop));}for(const [e,c]of transient)e.setAttribute('class',c);clone.removeAttribute('transform');for(const e of clone.querySelectorAll('.net-hit'))e.remove();const b=world.getBBox(),out=el('svg',{xmlns:NS,viewBox:`${b.x-12} ${b.y-12} ${b.width+24} ${b.height+24}`,width:Math.ceil(b.width+24),height:Math.ceil(b.height+24)});out.append(clone);send({type:'export',revision,format:'svg',content:new XMLSerializer().serializeToString(out)});}
function exportDrawio(){if(routing){updateStatus();return;}
    if(!design||!nodeEls.size||drag)return;
    // Rebuild pending routes if the last keyboard or pointer update has not painted yet.
    if(frame){cancelAnimationFrame(frame);frame=0;drawConnections();}
    const blocks:DiagramBlock[]=shown().flatMap(n=>{
        const r=rect(n.id);if(!r||!nodeEls.has(n.id))return[];
        return [{...r,id:n.id,name:n.name,type:n.type,dashed:!!(n.unresolved||n.interfaceInstance||n.kind==='pl'),labels:exportLabels.get(n.id)??[],pins:n.ports.flatMap(p=>{const a=anchors.get(p.id);return a?[{id:p.id,name:p.name,anchor:a}]:[];})}];
    });
    const notice=[design.incomplete?'partial RTL analysis':'',routeFailures?`${routeFailures} routes unavailable`:''].filter(Boolean).join('; ');
    try{send({type:'export',revision,format:'drawio',content:drawioDocument(design.module,blocks,exportNets,notice)});}catch{updateStatus('Unable to export the current route graph');}
}
function canvasActions():MenuAction[]{return[{label:'Fit to View',run:()=>fit()},{label:'Auto Layout',run:autoLayout},{label:'Reset View State',run:()=>send({type:'reset',revision})},{label:'Refresh',run:()=>send({type:'refresh'})},{label:'Undo',run:()=>send({type:'undo',revision})},{label:'Redo',run:()=>send({type:'redo',revision})},{label:'Export SVG',run:exportSvg},{label:'Export draw.io',run:exportDrawio},{label:'Export Connections',run:()=>send({type:'connections',revision})},{label:'Export Layout',run:()=>send({type:'exportLayout',revision,positions:Object.fromEntries(positions)})},{label:'Import Layout',run:()=>send({type:'importLayout',revision})}];}
function showMenu(e:MouseEvent,actions:MenuAction[]){e.preventDefault();e.stopPropagation();hideMenu();if(stale)actions=actions.filter(a=>a.label==='Refresh'||a.label==='Fit to View');if(!actions.length)return;const menu=$('context');menu.replaceChildren();for(const a of actions){const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.textContent=a.label;b.addEventListener('click',()=>{hideMenu();a.run();});menu.append(b);}menu.hidden=false;menu.style.left=`${Math.max(0,Math.min(e.clientX,window.innerWidth-menu.offsetWidth))}px`;menu.style.top=`${Math.max(0,Math.min(e.clientY,window.innerHeight-menu.offsetHeight))}px`;menu.querySelector('button')?.focus();}
function hideMenu(){$('context').hidden=true;}
function fit(persist=true){if(!nodeEls.size)return;fitAfterRoute=!!routing;const b=world.getBBox(),r=svg.getBoundingClientRect();view.zoom=Math.max(.05,Math.min(2,(r.width-32)/Math.max(1,b.width),(r.height-32)/Math.max(1,b.height)));view.x=(r.width-b.width*view.zoom)/2-b.x*view.zoom;view.y=(r.height-b.height*view.zoom)/2-b.y*view.zoom;setView();if(persist)saveView();}
svg.addEventListener('contextmenu',e=>showMenu(e,canvasActions()));svg.addEventListener('pointerdown',e=>{if(e.button!==0&&e.button!==1)return;hideMenu();svg.focus({preventScroll:true});if(e.button===0){if(selected.size||selectedSignals.size||focusNode){selected.clear();selectedSignals.clear();focusNode=undefined;applySelection();}}drag={kind:'pan',pointer:e.pointerId,start:screen(e),original:{x:view.x,y:view.y}};svg.setPointerCapture(e.pointerId);});
svg.addEventListener('pointermove',e=>{if(!drag||drag.pointer!==e.pointerId)return;const p=drag.kind==='pan'?screen(e):local(e),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
    if(drag.kind==='pan'){fitAfterRoute=false;view.x=drag.original.x+dx;view.y=drag.original.y+dy;queueTransform();return;}
    if(drag.kind==='node'){const original=drag.original,stationary=[...nodeEls.keys()].filter(id=>!original.has(id)).flatMap(id=>{const r=rect(id);return r?[r]:[];});const proposed=[...original].map(([id,q])=>[id,{x:Math.round(q.x+dx/GRID),y:Math.round(q.y+dy/GRID)}] as const);if(proposed.some(([id,q])=>!point(q)||stationary.some(o=>placementConflict({...q,...sizes.get(id)!},o))))return;if(proposed.every(([id,q])=>positions.get(id)?.x===q.x&&positions.get(id)?.y===q.y))return;for(const[id,q]of proposed){positions.set(id,q);nodeEls.get(id)?.setAttribute('transform',`translate(${q.x*GRID} ${q.y*GRID})`);}}
    if(largeDiagram){stopRouting();deferRouting=true;connections.style.visibility='hidden';}else if(!frame)frame=requestAnimationFrame(()=>{frame=0;drawConnections();});});
function end(e:PointerEvent,cancel=false){if(!drag||drag.pointer!==e.pointerId)return;const d=drag;drag=undefined;const needsRoute=deferRouting||!!frame;deferRouting=false;connections.style.visibility='';if(frame){cancelAnimationFrame(frame);frame=0;}if(d.kind==='node'){if(cancel){for(const[id,p]of d.original)positions.set(id,p);render();}else{const changes=Object.fromEntries([...d.original].filter(([id,p])=>{const q=positions.get(id)!;return p.x!==q.x||p.y!==q.y;}).map(([id])=>[id,positions.get(id)!]));if(!Object.keys(changes).length&&needsRoute)drawConnections();if(Object.keys(changes).length){lastNodeClick=undefined;send({type:'positions',revision,positions:changes});}else if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey){const p=local(e),now=performance.now(),previous=lastNodeClick;lastNodeClick={id:d.clicked,time:now,point:p};if(previous?.id===d.clicked&&now-previous.time<400&&Math.hypot(p.x-previous.point.x,p.y-previous.point.y)<8){lastNodeClick=undefined;if(design?.nodes.find(n=>n.id===d.clicked)?.definition)send({type:'openChild',revision,node:d.clicked});}}}}
    else if(!cancel&&(view.x!==d.original.x||view.y!==d.original.y))saveView();}
svg.addEventListener('pointerup',e=>end(e));svg.addEventListener('pointercancel',e=>end(e,true));svg.addEventListener('wheel',e=>{e.preventDefault();fitAfterRoute=false;const p=local(e),s=screen(e);view.zoom=Math.max(.05,Math.min(8,view.zoom*Math.exp(-e.deltaY*.001)));view.x=s.x-p.x*view.zoom;view.y=s.y-p.y*view.zoom;queueTransform();saveView();},{passive:false});
document.addEventListener('pointerdown',()=>{nudges.length=0;},true);document.addEventListener('pointerdown',e=>{if(!(e.target as Element).closest('#context'))hideMenu();});document.addEventListener('keydown',e=>{if(e.key==='Escape'){nudges.length=0;hideMenu();selected.clear();selectedSignals.clear();focusNode=undefined;applySelection();return;}if((e.target as Element).closest('input,select,textarea,#context'))return;const ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();if(Object.hasOwn(arrowDelta,e.key)&&!ctrl&&!e.altKey&&!e.shiftKey&&selected.size&&!stale&&!drag&&(e.target as Element).closest('#diagram,.list-row')){e.preventDefault();svg.focus({preventScroll:true});if(nudges.length<64)nudges.push(arrowDelta[e.key]);nextNudge();return;}if(ctrl&&['z','y'].includes(key)){nudges.length=0;e.preventDefault();send({type:key==='y'||e.shiftKey?'redo':'undo',revision});}else if(key==='f'&&!ctrl){e.preventDefault();fit();}});
$('fit').addEventListener('click',()=>fit());$('back').addEventListener('click',()=>send({type:'back',revision}));$('modules').addEventListener('change',()=>send({type:'select',module:$<HTMLSelectElement>('modules').value}));for(const id of ['filter','list-kind','mask-filter'])$(id).addEventListener(id==='filter'?'input':'change',renderList);
const panel=$('list-panel'),splitter=$('splitter');$('toggle-list').addEventListener('click',()=>{const closed=panel.classList.toggle('collapsed');$('toggle-list').textContent=closed?'⌃':'⌄';$('toggle-list').setAttribute('aria-expanded',String(!closed));});let resizing:number|undefined;splitter.addEventListener('pointerdown',e=>{resizing=e.pointerId;splitter.setPointerCapture(e.pointerId);panel.classList.remove('collapsed');$('toggle-list').textContent='⌄';$('toggle-list').setAttribute('aria-expanded','true');});splitter.addEventListener('pointermove',e=>{if(resizing!==e.pointerId)return;const height=Math.max(84,Math.min(window.innerHeight*.65,window.innerHeight-e.clientY));panel.style.setProperty('--list-height',`${height}px`);});splitter.addEventListener('pointerup',()=>resizing=undefined);splitter.addEventListener('pointercancel',()=>resizing=undefined);splitter.addEventListener('keydown',e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();panel.style.setProperty('--list-height',`${Math.max(84,Math.min(window.innerHeight*.65,panel.clientHeight+(e.key==='ArrowUp'?24:-24)))}px`);});
window.addEventListener('message',e=>{const m=e.data as ToView;
    if(m.type==='backState'){$('back').hidden=!m.canBack;return;}
    if(m.type==='stale'){if(m.revision>=revision){revision=m.revision;stale=true;svg.classList.add('stale');hideMenu();updateStatus();}return;}
    if(m.type==='design'){if(m.revision<revision)return;drag=undefined;nudges.length=0;nudgePending=false;const switched=design?.module!==m.design.module;revision=m.revision;if(switched){positions.clear();selected.clear();selectedSignals.clear();focusNode=undefined;closedList.clear();}design=m.design;routeCache.clear();fitAfterRoute=false;largeDiagram=design.nets.reduce((n,net)=>n+net.endpoints.length,0)>=12;defaultMasks=automaticMaskKeys(design);layout=applyMaskDefaults(m.layout,defaultMasks);stale=m.stale;hideMenu();const s=$<HTMLSelectElement>('modules');s.replaceChildren(...m.modules.map(n=>{const o=document.createElement('option');o.textContent=n;o.value=n;return o;}));s.value=design.module;s.hidden=m.modules.length<2;$('module-name').hidden=!s.hidden;$('module-name').textContent=design.module;$('back').hidden=!m.canBack;render();if(m.viewport){view={...m.viewport};setView();}else if(switched)fit(false);}
    else if(m.type==='layout'){if(m.revision!==revision||m.module!==design?.module)return;drag=undefined;layout=applyMaskDefaults(m.layout,defaultMasks);hideMenu();render();if(m.reset){fitNext=false;if(layout.viewport){view={...layout.viewport};setView();}else fit(false);}else if(fitNext){fitNext=false;fit();}nudgePending=false;nextNudge();}
    else if(m.type==='viewport'){if(m.revision===revision&&m.module===design?.module&&drag?.kind!=='pan'){view={...m.viewport};layout.viewport=view;setView();}}else if(m.type==='reveal'){nudges.length=0;focusNode=undefined;selected.clear();selectedSignals.clear();if(m.signal)selectedSignals.add(m.signal);if(m.node)selected.add(m.node);for(const id of m.nodes??[])selected.add(id);applySelection();if([...selected].some(id=>isMasked(layout,maskKey('instance',id)))){$<HTMLSelectElement>('list-kind').value='instances';$<HTMLSelectElement>('mask-filter').value='all';$<HTMLInputElement>('filter').value='';renderList();updateStatus('Selected instance is masked — use Unmask in Instances.');}else if(m.signal&&isMasked(layout,m.signal)){$<HTMLSelectElement>('list-kind').value='signals';$<HTMLSelectElement>('mask-filter').value='masked';$<HTMLInputElement>('filter').value='';const entry=signals.find(i=>i.key===m.signal);if(entry)closedList.delete(entry.group);renderList();updateStatus('Selected signal is masked — use Unmask in Signals.');}}else if(m.type==='fit')fit();else if(m.type==='status')updateStatus(m.message);});
send({type:'ready'});
