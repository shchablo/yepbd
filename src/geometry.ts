import type { Point } from './model.js';

export interface Rect { x: number; y: number; w: number; h: number; }
export interface Anchor extends Point { side: -1 | 1; }
const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const distance = (a: Point, b: Point) => Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
export const overlaps = (a: Rect, b: Rect, gap = 0) => a.x < b.x+b.w+gap && a.x+a.w+gap > b.x && a.y < b.y+b.h+gap && a.y+a.h+gap > b.y;
export const inside = (p: Point, r: Rect) => p.x > r.x && p.x < r.x+r.w && p.y > r.y && p.y < r.y+r.h;
export function clearSegment(a: Point, b: Point, rects: Rect[]): boolean {
    if (a.x !== b.x && a.y !== b.y) return false;
    return !rects.some(r => a.x === b.x
        ? a.x > r.x && a.x < r.x+r.w && Math.max(a.y,b.y) > r.y && Math.min(a.y,b.y) < r.y+r.h
        : a.y > r.y && a.y < r.y+r.h && Math.max(a.x,b.x) > r.x && Math.min(a.x,b.x) < r.x+r.w);
}
export function simplify(points: Point[]): Point[] {
    const result: Point[] = [];
    for (const p of points) {
        if (result.length && equal(p,result.at(-1)!)) continue;
        const a = result.at(-2), b = result.at(-1);
        if (a && b && (a.x === b.x && b.x === p.x && (b.y-a.y)*(p.y-b.y)>=0 || a.y === b.y && b.y === p.y && (b.x-a.x)*(p.x-b.x)>=0)) result.pop();
        result.push(p);
    }
    return result;
}
export function pathClear(points: Point[], rects: Rect[]): boolean {
    return points.every((p,i) => !rects.some(r=>inside(p,r)) && (!i || clearSegment(points[i-1],p,rects)));
}
// Prefer short direct paths, then search a bounded rectilinear visibility grid.
// A failure is explicit; never fall back to a line through a block.
function penalty(a:Point,b:Point,reserved:Segment[]):number {
    if(equal(a,b))return 0;
    const horizontal=a.y===b.y;let cost=0;
    for(const {a:p,b:q} of reserved){const same=p.y===q.y;
        if(horizontal===same){const constant=horizontal?a.y:a.x,other=horizontal?p.y:p.x;if(Math.abs(constant-other)>3)continue;
            const lo=Math.max(Math.min(horizontal?a.x:a.y,horizontal?b.x:b.y),Math.min(horizontal?p.x:p.y,horizontal?q.x:q.y));
            const hi=Math.min(Math.max(horizontal?a.x:a.y,horizontal?b.x:b.y),Math.max(horizontal?p.x:p.y,horizontal?q.x:q.y));if(hi>lo)cost+=(hi-lo)*5;
        }else{const h=horizontal?[a,b]:[p,q],v=horizontal?[p,q]:[a,b];if(v[0].x>Math.min(h[0].x,h[1].x)&&v[0].x<Math.max(h[0].x,h[1].x)&&h[0].y>Math.min(v[0].y,v[1].y)&&h[0].y<Math.max(v[0].y,v[1].y))cost+=8;}
    }return cost;
}
export function routeBetween(a: Point, b: Point, rects: Rect[], reservations:Segment[]=[]): Point[] | undefined {
    if (rects.some(r=>inside(a,r)||inside(b,r))) return;
    const reserved=reservations.slice(-600);
    const choices = [[a,{x:b.x,y:a.y},b],[a,{x:a.x,y:b.y},b]];
    const cost = (p: Point[]) => p.slice(1).reduce((s,q,i)=>s+distance(p[i],q)+penalty(p[i],q,reserved),0)+Math.max(0,p.length-2)*12;
    const simpleChoices=choices.filter(p=>pathClear(p,rects)).map(simplify).sort((a,b)=>cost(a)-cost(b));
    if(simpleChoices[0]&&cost(simpleChoices[0])<=distance(a,b)+12)return simpleChoices[0];
    const xs = [...new Set([a.x,b.x,(a.x+b.x)/2,...rects.flatMap(r=>[r.x,r.x+r.w]),...reserved.filter(s=>s.a.x===s.b.x).slice(-80).flatMap(s=>[s.a.x-8,s.a.x+8])])].sort((a,b)=>a-b);
    const ys = [...new Set([a.y,b.y,(a.y+b.y)/2,...rects.flatMap(r=>[r.y,r.y+r.h]),...reserved.filter(s=>s.a.y===s.b.y).slice(-80).flatMap(s=>[s.a.y-8,s.a.y+8])])].sort((a,b)=>a-b);
    const direct: Point[][] = [...simpleChoices];
    for (const x of xs) direct.push([a,{x,y:a.y},{x,y:b.y},b]);
    for (const y of ys) direct.push([a,{x:a.x,y},{x:b.x,y},b]);
    const simple = direct.filter(p=>pathClear(p,rects)).map(simplify).sort((a,b)=>cost(a)-cost(b))[0];
    if (simple && (cost(simple)<=distance(a,b)+60 || !reserved.length)) return simple;
    if (xs.length*ys.length > 24000) return simple;
    const width=xs.length, start=ys.indexOf(a.y)*width+xs.indexOf(a.x), end=ys.indexOf(b.y)*width+xs.indexOf(b.x);
    const point = (i: number):Point=>({x:xs[i%width],y:ys[Math.floor(i/width)]});
    // Direction is part of the state so turns have a cost. A small binary heap bounds search work.
    type Item={state:number; cost:number; estimate:number};
    const heap: Item[]=[];
    const push=(v:Item)=>{let i=heap.length;heap.push(v);while(i){const p=(i-1)>>1;if(heap[p].estimate<=v.estimate)break;heap[i]=heap[p];i=p;}heap[i]=v;};
    const pop=()=>{const v=heap[0],last=heap.pop()!;if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1].estimate<heap[c].estimate)c++;if(heap[c].estimate>=last.estimate)break;heap[i]=heap[c];i=c;}heap[i]=last;}return v;};
    const first=start*3, costs=new Map<number,number>([[first,0]]), previous=new Map<number,number>();
    push({state:first,cost:0,estimate:distance(a,b)});
    while(heap.length){const item=pop();if(costs.get(item.state)!==item.cost)continue;const index=Math.floor(item.state/3),direction=item.state%3,p=point(index);
        if(index===end){const path:Point[]=[];let current:number|undefined=item.state;while(current!==undefined){path.push(point(Math.floor(current/3)));current=previous.get(current);}const result=simplify(path.reverse());return simple&&cost(simple)<cost(result)?simple:result;}
        const col=index%width,row=Math.floor(index/width);
        for(const [next,dir] of [[col>0?index-1:-1,1],[col+1<width?index+1:-1,1],[row>0?index-width:-1,2],[row+1<ys.length?index+width:-1,2]]){
            if(next<0)continue;const q=point(next);if(!clearSegment(p,q,rects)||rects.some(r=>inside(q,r)))continue;
            const state=next*3+dir,cost=item.cost+distance(p,q)+penalty(p,q,reserved)+(direction&&direction!==dir?12:0);
            if(cost >= (costs.get(state)??Infinity))continue;costs.set(state,cost);previous.set(state,item.state);push({state,cost,estimate:cost+distance(q,b)});
        }
    }
    return simple;
}
export function route(a: Anchor,b: Anchor,bodies: Rect[],waypoints: Point[]=[],reserved:Segment[]=[]): Point[] | undefined {
    // All anchors sit at the ends of the port stubs (10px outside the body).
    const obstacles=bodies.map(r=>({x:r.x-6,y:r.y-6,w:r.w+12,h:r.h+12}));
    const first={x:a.x+a.side*8,y:a.y},last={x:b.x+b.side*8,y:b.y};
    if(!pathClear([a,first],bodies)||!pathClear([last,b],bodies))return;
    const through=(points:Point[])=>{const out:Point[]=[a,first];const stops=[first,...points,last];for(let i=1;i<stops.length;i++){const part=routeBetween(stops[i-1],stops[i],obstacles,reserved);if(!part)return;out.push(...part.slice(1));}out.push(b);const compact=simplify(out);return pathClear(compact,bodies)?compact:undefined;};
    return (waypoints.length ? through(waypoints) : undefined) ?? through([]);
}
// Move only the requested block. If the requested location is occupied, keep its last valid location.
export function place(requested: Point, size: {w:number;h:number}, occupied: Rect[], gap=24): Point | undefined {
    const r={...requested,...size};return occupied.some(o=>overlaps(r,o,gap))?undefined:requested;
}
export function freePosition(requested: Point,size:{w:number;h:number},occupied:Rect[]):Point {
    if(place(requested,size,occupied))return requested;
    // Preserve user positions wherever possible. Stack conflicts below the existing drawing.
    return {x:requested.x,y:Math.max(requested.y,...occupied.map(r=>r.y+r.h+36))};
}

