import type { Design, Layout, Point, Node } from './model.js';
import { drives, isMasked, maskKey, portSide, visiblePairs } from './display.js';
export interface BlockSize { w:number; h:number; below?:number; }
export interface Rect extends Point, BlockSize {}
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
const belowGap=(r:BlockSize,gap=4)=>Math.max(gap,r.below??gap);
/** Directional clearance: a lower block must leave the upper bank room to escape.
 * Horizontal neighbors need only the ordinary side clearance. */
export function placementConflict(a:Rect,b:Rect,gap=4):boolean{
    return a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+belowGap(b,gap)&&a.y+a.h+belowGap(a,gap)>b.y;
}
export function place(requested:Point,size:BlockSize,occupied:Rect[],gap=4):Point|undefined{return gridPoint(requested)&&!occupied.some(o=>placementConflict({...requested,...size},o,gap))?requested:undefined;}
export function freePosition(requested:Point,size:BlockSize,occupied:Rect[]):Point{
    if(place(requested,size,occupied))return requested;
    const candidates=occupied.flatMap(r=>[{x:r.x+r.w+4,y:requested.y},{x:r.x-size.w-4,y:requested.y},{x:requested.x,y:r.y+r.h+belowGap(r)},{x:requested.x,y:r.y-size.h-belowGap(size)}]).sort((a,b)=>distance(a,requested)-distance(b,requested)||a.y-b.y||a.x-b.x);
    return candidates.find(p=>place(p,size,occupied))??{x:requested.x,y:occupied.reduce((y,r)=>Math.max(y,r.y+r.h+belowGap(r)),requested.y)};
}
/** Exact inversion count for straight edges between two ordered layers.
 * Equal source or target positions do not count as crossings. O(E log E).
 */
export function layerCrossings(edges:ReadonlyArray<readonly [number,number]>):number{
    const ordered=[...edges].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    const targets=[...new Set(ordered.map(e=>e[1]))].sort((a,b)=>a-b),index=new Map(targets.map((v,i)=>[v,i+1]));
    const tree=new Float64Array(targets.length+1);let seen=0,total=0;
    for(const [,target] of ordered){const k=index.get(target)!;let prefix=0;
        for(let i=k;i>0;i-=i&-i)prefix+=tree[i];total+=seen-prefix;
        for(let i=k;i<tree.length;i+=i&-i)tree[i]++;seen++;}
    return total;
}
/** Kosaraju SCCs, then longest paths in the condensation DAG (O(V+E)).
 * Cyclic RTL is not arbitrarily broken into fake stages. The cap is visual only.
 */
export function flowRanks(ids:readonly string[],next:ReadonlyMap<string,ReadonlySet<string>>,cap=30):Map<string,number>{
    const valid=new Set(ids),reverse=new Map(ids.map(id=>[id,[] as string[]]));
    for(const id of ids)for(const v of next.get(id)??[])if(valid.has(v))reverse.get(v)!.push(id);
    const seen=new Set<string>(),finished:string[]=[];
    for(const root of ids){if(seen.has(root))continue;seen.add(root);
        const stack:{id:string;edges:Iterator<string>}[]=[{id:root,edges:(next.get(root)??[])[Symbol.iterator]()}];
        while(stack.length){const top=stack.at(-1)!,edge=top.edges.next();if(edge.done){finished.push(top.id);stack.pop();continue;}
            if(valid.has(edge.value)&&!seen.has(edge.value)){seen.add(edge.value);stack.push({id:edge.value,edges:(next.get(edge.value)??[])[Symbol.iterator]()});}}
    }
    const component=new Map<string,number>(),groups:string[][]=[];
    for(const root of finished.reverse()){if(component.has(root))continue;const c=groups.length,group=[root];component.set(root,c);
        for(let i=0;i<group.length;i++)for(const p of reverse.get(group[i])!)if(!component.has(p)){component.set(p,c);group.push(p);}groups.push(group);}
    // Kosaraju's second traversal yields components in topological order.
    const ranks=new Array<number>(groups.length).fill(0);
    for(let i=0;i<groups.length;i++)for(const u of groups[i])for(const v of next.get(u)??[]){const j=component.get(v);if(j!==undefined&&j!==i)ranks[j]=Math.min(cap,Math.max(ranks[j],ranks[i]+1));}
    return new Map(ids.map(id=>[id,ranks[component.get(id)!]]));
}
/** Exact linear ordering for a bounded layer. C[u][v] is the number of
 * crossings caused by putting u before v while all other layers stay fixed.
 * Optimal substructure: append v to S\{v}, charging every preceding u once.
 */
