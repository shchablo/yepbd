import type {Node,Port,Layout} from './model.js';
import {GRID,sectionKey,collapseDefault} from './layout.js';
import {portSide} from './display.js';
function label(p:Port){return `${p.direction==='inout'?'↔ ':''}${p.name}${p.width&&p.width>1?` [${p.width}]`:''}${p.constant!==undefined?` = ${p.constant}`:p.status==='open'?' ○':''}`;}
function parameterLabel(p:{name:string;value:string;local?:boolean}){return `${p.name} = ${p.value}`;}
export interface Row{label:string;ports:Port[];side:'left'|'right'|'bottom';key?:string;closed?:boolean;kind:'section'|'port'|'param'|'stub';height:number;tip?:string;}
function rows(n:Node,layout:Layout,hidden:ReadonlySet<string>):Row[]{
    const out:Row[]=[];
    if(n.parameters.length){const key=sectionKey(n.id,'params'),closed=layout.collapsed[key]??collapseDefault(key);out.push({label:`${closed?'▸':'▾'} Parameters`,ports:[],side:'left',key,closed,kind:'section',height:2});if(!closed)for(const param of n.parameters)out.push({label:parameterLabel(param),ports:[],side:'left',kind:'param',height:2,tip:param.local?'localparam':'parameter'});}
    for(const side of ['left','right','bottom'] as const){
        const ports=n.ports.filter(p=>!hidden.has(p.id)&&portSide(p)===side);if(!ports.length)continue;
        const key=sectionKey(n.id,`signals:${side}`),closed=layout.collapsed[key]??collapseDefault(key);
        const heading=side==='bottom'?(ports.every(p=>p.interfaceObject)?'Interfaces':'Signals / Interfaces'):ports.every(p=>p.direction===(side==='left'?'input':'output'))?(side==='left'?'Inputs':'Outputs'):'Signals';
        out.push({label:`${closed?'▸':'▾'} ${heading}`,ports:[],side,key,closed,kind:'section',height:2});
        // Keep separate electrical anchors when collapsed; never merge different nets on one pin.
        for(const p of ports)out.push({label:closed?'':label(p),ports:[p],side,kind:closed?'stub':'port',height:closed?1:2,tip:`${p.name} · ${p.interfaceObject?'Whole interface / object binding':p.direction==='unknown'?`direction unresolved; visual side only (${p.displayReason??'Direction cannot be determined'})`:p.direction}${p.reference?` · ${p.reference}`:''}`});
    }
    return out;
}

/** A bottom bank is a physical terminal footprint. Hiding its labels cannot
 * move a single terminal, change its escape channel or alter the block body. */
export function blockGeometry(n:Node,layout:Layout,hidden:ReadonlySet<string>){
    const rs=rows(n,layout,hidden),left=rs.filter(r=>r.side==='left'),right=rs.filter(r=>r.side==='right'),bottom=rs.filter(r=>r.side==='bottom');
    const bottomPins=bottom.filter(r=>r.ports.length).map(r=>({row:r,span:Math.max(2,Math.ceil((label(r.ports[0]).length*7+16)/GRID))}));
    const bottomWidth=bottomPins.reduce((sum,p)=>sum+p.span,0);
    const w=Math.max(bottomWidth+2,Math.ceil(Math.max(144,Math.max(0,...left.map(r=>r.label.length))*7+Math.max(0,...right.map(r=>r.label.length))*7+32,n.name.length*8+24,n.type.length*7+24)/GRID));
    const mainH=4+Math.max(left.reduce((sum,r)=>sum+r.height,0),right.reduce((sum,r)=>sum+r.height,0),1),h=mainH+(bottom.length?4:0);
    // One reserved horizontal escape track per bottom terminal, plus room for
    // outward stubs and turns. This is a conservative spacing rule, not a proof
    // of routability for arbitrarily dense multi-net graphs.
    const below=4+bottomPins.length;
    return {n,left,right,bottom,bottomPins,bottomWidth,mainH,w,h,below};
}