export interface Segment {a:Point;b:Point;}
// Union overlapping collinear segments; a crossing alone is not a junction.
export function mergeSegments(paths:Point[][]):{segments:Segment[];junctions:Point[]} {
    const lines=new Map<string,{horizontal:boolean;constant:number;ranges:[number,number][]}>();
    const ends=new Map<string,Point>();const key=(p:Point)=>JSON.stringify([p.x,p.y]);
    for(const path of paths)for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i];if(equal(a,b)||a.x!==b.x&&a.y!==b.y)continue;
        const horizontal=a.y===b.y,constant=horizontal?a.y:a.x, k=JSON.stringify([horizontal,constant]);
        const line=lines.get(k)??{horizontal,constant,ranges:[]};const u=horizontal?a.x:a.y,v=horizontal?b.x:b.y;line.ranges.push([Math.min(u,v),Math.max(u,v)]);lines.set(k,line);ends.set(key(a),a);ends.set(key(b),b);
    }
    const segments:Segment[]=[],degree=new Map<string,number>();
    for(const {horizontal,constant,ranges} of lines.values()){
        const cuts=[...new Set([...ranges.flat(),...[...ends.values()].filter(p=>(horizontal?p.y:p.x)===constant).map(p=>horizontal?p.x:p.y)])].sort((a,b)=>a-b);
        const point=(v:number):Point=>horizontal?{x:v,y:constant}:{x:constant,y:v};
        for(let i=1;i<cuts.length;i++)if(ranges.some(([a,b])=>a<=cuts[i-1]&&b>=cuts[i])){const a=point(cuts[i-1]),b=point(cuts[i]);segments.push({a,b});for(const p of [a,b])degree.set(key(p),(degree.get(key(p))??0)+1);}
    }
    const junctions=[...degree].filter(([,n])=>n>2).map(([k])=>{const [x,y]=JSON.parse(k) as [number,number];return{x,y};});return {segments,junctions};
}