export function minimumLayerOrder(cost:readonly (readonly number[])[],weights?:readonly (readonly number[])[]):number[]{
    const n=cost.length;if(n>10)throw Error('Exact layer optimization is bounded to 10 nodes');
    const size=1<<n,dp=new Float64Array(size).fill(Infinity),span=new Float64Array(size).fill(Infinity),cut=new Float64Array(size),last=new Int8Array(size);dp[0]=span[0]=0;
    // Sum of cut weights over prefixes equals the sum of same-layer edge spans.
    if(weights){const degree=weights.map(row=>row.reduce((a,b)=>a+b,0));for(let s=1;s<size;s++){const v=31-Math.clz32(s&-s),rest=s^(1<<v);let value=cut[rest]+degree[v];for(let u=0;u<n;u++)if(rest&(1<<u))value-=2*weights[u][v];cut[s]=value;}}
    for(let s=1;s<size;s++)for(let v=0;v<n;v++){if(!(s&(1<<v)))continue;const rest=s^(1<<v);let value=dp[rest];
        for(let u=0;u<n;u++)if(rest&(1<<u))value+=cost[u][v];
        const length=span[rest]+cut[s];
        if(value<dp[s]||value===dp[s]&&length<span[s]){dp[s]=value;span[s]=length;last[s]=v;}}
    const result:number[]=[];for(let s=size-1;s;){const v=last[s];result.push(v);s^=1<<v;}return result.reverse();
}
/** An integer median shift minimizes sum |2*shift - offset|. Offsets are
 * doubled center distances, so half-cell centers remain exact integers. */
