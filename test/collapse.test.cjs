const {test}=require('node:test');
const assert=require('node:assert/strict');
const {blockGeometry}=require('../dist/host/block');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,signalEntries,hiddenPorts,maskKey,visiblePairs,automaticMaskKeys,applyMaskDefaults,visibleNodes}=require('../dist/host/display');
const {emptyLayout,sectionKey,setCollapsed}=require('../dist/host/layout');
const {automaticPositions,placementConflict,freePosition,routeBranches,pathClear,GridRouter}=require('../dist/host/geometry');
const uri='file:///collapse.sv';
const rtl=`interface bus; logic a; modport p(input a); endinterface
module leaf(bus.p first_interface, bus.p second_interface, inout wire bidir, input logic sig); endmodule
module top(bus.p ext,input logic sig); bus b(); wire z; leaf a(ext,b,z,sig); leaf c(b,ext,z,sig); endmodule`;
const design=()=>diagramDesign(analyze(parseProject([{uri,text:rtl}]),uri,'top'));
const footprint=g=>[g.w,g.h,g.below,g.bottomWidth,g.bottomPins.map(p=>[p.row.ports[0].id,p.span])];
test('bottom collapse preserves physical footprint and individual pins for interface, inout and unresolved ports',()=>{
 const d=design(),l=applyMaskDefaults(emptyLayout(),automaticMaskKeys(d)),before=JSON.stringify(d),hidden=hiddenPorts(signalEntries(d),l);
 for(const n of visibleNodes(d,l)){
  const g=blockGeometry(n,l,hidden);setCollapsed(l,sectionKey(n.id,'signals:bottom'),true);
  const c=blockGeometry(n,l,hidden);assert.deepEqual(footprint(c),footprint(g));
  assert.ok(c.bottomPins.every(p=>p.row.kind==='stub'&&p.row.ports.length===1&&p.row.label===''));
  setCollapsed(l,sectionKey(n.id,'signals:bottom'),false);assert.deepEqual(footprint(blockGeometry(n,l,hidden)),footprint(g));
 }
 assert.equal(JSON.stringify(d),before);
 assert.ok(d.nets.some(n=>n.kind==='interface'&&n.endpoints.length===3));
});
test('bottom collapse is independent of masks and scalar member taps',()=>{
 const d=design(),l=emptyLayout(),n=d.nodes.find(n=>n.name==='a'),i=d.nets.find(n=>n.name==='ext'),k=maskKey('net',i.id);
 l.masks[k]=true;const hidden=hiddenPorts(signalEntries(d),l);const g=blockGeometry(n,l,hidden);
 setCollapsed(l,sectionKey(n.id,'signals:bottom'),true);assert.deepEqual(footprint(blockGeometry(n,l,hidden)),footprint(g));
 assert.deepEqual(Object.keys(l.masks),[k]);assert.equal(l.masks[k],true);
 assert.ok(g.bottomPins.every(p=>!hidden.has(p.row.ports[0].id)));
});
test('auto layout and saved-position repair reserve directional clearance below dense banks',()=>{
 const d=design(),l=emptyLayout(),nodes=visibleNodes(d,l),sizes=new Map(nodes.map(n=>{const g=blockGeometry(n,l,new Set());return [n.id,{w:g.w,h:g.h,below:g.below}];}));
 const p=automaticPositions(d,nodes,l,sizes),boxes=nodes.map(n=>({...p.get(n.id),...sizes.get(n.id)}));
 assert.ok(boxes.every((r,i)=>boxes.slice(i+1).every(q=>!placementConflict(r,q))));
 const upper={x:0,y:0,w:28,h:10,below:16},lower={x:0,y:14,w:28,h:10,below:4};
 assert.ok(placementConflict(upper,lower));assert.ok(placementConflict(lower,upper));assert.ok(!placementConflict(upper,{...lower,y:26}));
 assert.ok(!placementConflict(upper,{...lower,x:32,y:0}));
 const q=freePosition(lower,lower,[upper]);assert.ok(!placementConflict({...lower,...q},upper));
});
function bank(count,gap){
 const w=2*count+2,bodies=[{x:0,y:0,w,h:8},{x:0,y:8+gap,w,h:8}],a=Array.from({length:count},(_,i)=>({x:2+2*i,y:9,side:2})),b=a.map(p=>({...p,y:17+gap}));
 const anchors=[...a,...b],requests=a.map((start,i)=>({start,end:b[count-1-i],group:String(i),net:String(i)}));return {bodies,anchors,requests};
}
function assertSafe(paths,requests,bodies){
 const edges=new Map(),vertices=new Map(),key=(x,y)=>x+','+y;
 for(const [i,path] of paths.entries()){
  assert.ok(path,'missing route '+i);const {start,end,group}=requests[i];
  assert.deepEqual(path[0],{x:start.x,y:start.y});assert.deepEqual(path.at(-1),{x:end.x,y:end.y});assert.ok(pathClear(path,bodies));
  assert.equal(path[1].x,start.x);assert.ok(path[1].y>start.y);
  assert.equal(path.at(-2).x,end.x);assert.ok(path.at(-2).y>end.y);
  for(let j=1;j<path.length;j++){
   let {x,y}=path[j-1];const p=path[j],dx=Math.sign(p.x-x),dy=Math.sign(p.y-y);
   while(x!==p.x||y!==p.y){
    const from=key(x,y),to=key(x+dx,y+dy),e=[from,to].sort().join(':');assert.ok(!edges.has(e)||edges.get(e)===group,'overlapping independent nets');edges.set(e,group);
    for(const [v,bit] of [[from,dx===1?1:dx===-1?4:dy===1?2:8],[to,dx===1?4:dx===-1?1:dy===1?8:2]]){const m=vertices.get(v)??new Map();m.set(group,(m.get(group)??0)|bit);vertices.set(v,m);}
    x+=dx;y+=dy;
   }
  }
 }
 for(const v of vertices.values())if(v.size>1)assert.deepEqual([...v.values()].sort((a,b)=>a-b),[5,10],'only perpendicular straight crossings');
}
test('regression: 2, 4, 8 and 12 independent bottom connections escape past a stacked block',()=>{
 for(const count of [2,4,8,12]){
  const old=bank(count,4),router=new GridRouter(old.bodies,old.anchors),oldPaths=old.requests.map(r=>router.route(r.start,r.end,r.group));
  if(count>2)assert.ok(oldPaths.some(p=>!p),'old four-cell gap reproduces failure');
  const g=bank(count,4+count),paths=routeBranches(g.bodies,g.anchors,g.requests);
  assertSafe(paths,g.requests,g.bodies);assert.deepEqual(paths,routeBranches(g.bodies,g.anchors,g.requests));
 }
});
test('same-block bottom loop and fan-out remain independently addressable',()=>{
 const bodies=[{x:0,y:0,w:16,h:8},{x:24,y:0,w:10,h:8}];
 const a={x:3,y:9,side:2},b={x:13,y:9,side:2},c={x:29,y:9,side:2},anchors=[a,b,c];
 const requests=[{start:a,end:b,group:'object',net:'object'},{start:a,end:c,group:'object',net:'object'}];assertSafe(routeBranches(bodies,anchors,requests),requests,bodies);
});
test('impossible routes remain explicit failures and cannot corrupt a feasible route',()=>{
 const bodies=[{x:0,y:2,w:8,h:4}],a={x:3,y:1,side:2},b={x:20,y:10,side:2},c={x:10,y:10,side:2},d={x:15,y:10,side:2};
 const requests=[{start:a,end:b,group:'bad',net:'bad'},{start:c,end:d,group:'good',net:'good'}],paths=routeBranches(bodies,[a,b,c,d],requests);
 assert.equal(paths[0],undefined);assertSafe([paths[1]],[requests[1]],bodies);
});
test('bounded retry finds a safe detour beyond the normal local search radius',()=>{
 const bodies=[{x:0,y:8,w:120,h:4}],start={x:60,y:0,side:2},end={x:60,y:20,side:2},requests=[{start,end,group:'object',net:'object'}];
 assert.equal(routeBranches(bodies,[start,end],requests,false)[0],undefined);
 assertSafe(routeBranches(bodies,[start,end],requests),requests,bodies);
});
