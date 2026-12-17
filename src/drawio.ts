import type { Point } from './model.js';
import type { Anchor, Rect } from './geometry.js';
import { simplify } from './geometry.js';
import { GRID } from './layout.js';

// Snapshot of the actual visible diagram, not a second layout or an SVG parser.
export interface DiagramLabel extends Point {
    text:string; align:'start'|'end'|'middle'; kind:'name'|'type'|'section'|'param'|'port';
}
export interface DiagramPin { id:string; name:string; anchor:Anchor; }
export interface DiagramBlock extends Rect {
    id:string; name:string; type:string; dashed:boolean; labels:DiagramLabel[]; pins:DiagramPin[];
}
export interface DiagramBranch { source:string; target:string; points:Point[]; }
export interface DiagramNet { name:string; id:string; range:string; uncertain:boolean; bus:boolean; branches:DiagramBranch[]; }
const escapeXml=(s:string)=>Array.from(s).filter(c=>{const n=c.codePointAt(0)!;return n===9||n===10||n===13||n>=32&&n<=0xd7ff||n>=0xe000&&n<=0xfffd||n>=0x10000&&n<=0x10ffff;}).join('').replace(/[&<>"'\n\r\t]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;','\n':'&#10;','\r':'&#13;','\t':'&#9;'}[c]!));
const key=(p:Point)=>`${p.x},${p.y}`;
const edgeKey=(a:string,b:string)=>a<b?`${a}:${b}`:`${b}:${a}`;
interface Vertex {p:Point; neighbors:Set<string>; terminal?:string;}

/** A separate graph per compatible range bucket. Crossings between nets are never junctions. */
function graph(branches:DiagramBranch[]):Map<string,Vertex>{
    const vertices=new Map<string,Vertex>();
    const get=(p:Point)=>{const k=key(p),v=vertices.get(k)??{p,neighbors:new Set<string>()};vertices.set(k,v);return v;};
    for(const branch of branches){
        if(branch.points.length<2)continue;
        get(branch.points[0]).terminal=branch.source;
        get(branch.points.at(-1)!).terminal=branch.target;
        for(let i=1;i<branch.points.length;i++){
            let a=branch.points[i-1];const b=branch.points[i],dx=Math.sign(b.x-a.x),dy=Math.sign(b.y-a.y);
            if(![a.x,a.y,b.x,b.y].every(Number.isInteger)||dx&&dy)throw Error('Non-orthogonal export route');
            while(key(a)!==key(b)){const p={x:a.x+dx,y:a.y+dy};get(a).neighbors.add(key(p));get(p).neighbors.add(key(a));a=p;}
        }
    }
    return vertices;
}

/** Native, editable mxGraph cells: layers, parented labels/pins and terminal-connected edges. */
export function drawioDocument(module:string,blocks:DiagramBlock[],nets:DiagramNet[],notice=''):string{
    const e=escapeXml, cells=['<mxCell id="0"/>','<mxCell id="1" value="Connections" parent="0"/>','<mxCell id="2" value="Blocks" parent="0"/>'];
    let next=3;const id=()=>String(next++),terminals=new Map<string,{id:string;x:number;y:number}>();
    let minX=0,minY=0;
    for(const b of blocks){minX=Math.min(minX,b.x-1);minY=Math.min(minY,b.y-1);}
    for(const net of nets)for(const branch of net.branches)for(const p of branch.points){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);}
    const x=(v:number)=>(v-minX+2)*GRID,y=(v:number)=>(v-minY+2)*GRID;
    const geometry=(x:number,y:number,w:number,h:number)=>`<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;
    const vertex=(cell:string,parent:string,value:string,style:string,g:string,tip?:string)=>{
        const body=`<mxCell${tip===undefined?` id="${cell}" value="${e(value)}"`:''} style="${style}" vertex="1" parent="${parent}">${g}</mxCell>`;
        cells.push(tip===undefined?body:`<object id="${cell}" label="${e(value)}" tooltip="${e(e(tip))}">${body}</object>`);
    };
    for(const b of blocks){
        const cell=id();
        vertex(cell,'2','',`rounded=1;arcSize=4;html=0;fillColor=#f4f6f9;strokeColor=#78869a;strokeWidth=1.2;container=1;collapsible=0;recursiveResize=0;${b.dashed?'dashed=1;':''}`,geometry(x(b.x),y(b.y),b.w*GRID,b.h*GRID),`${b.name} · ${b.type}`);
        for(const label of b.labels){
            if(!label.text)continue;
            const font=label.kind==='name'?14:label.kind==='type'?11:12;
            const available=label.align==='start'?b.w*GRID-label.x-6:label.align==='end'?label.x-6:b.w*GRID;
            const width=Math.min(available,Math.max(24,label.text.length*8+12));
            const left=label.align==='start'?label.x:label.align==='end'?label.x-width:label.x-width/2;
            vertex(id(),cell,label.text,`text;html=0;strokeColor=none;fillColor=none;spacing=0;align=${label.align==='start'?'left':label.align==='end'?'right':'center'};verticalAlign=middle;fontSize=${font};fontColor=${label.kind==='type'||label.kind==='section'?'#526174':'#263345'};fontStyle=${label.kind==='name'||label.kind==='section'?1:0};whiteSpace=nowrap;connectable=0;movable=0;resizable=0;`,geometry(left,label.y-font,Math.max(1,width),font+4));
        }
        for(const pin of b.pins){
            const a=pin.anchor,cellId=id(),px=a.x*GRID,py=a.y*GRID;
            const horizontal=a.side!==2;
            // A child stub is a genuine edge terminal. Its outer end coincides with the SVG anchor.
            const gx=a.side===1?px-GRID:a.side===-1?px:px-1,gy=horizontal?py-1:py-GRID;
            vertex(cellId,cell,'','shape=rectangle;html=0;strokeColor=none;fillColor=#78869a;movable=0;resizable=0;',geometry(gx,gy,horizontal?GRID:2,horizontal?2:GRID),pin.name);
            terminals.set(pin.id,{id:cellId,x:a.side===-1?0:a.side===1?1:.5,y:a.side===2?1:.5});
        }
    }
    for(const net of nets){
        const vs=graph(net.branches), ends=new Map<string,{id:string;x:number;y:number}>(),used=new Set<string>();
        const color=net.uncertain?'#87909c':'#237a91';
        for(const [k,v] of vs){
            const terminal=v.terminal?terminals.get(v.terminal):undefined;
            if(terminal){ends.set(k,terminal);continue;}
            if(v.neighbors.size===2)continue;
            const cell=id(),size=v.neighbors.size>2?6:1;
            vertex(cell,'1','',`shape=ellipse;html=0;strokeColor=none;fillColor=${size===6?color:'none'};resizable=0;`,geometry(x(v.p.x)-size/2,y(v.p.y)-size/2,size,size),net.name);
            ends.set(k,{id:cell,x:.5,y:.5});
        }
        // Trace maximal chains from ports/junctions, with shared trunks written exactly once.
        for(const [start,source] of ends)for(const neighbor of vs.get(start)!.neighbors){
            if(used.has(edgeKey(start,neighbor)))continue;
            const points=[vs.get(start)!.p];let prev=start,cur=neighbor;
            for(;;){used.add(edgeKey(prev,cur));points.push(vs.get(cur)!.p);if(ends.has(cur))break;const next=[...vs.get(cur)!.neighbors].find(k=>k!==prev);if(next===undefined||used.has(edgeKey(cur,next)))throw Error('Invalid export route graph');prev=cur;cur=next;}
            const target=ends.get(cur)!,waypoints=simplify(points).slice(1,-1).map(p=>`<mxPoint x="${x(p.x)}" y="${y(p.y)}"/>`).join('');
            const style=`noEdgeStyle=1;rounded=0;html=0;startArrow=none;endArrow=none;strokeColor=${color};strokeWidth=${net.bus?2.5:1.5};${net.uncertain?'dashed=1;dashPattern=4 3;':''}exitX=${source.x};exitY=${source.y};exitPerimeter=0;entryX=${target.x};entryY=${target.y};entryPerimeter=0;`;
            const tip=`${net.name}${net.uncertain?' — uncertain connectivity':''}${net.range==='[null,null]'?'':` · ranges ${net.range}`}`;
            cells.push(`<object id="${id()}" label="" tooltip="${e(e(tip))}" net="${e(net.name)}" netId="${e(net.id)}" ranges="${e(net.range)}"><mxCell style="${style}" edge="1" parent="1" source="${source.id}" target="${target.id}"><mxGeometry relative="1" as="geometry">${waypoints?`<Array as="points">${waypoints}</Array>`:''}</mxGeometry></mxCell></object>`);
        }
    }
    const name=module+(notice?` (${notice})`:'');
    return `<mxfile host="app.diagrams.net"><diagram id="yepbd" name="${e(name)}"><mxGraphModel grid="1" gridSize="${GRID}" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" pageWidth="1654" pageHeight="1169" background="#ffffff"><root>${cells.join('')}</root></mxGraphModel></diagram></mxfile>`;
}