export function medianShift(offsets:readonly number[]):number{
    if(!offsets.length)return 0;const sorted=[...offsets].sort((a,b)=>a-b),lo=sorted[(sorted.length-1)>>1],hi=sorted[sorted.length>>1];
    const score=(d:number)=>offsets.reduce((sum,o)=>sum+Math.abs(2*d-o),0);let best=0,value=score(0);
    for(const d of [Math.floor(lo/2),Math.ceil(lo/2),Math.floor(hi/2),Math.ceil(hi/2)]){const v=score(d);if(v<value||v===value&&Math.abs(d)<Math.abs(best)){best=d;value=v;}}
    return best;
}
/** Deterministic flow layers. Neutral edges contribute to ordering, not direction. */
export function automaticPositions(design:Design,nodes:Node[],layout:Layout,sizes:Map<string,BlockSize>):Map<string,Point>{
    const ids=new Set(nodes.map(n=>n.id)),byId=new Map(nodes.map(n=>[n.id,n])),ports=new Map(nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const))),next=new Map<string,Set<string>>(),edges:[string,string][]=[];
    for(const net of design.nets){if(isMasked(layout,maskKey('net',net.id)))continue;for(const pair of visiblePairs(net,ids)){
        let [a,b]=pair;
        if(a.node!==b.node)edges.push([a.node,b.node]);
        // Source-reference ordering is not semantic direction. Follow visual sides for placement only.
        const ap=ports.get(a.port),bp=ports.get(b.port),visual=net.kind==='reference'||!drives(a)&&!drives(b);
        if(visual&&ap&&bp&&portSide(ap)==='left'&&portSide(bp)==='right')[a,b]=[b,a];
        const visualFlow=visual&&ap&&bp&&portSide(ap)!=='bottom'&&portSide(bp)!=='bottom'&&portSide(ap)!==portSide(bp);
        if(a.node===b.node||byId.get(b.node)?.kind==='top'||!drives(a)&&!visualFlow)continue;
        const targets=next.get(a.node)??new Set<string>();targets.add(b.node);next.set(a.node,targets);
    }}
    const rank=flowRanks(nodes.map(n=>n.id),next);
    const columns=new Map<number,Node[]>();for(const n of nodes){const r=rank.get(n.id)??0,col=columns.get(r)??[];col.push(n);columns.set(r,col);}
    const predecessors=new Map<string,string[]>(),successors=new Map<string,string[]>(),adjacent=new Map<string,string[]>();
    const add=(m:Map<string,string[]>,a:string,b:string)=>{const list=m.get(a)??[];list.push(b);m.set(a,list);};
    for(let [a,b] of edges){add(adjacent,a,b);add(adjacent,b,a);if(rank.get(a)!>rank.get(b)!)[a,b]=[b,a];if(rank.get(a)===rank.get(b))continue;add(predecessors,b,a);add(successors,a,b);}
    const ordered=[...columns].sort(([a],[b])=>a-b);
    const score=()=>{const order=new Map(ordered.flatMap(([r,col])=>col.map((n,i)=>[n.id,{r,i}] as const))),groups=new Map<string,[number,number][]>();
        for(const [a,b] of edges){let u=order.get(a)!,v=order.get(b)!;if(u.r===v.r)continue;if(u.r>v.r)[u,v]=[v,u];const k=`${u.r},${v.r}`,list=groups.get(k)??[];list.push([u.i,v.i]);groups.set(k,list);}
        let crossings=0;for(const list of groups.values())crossings+=layerCrossings(list);return crossings;};
    const reorder=(i:number,forward:boolean)=>{
        const col=ordered[i][1],neighbors=new Map(ordered[i+(forward?-1:1)][1].map((n,j)=>[n.id,j] as const));
        const scores=new Map(col.map((n,j)=>{let sum=0,count=0;for(const id of (forward?predecessors:successors).get(n.id)??[]){const v=neighbors.get(id);if(v!==undefined){sum+=v;count++;}}return [n.id,count?sum/count:j] as const;}));
        col.sort((a,b)=>scores.get(a.id)!-scores.get(b.id)!);
    };
    const initial=ordered.map(([,col])=>[...col]),initialScore=score();
    // Retain the previous two-sided ordering as a candidate, including ties.
    for(let i=0;i<ordered.length;i++){if(i>0)reorder(i,true);if(i+1<ordered.length)reorder(i,false);}
    let best=ordered.map(([,col])=>[...col]),bestScore=score();
    if(initialScore<bestScore){best=initial;bestScore=initialScore;}
    // Alternating barycentric sweeps (Sugiyama family). Keep only a layout
    // that improves the exact layer-pair crossing count; no global-optimality claim.
    for(let pass=0;pass<6&&bestScore>0;pass++){
        const forward=pass%2===0;
        for(let i=forward?1:ordered.length-2;forward?i<ordered.length:i>=0;i+=forward?1:-1)reorder(i,forward);
        const value=score();if(value<bestScore){bestScore=value;best=ordered.map(([,col])=>[...col]);}
    }
    for(let i=0;i<ordered.length;i++)ordered[i][1]=best[i];
    // Exact conditional optimum of the same crossing objective for small
    // layers; each accepted change is non-increasing. Large layers keep sweeps.
    // Edges sharing a remote endpoint do not cross (strict inversion).
    if(edges.length<=10000&&nodes.length<=500)for(let pass=0;pass<2;pass++){
        const indices=pass===0?ordered.map((_,i)=>i):ordered.map((_,i)=>i).reverse();
        for(const i of indices){const [r,col]=ordered[i];if(col.length<2||col.length>10)continue;
            const order=new Map(ordered.flatMap(([level,ns])=>ns.map((n,j)=>[n.id,{level,j}] as const)));
            const groups=col.map(n=>{const m=new Map<number,number[]>();for(const peer of adjacent.get(n.id)??[]){const q=order.get(peer)!;if(q.level===r)continue;const list=m.get(q.level)??[];list.push(q.j);m.set(q.level,list);}for(const list of m.values())list.sort((a,b)=>a-b);return m;});
            const cost=groups.map((u,a)=>groups.map((v,b)=>{if(a===b)return 0;let count=0;for(const [level,left] of u){const right=v.get(level);if(!right)continue;let j=0;for(const p of left){while(j<right.length&&right[j]<p)j++;count+=j;}}return count;}));
            const local=new Map(col.map((n,j)=>[n.id,j] as const)),weights=col.map(n=>{const row=new Array<number>(col.length).fill(0);for(const peer of adjacent.get(n.id)??[]){const j=local.get(peer);if(j!==undefined)row[j]++;}return row;});
            const value=(sequence:number[])=>{let crossings=0,length=0;for(let i=0;i<sequence.length;i++)for(let j=0;j<i;j++){crossings+=cost[sequence[j]][sequence[i]];length+=weights[sequence[j]][sequence[i]]*(i-j);}return [crossings,length];};
            const original=col.map((_,j)=>j),candidate=minimumLayerOrder(cost,weights),a=value(original),b=value(candidate);
            if(b[0]<a[0]||b[0]===a[0]&&b[1]<a[1])ordered[i][1]=candidate.map(j=>col[j]);
        }
    }
    const out=new Map<string,Point>();let x=0;for(const [,col] of ordered){let y=0,maxW=0;for(const n of col){const size=sizes.get(n.id)!;out.set(n.id,{x,y});y+=size.h+belowGap(size);maxW=Math.max(maxW,size.w);}x+=maxW+8;}
    // Coordinate descent on the vertical L1 distance between block centers:
    // shift a whole column by an integer median, without changing its order
    // or clearance. The first column is fixed to prevent arbitrary drift.
    for(let pass=0;pass<2;pass++)for(let i=pass?ordered.length-1:1;pass?i>=1:i<ordered.length;i+=pass?-1:1){const [level,col]=ordered[i],offsets:number[]=[];
        for(const n of col)for(const peer of adjacent.get(n.id)??[]){if(rank.get(peer)===level)continue;offsets.push(2*(out.get(peer)!.y-out.get(n.id)!.y)+sizes.get(peer)!.h-sizes.get(n.id)!.h);}
        const shift=medianShift(offsets);if(shift)for(const n of col)out.get(n.id)!.y+=shift;
    }
    return out;
}
const directions=[{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}];
const outward=(a:Anchor)=>a.side===2?1:a.side===1?0:2;
const lead=(a:Anchor):Point=>{const d=directions[outward(a)];return{x:a.x+d.x,y:a.y+d.y};};
const axis=(d:number)=>d%2;
const edgeKey=(a:Point,b:Point)=>a.x<b.x||a.x===b.x&&a.y<b.y?`${key(a)}:${key(b)}`:`${key(b)}:${key(a)}`;
interface Occupant { group:string; edges:number; }
interface Item {p:Point; dir:number; cost:number; score:number; id:string; previous?:Item;}
const less=(a:Item,b:Item)=>a.score<b.score||a.score===b.score&&a.cost>b.cost;
class Heap {private items:Item[]=[];get length(){return this.items.length;}push(v:Item){let i=this.items.length;this.items.push(v);while(i){const p=(i-1)>>1;if(!less(v,this.items[p]))break;this.items[i]=this.items[p];i=p;}this.items[i]=v;}pop(){const v=this.items[0],last=this.items.pop()!;if(this.items.length){let i=0;while(i*2+1<this.items.length){let c=i*2+1;if(c+1<this.items.length&&less(this.items[c+1],this.items[c]))c++;if(!less(this.items[c],last))break;this.items[i]=this.items[c];i=c;}this.items[i]=last;}return v;}}
/** Sparse, bounded unit-grid search. Occupancy is derived, never persisted. */
export class GridRouter {
    private blockedCache=new Map<string,boolean>();
    // Bounded uniform spatial index: exact rectangle membership, with a fallback
    // for very large rectangles to avoid allocating a dense workspace grid.
    private tiles=new Map<string,Rect[]>();
    private large:Rect[]=[];
    private components=new Map<string,{root:string;points:Point[];parents:Map<string,Point|undefined>}>();
    private edges=new Map<string,string>();
    private vertices=new Map<string,Occupant[]>();
    private anchorCells:Set<string>;
    private leadCells:Set<string>;
    private trees=new Map<string,Map<string,Map<string,Point>>>();
    private leads=new Map<string,string>();
    private budget:number;
    constructor(private readonly bodies:Rect[],anchors:Anchor[]=[],budget=400000,private readonly wide=false){this.anchorCells=new Set(anchors.map(key));this.leadCells=new Set(anchors.map(a=>key(lead(a))));this.budget=budget;
        for(const r of bodies){const x0=Math.floor(r.x/16),x1=Math.floor((r.x+r.w)/16),y0=Math.floor(r.y/16),y1=Math.floor((r.y+r.h)/16);
            if((x1-x0+1)*(y1-y0+1)>256){this.large.push(r);continue;}
            for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const k=`${x},${y}`,bucket=this.tiles.get(k)??[];bucket.push(r);this.tiles.set(k,bucket);}}
    }
    private blocked(p:Point){const k=key(p),cached=this.blockedCache.get(k);if(cached!==undefined)return cached;const value=(this.tiles.get(`${Math.floor(p.x/16)},${Math.floor(p.y/16)}`)??[]).some(r=>inside(p,r))||this.large.some(r=>inside(p,r));this.blockedCache.set(k,value);return value;}
    private occupied(p:Point,group:string){return this.vertices.get(key(p))?.some(o=>o.group!==group)??false;}
    private canCross(p:Point,dir:number,group:string){const opposite=axis(dir)===0?10:5;return this.vertices.get(key(p))?.every(o=>o.group===group||o.edges===opposite)??true;}
    private search(a:Point,b:Point,group:string,limit:number,startDir=4,endDir=4,shared=new Set<string>(),branchOnly=false):Point[]|undefined{
        if(this.blocked(a)||this.blocked(b)||!gridPoint(a)||!gridPoint(b))return;
        const margin=limit, bounds={left:Math.min(a.x,b.x)-margin,right:Math.max(a.x,b.x)+margin,top:Math.min(a.y,b.y)-margin,bottom:Math.max(a.y,b.y)+margin};
        const id=(p:Point,dir:number)=>`${key(p)},${dir}`;
        const tree=this.trees.get(group),step=tree&&!branchOnly?1:4;const first:Item={p:a,dir:startDir,cost:0,score:distance(a,b)*step,id:id(a,startDir)};
        const heap=new Heap(),costs=new Map([[first.id,0]]);heap.push(first);let iterations=0;
        while(heap.length&&iterations++<(this.wide?50000:20000)&&this.budget-->0){const item=heap.pop();if(costs.get(item.id)!==item.cost)continue;
            if(equal(item.p,b)&&(shared.has(key(b))||!this.occupied(b,group)||endDir<4&&axis(item.dir)===axis(endDir)&&this.canCross(b,endDir,group))){const out:Point[]=[];let cursor:Item|undefined=item;while(cursor){out.push(cursor.p);cursor=cursor.previous;}return out.reverse();}
            for(const [dir,delta] of directions.entries()){
                if(item.dir<4&&(item.dir+2)%4===dir)continue;
                const p={x:item.p.x+delta.x,y:item.p.y+delta.y};if(p.x<bounds.left||p.x>bounds.right||p.y<bounds.top||p.y>bounds.bottom||this.blocked(p)||(this.anchorCells.has(key(p))||this.leadCells.has(key(p)))&&!equal(p,b))continue;
                const occupant=this.edges.get(edgeKey(item.p,p));if(occupant!==undefined&&(occupant!==group||branchOnly)||branchOnly&&tree?.has(key(p))&&!equal(p,b))continue;
                // Other nets may only cross at perpendicular straight-through vertices, never touch a bend or junction.
                if(!shared.has(key(item.p))&&this.occupied(item.p,group)&&(item.dir!==dir||!this.canCross(item.p,dir,group)))continue;
                if(!shared.has(key(p))&&!this.canCross(p,dir,group))continue;
                if(equal(p,b)&&endDir<4&&(dir+2)%4===endDir)continue;
                const crossing=this.occupied(p,group);
                const cost=item.cost+(occupant===group?1:4)+(item.dir<4&&axis(item.dir)!==axis(dir)?8:0)+(crossing?20:0)+(equal(p,b)&&endDir<4&&axis(dir)!==axis(endDir)?8:0),k=id(p,dir);
                if(cost>=(costs.get(k)??Infinity))continue;costs.set(k,cost);heap.push({p,dir,cost,score:cost+distance(p,b)*step,id:k,previous:item});
            }
        }return;
    }
    private reserve(points:Point[],group:string){const tree=this.trees.get(group)??new Map<string,Map<string,Point>>();this.trees.set(group,tree);for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(equal(a,b))continue;const dir=directions.findIndex(d=>d.x===b.x-a.x&&d.y===b.y-a.y);if(dir<0)throw Error('Non-unit route');const edge=edgeKey(a,b);if(this.edges.get(edge)===group&&tree.get(key(a))?.has(key(b)))continue;this.edges.set(edge,group);for(const [p,q]of [[a,b],[b,a]]){const neighbors=tree.get(key(p))??new Map<string,Point>();neighbors.set(key(q),q);tree.set(key(p),neighbors);}for(const [p,d] of [[a,dir],[b,(dir+2)%4]] as const){const k=key(p),v=this.vertices.get(k)??[];const o=v.find(o=>o.group===group);if(o)o.edges|=1<<d;else v.push({group,edges:1<<d});this.vertices.set(k,v);}}
        const c=this.components.get(group);if(c){const added:Point[]=[];for(const p of points)if(c.parents.has(key(p)))for(const q of tree.get(key(p))?.values()??[])if(!c.parents.has(key(q))){c.parents.set(key(q),p);added.push(q);}
            for(let i=0;i<added.length;i++)for(const q of tree.get(key(added[i]))?.values()??[])if(!c.parents.has(key(q))){c.parents.set(key(q),added[i]);added.push(q);}
            for(const q of added)c.points.push(q);
        }
    }
    private branch(a:Anchor,b:Anchor,group:string,shared:Set<string>):Point[]|undefined{
        const tree=this.trees.get(group);if(!tree?.has(key(a)))return;
        // Reuse the connected component of the requested source, not a disjoint bus slice.
        let c=this.components.get(group);
        if(!c||c.root!==key(a)){const queue:Point[]=[a],parents=new Map<string,Point|undefined>([[key(a),undefined]]);
            for(let i=0;i<queue.length;i++)for(const p of tree.get(key(queue[i]))?.values()??[]){if(!parents.has(key(p))){parents.set(key(p),queue[i]);queue.push(p);}}
            c={root:key(a),points:queue,parents};this.components.set(group,c);}
        const {points:queue,parents}=c;
        const fromRoot=(p:Point)=>{const path:Point[]=[];let cursor:Point|undefined=p;while(cursor){path.push(cursor);cursor=parents.get(key(cursor));}return path.reverse();};
        if(parents.has(key(b)))return fromRoot(b);
        const entry=lead(b),dir=outward(b);
        const candidates:Point[]=[];
        const compare=(x:Point,y:Point)=>distance(x,entry)-distance(y,entry)||x.y-y.y||x.x-y.x;
        for(const p of queue){const k=key(p);if(this.anchorCells.has(k)||this.leadCells.has(k)||this.occupied(p,group))continue;
            if(candidates.length<4||compare(p,candidates.at(-1)!)<0){candidates.push(p);candidates.sort(compare);if(candidates.length>4)candidates.pop();}}
        // Select a small set of nearby tree vertices; each A* is a single-goal search.
        // The global choice of a Steiner-like tree remains heuristic.
        for(const target of candidates.slice(0,4)){
            const branch=this.search(entry,target,group,12,dir,4,shared,true)??this.search(entry,target,group,40,dir,4,shared,true);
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
            if(used!==undefined&&used!==group||this.occupied(p,group))return;
        }
        if(!shared.has(key(first))&&!this.canCross(first,startDir,group)||!shared.has(key(last))&&!this.canCross(last,endDir,group))return;
        let points=this.branch(a,b,group,shared);
        if(!points){const reverse=this.branch(b,a,group,shared);if(reverse)points=reverse.reverse();}
        if(!points){const middle=this.search(first,last,group,12,startDir,endDir,shared)??this.search(first,last,group,40,startDir,endDir,shared)??(this.wide?this.search(first,last,group,160,startDir,endDir,shared):undefined);if(!middle)return;points=[{x:a.x,y:a.y},...middle,{x:b.x,y:b.y}];}
        // A terminal approach cannot double back along the final stub.
        if(points.length>=3&&equal(points.at(-3)!,b))return;
        // Collinear compression preserves the exact geometric union; validate long
        // segments once instead of testing every unit edge against every body.
        const compact=simplify(points);if(!pathClear(compact,this.bodies))return;this.reserve(points,group);for(const p of [a,b])this.leads.set(key(p),net);return compact;
    }
    between(a:Point,b:Point,group='test'):Point[]|undefined{const p=this.search(a,b,group,12)??this.search(a,b,group,40);if(!p)return;this.reserve(p,group);return simplify(p);}
}
export interface RouteRequest { start:Anchor; end:Anchor; group:string; net:string; }
/** Try complete, mutually consistent routing plans. Route bottom banks first;
 * if congested, give failed groups priority in a fresh occupancy graph.
 * Never mix paths from separate attempts or trade a complete plan for a partial one. */
