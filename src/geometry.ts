import type { Design, Layout, Point, Node } from './model.js';
import { drives, isMasked, maskKey, portSide, visiblePairs } from './display.js';
export interface Rect { x:number; y:number; w:number; h:number; }
export interface Anchor extends Point { side:-1|1|2; }
export interface Segment { a:Point; b:Point; }
const key=(p:Point)=>`${p.x},${p.y}`;
const equal=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y;
const distance=(a:Point,b:Point)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const gridPoint=(p:Point)=>Number.isInteger(p.x)&&Number.isInteger(p.y);
export const overlaps=(a:Rect,b:Rect,gap=0)=>a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;
export const inside=(p:Point,r:Rect)=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h;
export function clearSegment(a:Point,b:Point,rects:Rect[]):boolean{
    if(!gridPoint(a)||!gridPoint(b)||a.x!==b.x&&a.y!==b.y)return false;
    return !rects.some(r=>a.x===b.x?a.x>=r.x&&a.x<=r.x+r.w&&Math.max(a.y,b.y)>=r.y&&Math.min(a.y,b.y)<=r.y+r.h:a.y>=r.y&&a.y<=r.y+r.h&&Math.max(a.x,b.x)>=r.x&&Math.min(a.x,b.x)<=r.x+r.w);
}
export function pathClear(points:Point[],rects:Rect[]):boolean{return points.every((p,i)=>gridPoint(p)&&!rects.some(r=>inside(p,r))&&(!i||clearSegment(points[i-1],p,rects)));}
export function simplify(points:Point[]):Point[]{const out:Point[]=[];for(const p of points){const b=out.at(-1),a=out.at(-2);if(b&&equal(b,p))continue;if(a&&b&&distance(a,p)===distance(a,b)+distance(b,p)&&(a.x===b.x&&b.x===p.x||a.y===b.y&&b.y===p.y))out.pop();out.push({x:p.x,y:p.y});}return out;}
export function place(requested:Point,size:{w:number;h:number},occupied:Rect[],gap=4):Point|undefined{return gridPoint(requested)&&!occupied.some(o=>overlaps({...requested,...size},o,gap))?requested:undefined;}
export function freePosition(requested:Point,size:{w:number;h:number},occupied:Rect[]):Point{
    if(place(requested,size,occupied))return requested;
    // Try nearby edges before placing below the existing drawing. No unbounded search.
    const candidates=occupied.flatMap(r=>[{x:r.x+r.w+4,y:requested.y},{x:r.x-size.w-4,y:requested.y},{x:requested.x,y:r.y+r.h+4},{x:requested.x,y:r.y-size.h-4}]).sort((a,b)=>distance(a,requested)-distance(b,requested)||a.y-b.y||a.x-b.x);
    return candidates.find(p=>place(p,size,occupied))??{x:requested.x,y:occupied.reduce((y,r)=>Math.max(y,r.y+r.h+4),requested.y)};
}
/** Deterministic flow layers; feedback edges are ignored only for placement. */
export function automaticPositions(design:Design,nodes:Node[],layout:Layout,sizes:Map<string,{w:number;h:number}>):Map<string,Point>{
    const ids=new Set(nodes.map(n=>n.id)),byId=new Map(nodes.map(n=>[n.id,n])),ports=new Map(nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const))),next=new Map<string,Set<string>>(),incoming=new Map(nodes.map(n=>[n.id,0])),rank=new Map(nodes.map(n=>[n.id,0]));
    for(const net of design.nets){if(isMasked(layout,maskKey('net',net.id)))continue;for(const pair of visiblePairs(net,ids)){
        let [a,b]=pair;
        // Source-reference ordering is not semantic direction. Follow visual sides for placement only.
        const ap=ports.get(a.port),bp=ports.get(b.port),visual=net.kind==='reference'||!drives(a)&&!drives(b);
        if(visual&&ap&&bp&&portSide(ap)==='left'&&portSide(bp)==='right')[a,b]=[b,a];
        const visualFlow=visual&&ap&&bp&&portSide(ap)!=='bottom'&&portSide(bp)!=='bottom'&&portSide(ap)!==portSide(bp);
        if(a.node===b.node||byId.get(b.node)?.kind==='top'||!drives(a)&&!visualFlow)continue;
        const targets=next.get(a.node)??new Set<string>();if(!targets.has(b.node)){targets.add(b.node);incoming.set(b.node,(incoming.get(b.node)??0)+1);}next.set(a.node,targets);
    }}
    const remaining=new Set(ids),queue=nodes.filter(n=>!incoming.get(n.id)).map(n=>n.id);let cursor=0;
    while(remaining.size){
        // If a cycle has no ready node, break at the earliest remaining declaration.
        const id=cursor<queue.length?queue[cursor++]:remaining.values().next().value!;if(!remaining.delete(id))continue;
        for(const target of next.get(id)??[]){if(!remaining.has(target))continue;rank.set(target,Math.min(30,Math.max(rank.get(target)??0,(rank.get(id)??0)+1)));incoming.set(target,incoming.get(target)!-1);if(!incoming.get(target))queue.push(target);}
    }
    const columns=new Map<number,Node[]>();for(const n of nodes){const r=rank.get(n.id)??0,col=columns.get(r)??[];col.push(n);columns.set(r,col);}
    const predecessors=new Map<string,string[]>(), successors=new Map<string,string[]>();
    for(const [a,targets] of next)for(const b of targets){(predecessors.get(b)??predecessors.set(b,[]).get(b)!).push(a);(successors.get(a)??successors.set(a,[]).get(a)!).push(b);}
    const ordered=[...columns].sort(([a],[b])=>a-b);
    const bary=(ids:string[]|undefined,index:Map<string,number>,fallback:number)=>{const values=(ids??[]).flatMap(id=>index.has(id)?[index.get(id)!]:[]);return values.length?values.reduce((a,b)=>a+b,0)/values.length:fallback;};
    for(let i=0;i<ordered.length;i++){
        const col=ordered[i][1];
        const base=new Map(col.map((n,j)=>[n.id,j] as const));
        if(i>0){
            const prevIndex=new Map(ordered[i-1][1].map((n,j)=>[n.id,j] as const));
            col.sort((a,b)=>{const da=bary(predecessors.get(a.id),prevIndex,base.get(a.id)??0), db=bary(predecessors.get(b.id),prevIndex,base.get(b.id)??0);return da-db || (base.get(a.id)??0)-(base.get(b.id)??0) || a.name.localeCompare(b.name);});
        }
        const stable=new Map(col.map((n,j)=>[n.id,j] as const));
        if(i+1<ordered.length){
            const nextIndex=new Map(ordered[i+1][1].map((n,j)=>[n.id,j] as const));
            col.sort((a,b)=>{const da=bary(successors.get(a.id),nextIndex,stable.get(a.id)??0), db=bary(successors.get(b.id),nextIndex,stable.get(b.id)??0);return da-db || (stable.get(a.id)??0)-(stable.get(b.id)??0) || a.name.localeCompare(b.name);});
        }
    }
    const out=new Map<string,Point>();let x=0;for(const [,col] of ordered){let y=0,maxW=0;for(const n of col){const size=sizes.get(n.id)!;out.set(n.id,{x,y});y+=size.h+4;maxW=Math.max(maxW,size.w);}x+=maxW+8;}return out;
}
const directions=[{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}];
const outward=(a:Anchor)=>a.side===2?1:a.side===1?0:2;
const lead=(a:Anchor):Point=>{const d=directions[outward(a)];return{x:a.x+d.x,y:a.y+d.y};};
const axis=(d:number)=>d%2;
const edgeKey=(a:Point,b:Point)=>a.x<b.x||a.x===b.x&&a.y<b.y?`${key(a)}:${key(b)}`:`${key(b)}:${key(a)}`;
interface Occupant { group:string; edges:number; }
interface Item {p:Point; dir:number; cost:number; score:number; id:string; previous?:Item;}
class Heap {private items:Item[]=[];get length(){return this.items.length;}push(v:Item){let i=this.items.length;this.items.push(v);while(i){const p=(i-1)>>1;if(this.items[p].score<=v.score)break;this.items[i]=this.items[p];i=p;}this.items[i]=v;}pop(){const v=this.items[0],last=this.items.pop()!;if(this.items.length){let i=0;while(i*2+1<this.items.length){let c=i*2+1;if(c+1<this.items.length&&this.items[c+1].score<this.items[c].score)c++;if(this.items[c].score>=last.score)break;this.items[i]=this.items[c];i=c;}this.items[i]=last;}return v;}}
/** Sparse, bounded unit-grid search. Occupancy is derived, never persisted. */
export class GridRouter {
    private blockedCache=new Map<string,boolean>();
    private edges=new Map<string,string>();
    private vertices=new Map<string,Occupant[]>();
    private anchorCells:Set<string>;
    private leadCells:Set<string>;
    private trees=new Map<string,Map<string,Map<string,Point>>>();
    private leads=new Map<string,string>();
    private budget:number;
    constructor(private readonly bodies:Rect[],anchors:Anchor[]=[],budget=400000){this.anchorCells=new Set(anchors.map(key));this.leadCells=new Set(anchors.map(a=>key(lead(a))));this.budget=budget;}
    private blocked(p:Point){const k=key(p),cached=this.blockedCache.get(k);if(cached!==undefined)return cached;const value=this.bodies.some(r=>inside(p,r));this.blockedCache.set(k,value);return value;}
    private occupants(p:Point,group:string){return (this.vertices.get(key(p))??[]).filter(o=>o.group!==group);}
    private canCross(p:Point,dir:number,group:string){const opposite=axis(dir)===0?10:5;return this.occupants(p,group).every(o=>o.edges===opposite);}
    private search(a:Point,b:Point,group:string,limit:number,startDir=4,endDir=4,shared=new Set<string>(),join?:Set<string>):Point[]|undefined{
        if(this.blocked(a)||this.blocked(b)||!gridPoint(a)||!gridPoint(b))return;
        const margin=limit, bounds={left:Math.min(a.x,b.x)-margin,right:Math.max(a.x,b.x)+margin,top:Math.min(a.y,b.y)-margin,bottom:Math.max(a.y,b.y)+margin};
        const id=(p:Point,dir:number)=>`${key(p)},${dir}`;
        const step=!join&&this.trees.has(group)?1:4;const first:Item={p:a,dir:startDir,cost:0,score:distance(a,b)*step,id:id(a,startDir)};
        const heap=new Heap(),costs=new Map([[first.id,0]]);heap.push(first);let iterations=0;
        while(heap.length&&iterations++<20000&&this.budget-->0){const item=heap.pop();if(costs.get(item.id)!==item.cost)continue;
            if(join?.has(key(item.p))&&!this.occupants(item.p,group).length||equal(item.p,b)&&(shared.has(key(b))||!this.occupants(b,group).length||endDir<4&&axis(item.dir)===axis(endDir)&&this.canCross(b,endDir,group))){const out:Point[]=[];let cursor:Item|undefined=item;while(cursor){out.push(cursor.p);cursor=cursor.previous;}return out.reverse();}
            for(const [dir,delta] of directions.entries()){
                if(item.dir<4&&(item.dir+2)%4===dir)continue;
                const p={x:item.p.x+delta.x,y:item.p.y+delta.y};if(p.x<bounds.left||p.x>bounds.right||p.y<bounds.top||p.y>bounds.bottom||this.blocked(p)||(this.anchorCells.has(key(p))||this.leadCells.has(key(p)))&&!equal(p,b))continue;
                const occupant=this.edges.get(edgeKey(item.p,p));if(occupant!==undefined&&occupant!==group)continue;
                // Other nets may only cross at perpendicular straight-through vertices, never touch a bend or junction.
                if(!shared.has(key(item.p))&&this.occupants(item.p,group).length&&(item.dir!==dir||!this.canCross(item.p,dir,group)))continue;
                if(!shared.has(key(p))&&!this.canCross(p,dir,group))continue;
                const crossing=this.occupants(p,group).length>0;
                const cost=item.cost+(occupant===group?1:4)+(item.dir<4&&axis(item.dir)!==axis(dir)?8:0)+(crossing?20:0),k=id(p,dir);
                if(cost>=(costs.get(k)??Infinity))continue;costs.set(k,cost);heap.push({p,dir,cost,score:cost+distance(p,b)*step,id:k,previous:item});
            }
        }return;
    }
    private reserve(points:Point[],group:string){const tree=this.trees.get(group)??new Map<string,Map<string,Point>>();this.trees.set(group,tree);for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(equal(a,b))continue;const dir=directions.findIndex(d=>d.x===b.x-a.x&&d.y===b.y-a.y);if(dir<0)throw Error('Non-unit route');this.edges.set(edgeKey(a,b),group);for(const [p,q]of [[a,b],[b,a]]){const neighbors=tree.get(key(p))??new Map<string,Point>();neighbors.set(key(q),q);tree.set(key(p),neighbors);}for(const [p,d] of [[a,dir],[b,(dir+2)%4]] as const){const k=key(p),v=this.vertices.get(k)??[];const o=v.find(o=>o.group===group);if(o)o.edges|=1<<d;else v.push({group,edges:1<<d});this.vertices.set(k,v);}}}
    private branch(a:Anchor,b:Anchor,group:string,shared:Set<string>):Point[]|undefined{
        const tree=this.trees.get(group);if(!tree?.has(key(a)))return;
        // Reuse the connected component of the requested source, not a disjoint bus slice.
        const queue:Point[]=[a],parents=new Map<string,Point|undefined>([[key(a),undefined]]);
        for(let i=0;i<queue.length;i++)for(const p of tree.get(key(queue[i]))?.values()??[]){if(!parents.has(key(p))){parents.set(key(p),queue[i]);queue.push(p);}}
        const fromRoot=(p:Point)=>{const path:Point[]=[];let cursor:Point|undefined=p;while(cursor){path.push(cursor);cursor=parents.get(key(cursor));}return path.reverse();};
        if(parents.has(key(b)))return fromRoot(b);
        const entry=lead(b),dir=outward(b);
        const candidates=queue.filter(p=>!this.anchorCells.has(key(p))&&!this.leadCells.has(key(p))&&!this.occupants(p,group).length).sort((x,y)=>distance(x,entry)-distance(y,entry)||x.y-y.y||x.x-y.x);
        const join=new Set(candidates.map(key));
        // A* can terminate at the first compatible tree vertex it reaches. This avoids
        // routing every fan-out branch all the way from the original driver.
        for(const target of candidates.slice(0,4)){
            const branch=this.search(entry,target,group,12,dir,4,shared,join)??this.search(entry,target,group,40,dir,4,shared,join);
            if(branch)return [...fromRoot(branch.at(-1)!),...branch.reverse().slice(1),{x:b.x,y:b.y}];
        }return;
    }
    route(a:Anchor,b:Anchor,group:string,net=group):Point[]|undefined{
        if(equal(a,b)||this.blocked(a)||this.blocked(b))return;
        const first=lead(a),last=lead(b);
        if(this.blocked(first)||this.blocked(last)||this.anchorCells.has(key(first))||this.anchorCells.has(key(last)))return;
        const startDir=outward(a),endDir=(outward(b)+2)%4;
        // A shared physical bus port may carry different slices. Only its own lead
        // is reusable across slice groups; the remaining paths stay independent.
        const shared=new Set<string>();
        for(const [p,q] of [[a,first],[b,last]]){
            const lead=this.leads.get(key(p)),used=this.edges.get(edgeKey(p,q));
            if(lead===net){shared.add(key(q));continue;}
            if(used!==undefined&&used!==group||this.occupants(p,group).length)return;
        }
        if(!shared.has(key(first))&&!this.canCross(first,startDir,group)||!shared.has(key(last))&&!this.canCross(last,endDir,group))return;
        let points=this.branch(a,b,group,shared);
        if(!points){const reverse=this.branch(b,a,group,shared);if(reverse)points=reverse.reverse();}
        if(!points){const middle=this.search(first,last,group,12,startDir,endDir,shared)??this.search(first,last,group,40,startDir,endDir,shared);if(!middle)return;points=[{x:a.x,y:a.y},...middle,{x:b.x,y:b.y}];}
        // A terminal approach cannot double back along the final stub.
        if(points.length>=3&&equal(points.at(-3)!,b))return;
        if(!pathClear(points,this.bodies))return;this.reserve(points,group);for(const p of [a,b])this.leads.set(key(p),net);return simplify(points);
    }
    between(a:Point,b:Point,group='test'):Point[]|undefined{const p=this.search(a,b,group,12)??this.search(a,b,group,40);if(!p)return;this.reserve(p,group);return simplify(p);}
}
export function route(a:Anchor,b:Anchor,bodies:Rect[]):Point[]|undefined{return new GridRouter(bodies,[a,b]).route(a,b,'net');}
export function routeBetween(a:Point,b:Point,bodies:Rect[]):Point[]|undefined{return new GridRouter(bodies).between(a,b);}
// Unit edges are unioned only within a compatible net bucket. Crossings of different buckets never form a junction.
export function mergeSegments(paths:Point[][]):{segments:Segment[];junctions:Point[]}{
    const edges=new Map<string,Segment>(),neighbors=new Map<string,{p:Point;links:Set<string>}>();
    for(const path of paths)for(let i=1;i<path.length;i++){let a=path[i-1];const b=path[i];if(!gridPoint(a)||!gridPoint(b)||a.x!==b.x&&a.y!==b.y)continue;const dx=Math.sign(b.x-a.x),dy=Math.sign(b.y-a.y);while(!equal(a,b)){const q={x:a.x+dx,y:a.y+dy};edges.set(edgeKey(a,q),{a,b:q});for(const [p,o] of [[a,q],[q,a]]){const k=key(p),entry=neighbors.get(k)??{p,links:new Set<string>()};entry.links.add(key(o));neighbors.set(k,entry);}a=q;}}
    // Merge collinear unit edges for compact SVG path data, preserving explicit junction points.
    const lines=new Map<string,{horizontal:boolean;constant:number;starts:number[]}>();for(const {a,b} of edges.values()){const horizontal=a.y===b.y,constant=horizontal?a.y:a.x,k=`${horizontal},${constant}`,line=lines.get(k)??{horizontal,constant,starts:[]};line.starts.push(horizontal?Math.min(a.x,b.x):Math.min(a.y,b.y));lines.set(k,line);}
    const segments:Segment[]=[];for(const {horizontal,constant,starts} of lines.values()){starts.sort((a,b)=>a-b);let start=starts[0],end=start+1;const add=()=>segments.push({a:horizontal?{x:start,y:constant}:{x:constant,y:start},b:horizontal?{x:end,y:constant}:{x:constant,y:end}});for(const n of starts.slice(1)){if(n===end)end++;else{add();start=n;end=n+1;}}add();}
    return {segments,junctions:[...neighbors.values()].filter(o=>o.links.size>2).map(o=>o.p)};
}
