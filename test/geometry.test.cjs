const {test}=require('node:test');const assert=require('node:assert/strict');
const {route,routeBetween,pathClear,mergeSegments,place,freePosition,overlaps,GridRouter}=require('../dist/host/geometry');
const {layoutPath}=require('../dist/host/paths');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {visiblePairs,projectedHiddenPorts,maskKey,portSide}=require('../dist/host/display');
const {emptyLayout}=require('../dist/host/layout');
const uri='file:///p/top.sv';const run=(text,other=[])=>analyze(parseProject([{uri,text},...other]),uri,'top');const p=(x,y)=>({x,y});
test('grid router uses shortest unobstructed path and avoids intervening blocks',()=>{const a={x:7,y:3,side:1},b={x:24,y:3,side:-1};const boxes=[{x:0,y:0,w:6,h:6},{x:25,y:0,w:6,h:6}];assert.deepEqual(route(a,b,boxes),[p(7,3),p(24,3)]);boxes.push({x:12,y:0,w:6,h:6});const path=route(a,b,boxes);assert.ok(path);assert.ok(pathClear(path,boxes));assert.ok(path.some(p=>p.y<0||p.y>6));assert.deepEqual(path,route(a,b,boxes));});
test('blocked leads and noninteger vertices are rejected, never drawn through body',()=>{assert.equal(route({x:7,y:3,side:1},{x:24,y:3,side:-1},[{x:8,y:0,w:4,h:6}]),undefined);assert.equal(pathClear([p(0,0),p(1.5,0)],[]),false);});
test('grid search navigates staggered obstacles',()=>{const rects=[{x:3,y:-2,w:2,h:6},{x:7,y:2,w:2,h:6},{x:11,y:-5,w:2,h:9}];const points=routeBetween(p(0,0),p(15,5),rects);assert.ok(points);assert.ok(pathClear(points,rects));});
test('compatible branches share trunk and create real junctions',()=>{const r=mergeSegments([[p(0,0),p(2,0),p(2,1)],[p(0,0),p(3,0),p(3,-1)]]);assert.deepEqual(r.junctions,[p(2,0)]);assert.equal(r.segments.length,3);});
test('independent groups cannot share edges or touch endpoints',()=>{const router=new GridRouter([]);const a=router.between(p(0,0),p(8,0),'a');const b=router.between(p(0,1),p(8,1),'b');assert.ok(a&&b);assert.deepEqual(b,[p(0,1),p(8,1)]);const c=router.between(p(4,-3),p(4,3),'c');assert.ok(c);assert.equal(mergeSegments([a]).junctions.length,0);assert.equal(mergeSegments([c]).junctions.length,0);});
test('same physical bus lead allows disjoint slice branches without shared tree',()=>{const a={x:1,y:4,side:1},b={x:15,y:1,side:-1},c={x:15,y:7,side:-1};const router=new GridRouter([],[a,b,c]);const lo=router.route(a,b,'lo','bus'),hi=router.route(a,c,'hi','bus');assert.ok(lo&&hi);assert.ok(pathClear(lo,[])&&pathClear(hi,[]));assert.equal(mergeSegments([lo]).junctions.length,0);assert.equal(mergeSegments([hi]).junctions.length,0);});
test('grid placement rejects overlap and preserves deterministic clearance',()=>{const r={x:0,y:0,w:10,h:10};assert.equal(place(p(5,5),{w:5,h:5},[r]),undefined);const q=freePosition(p(5,5),{w:5,h:5},[r]);assert.ok(!overlaps({...q,w:5,h:5},r,4));assert.deepEqual(q,freePosition(p(5,5),{w:5,h:5},[r]));assert.equal(place(p(.5,0),{w:1,h:1},[]),undefined);});
test('legacy path only reads known locations, preserves directories and rejects traversal',()=>{assert.equal(layoutPath('rtl/core/top.sv'),'tmp/yepbd/rtl/core/top.yepbd');for(const name of ['../top.sv','a/../../top.sv','/top.sv','a\\top.sv','a//top.sv','top.txt'])assert.equal(layoutPath(name),undefined);});
test('cross-file child module navigation has exact definition location; ambiguity is not navigable',()=>{
 const other={uri:'file:///p/child.sv',text:'// comment\nmodule child(input logic a); endmodule'};const text='module top; child u(); endmodule';const d=run(text,[other]);const child=d.nodes.find(n=>n.name==='u');assert.equal(child.definition.uri,other.uri);assert.equal(other.text.slice(child.definition.start,child.definition.end),'child');assert.equal(child.location.uri,uri);
 assert.equal(run(text,[other,{...other,uri:'file:///p/duplicate.sv'}]).nodes.find(n=>n.name==='u').definition,undefined);
});
test('masking a signal hides only the ports that are exclusive to that entry',()=>{
 const d=run('module producer(output logic x); endmodule module consumer(input logic x); endmodule module top; wire x; producer p(x); consumer a(x), b(x); endmodule');
 const l=emptyLayout(), entry={key:maskKey('net',d.nets.find(n=>n.name==='x').id), ports:d.nets.find(n=>n.name==='x').endpoints.map(e=>e.port)};
 l.masks[entry.key]=true;
 const hidden=projectedHiddenPorts(d,l);
 assert.equal(hidden.size, entry.ports.length);
});
test('disjoint bus slices never become a visual connection',()=>{
 const d=run('module producer(output logic [7:0] x); endmodule module consumer(input logic [3:0] x); endmodule module top; wire [7:0] x; producer p(x); consumer a(x[3:0]), b(x[7:4]); endmodule');const p=d.nodes.find(n=>n.name==='p');const net=d.nets.find(n=>n.name==='x');assert.equal(visiblePairs(net,new Set(d.nodes.filter(n=>n!==p).map(n=>n.id))).length,0);
});
test('known port directions always stay on their corresponding side',()=>{
 for(const ref of [true,false]){assert.equal(portSide({direction:'input',referenceOnly:ref}),'left');assert.equal(portSide({direction:'output',referenceOnly:ref}),'right');}
});
test('multiple instances in one declaration have distinct stable identifiers and navigation locations',()=>{
 const text='module c #(parameter W=4)(input logic [W-1:0] a); endmodule module top; wire [7:0] x; c #(.W(8)) a(x), b(x); endmodule';const d=run(text);const a=d.nodes.find(n=>n.name==='a'),b=d.nodes.find(n=>n.name==='b');assert.ok(a&&b&&a.id!==b.id);assert.equal(a.ports[0].width,8);assert.equal(b.ports[0].width,8);assert.equal(text.slice(b.location.start,b.location.end),'b(x)');
});
test('inert timescale directive does not hide a module',()=>{
 const d=run('`timescale 1ns/1ps\nmodule top; missing u(); endmodule');assert.ok(d.nodes.find(n=>n.name==='u'));
});
test('fan-out grows a compatible routing tree without exhausting the small-design budget',()=>{const bodies=[{x:0,y:0,w:8,h:10},...Array.from({length:50},(_,i)=>({x:20+(i%5)*14,y:Math.floor(i/5)*12,w:8,h:6}))];const a={x:9,y:5,side:1},ends=bodies.slice(1).map(r=>({x:r.x-1,y:r.y+3,side:-1})),router=new GridRouter(bodies,[a,...ends]);const paths=ends.map(b=>router.route(a,b,'clock'));assert.ok(paths.every(x=>x&&pathClear(x,bodies)));assert.ok(mergeSegments(paths).junctions.length>0);});
test('automatic layout is deterministic, cycle-safe, and keeps rectangles separate',()=>{const {automaticPositions}=require('../dist/host/geometry');const d=run('module c(input logic a,output logic b); endmodule module top; wire x,y,z; c a(y,x), b(x,y), c0(y,z), isolated(); endmodule');const sizes=new Map(d.nodes.map(n=>[n.id,{w:8,h:6}])),l=emptyLayout(),pos=automaticPositions(d,d.nodes,l,sizes);assert.deepEqual(pos,automaticPositions(d,d.nodes,l,sizes));assert.equal(pos.size,d.nodes.length);const rs=d.nodes.map(n=>({...pos.get(n.id),...sizes.get(n.id)}));assert.ok(rs.every((r,i)=>rs.slice(i+1).every(q=>!overlaps(r,q,4))));});