export function routeBranches(bodies:Rect[],anchors:Anchor[],requests:RouteRequest[],retry=true):(Point[]|undefined)[]{
    const byGroup=new Map<string,number[]>();for(const [i,r] of requests.entries()){const ids=byGroup.get(r.group)??[];ids.push(i);byGroup.set(r.group,ids);}
    const bottom=(ids:number[])=>Number(ids.some(i=>requests[i].start.side===2||requests[i].end.side===2));
    const groups=[...byGroup.values()].sort((a,b)=>bottom(b)-bottom(a));
    const budget=Math.min(1200000,Math.max(400000,requests.length*4000));
    const attempt=(order:number[][],wide=false)=>{
        const router=new GridRouter(bodies,anchors,budget,wide),paths: (Point[]|undefined)[]=new Array(requests.length).fill(undefined);
        for(const ids of order)for(const i of ids){const r=requests[i];paths[i]=router.route(r.start,r.end,r.group,r.net);}return paths;
    };
    let best=attempt(groups),count=best.filter(Boolean).length;
    if(!retry||count===requests.length)return best;
    const failed=(ids:number[])=>Number(ids.some(i=>!best[i]));
    const priority=[...groups].sort((a,b)=>failed(b)-failed(a));
    const candidate=attempt(priority,true),n=candidate.filter(Boolean).length;if(n>count){best=candidate;count=n;}
    if(count<requests.length&&requests.length<=200){const reverse=attempt([...groups].reverse(),true);if(reverse.filter(Boolean).length>count)best=reverse;}
    return best;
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