test('whole-object reference layout follows visual binding sides, not fabricated direction',()=>{
 const {automaticPositions}=require('../dist/host/geometry');const d=run('module top; missing object(); missing conv(.dst(object)); missing sink(.clk(object.clk)); endmodule');const sizes=new Map(d.nodes.map(n=>[n.id,{w:10,h:8}]));const pos=automaticPositions(d,d.nodes,emptyLayout(),sizes);const get=n=>pos.get(d.nodes.find(x=>x.name===n).id).x;assert.ok(get('conv')<get('object')&&get('object')<get('sink'));
});

test('undriven declared wire keeps its physically connected consumers visible without inventing a driver',()=>{
 const d=run('module sink(input logic a); endmodule module top; wire x; sink a(x),b(x); endmodule');const n=d.nets.find(n=>n.name==='x');assert.equal(visiblePairs(n,new Set(d.nodes.map(n=>n.id))).length,1);assert.ok(n.endpoints.every(e=>e.role==='consumer'));assert.ok(d.issues.some(i=>i.name==='x'&&i.status==='Undriven'));
});
test('large same-range fan-out creates exactly one branch per destination',()=>{
 const endpoints=Array.from({length:5000},(_,i)=>({node:String(i),port:String(i),role:i===0?'driver':'consumer'}));const n={id:'n',name:'n',uncertain:false,endpoints};const pairs=visiblePairs(n,new Set(endpoints.map(e=>e.node)));assert.equal(pairs.length,4999);assert.ok(pairs.every(([a])=>a.port==='0'));
});

test('bottom ports route vertically at both ends, including obstacle detours',()=>{
 const a={x:3,y:7,side:2}, b={x:17,y:7,side:2};const boxes=[{x:0,y:0,w:6,h:6},{x:14,y:0,w:6,h:6},{x:8,y:5,w:4,h:5}];
 const path=route(a,b,boxes);assert.ok(path);assert.ok(pathClear(path,boxes));assert.equal(path[1].x,a.x);assert.ok(path[1].y>a.y);assert.equal(path.at(-2).x,b.x);assert.ok(path.at(-2).y>b.y);assert.deepEqual(path,route(a,b,boxes));
});
test('bottom ports support mixed-side fan-out with a reusable safe routing tree',()=>{
 const a={x:3,y:7,side:2}, b={x:15,y:3,side:-1},c={x:19,y:7,side:2};const boxes=[{x:0,y:0,w:6,h:6},{x:16,y:0,w:6,h:6}];const router=new GridRouter(boxes,[a,b,c]);
 const p=router.route(a,b,'n'),q=router.route(a,c,'n');assert.ok(p&&q);assert.ok(pathClear(p,boxes)&&pathClear(q,boxes));assert.equal(p[1].x,a.x);assert.equal(q[1].x,a.x);assert.equal(q.at(-2).x,c.x);assert.ok(q.at(-2).y>c.y);
});
test('blocked bottom lead is rejected, not routed through a lower block',()=>{assert.equal(route({x:3,y:7,side:2},{x:20,y:3,side:-1},[{x:0,y:8,w:6,h:6}]),undefined);});
