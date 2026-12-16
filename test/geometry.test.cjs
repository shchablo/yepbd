const {test}=require('node:test');const assert=require('node:assert/strict');
const {route,routeBetween,pathClear,mergeSegments,place,freePosition,overlaps}=require('../dist/host/geometry');
const {layoutPath,sourcePath}=require('../dist/host/paths');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {visiblePairs,projectedHiddenPorts,maskKey,portSide}=require('../dist/host/display');
const {emptyLayout,serializeMetadata,parseMetadata,pruneLayout}=require('../dist/host/layout');
const uri='file:///p/top.sv';const run=(text,other=[])=>analyze(parseProject([{uri,text},...other]),uri,'top');
test('orthogonal router uses a short unobstructed route and never crosses intervening blocks',()=>{
 const a={x:110,y:50,side:1},b={x:390,y:50,side:-1};const boxes=[{x:0,y:0,w:100,h:100},{x:400,y:0,w:100,h:100}];
 assert.deepEqual(route(a,b,boxes),[{x:110,y:50,side:1},{x:390,y:50,side:-1}]);
 boxes.push({x:200,y:0,w:100,h:100});const points=route(a,b,boxes);assert.ok(points);assert.ok(pathClear(points,boxes));assert.ok(points.some(p=>p.y<0||p.y>100));
});
test('manual waypoints inside an obstacle are ignored; valid points remain on a safe path',()=>{
 const a={x:110,y:50,side:1},b={x:390,y:50,side:-1};const rects=[{x:0,y:0,w:100,h:100},{x:400,y:0,w:100,h:100},{x:200,y:0,w:100,h:100}];
 const bad=route(a,b,rects,[{x:250,y:50}]);assert.ok(bad&&pathClear(bad,rects));
 const good=route(a,b,rects,[{x:160,y:-80},{x:350,y:-80}]);assert.ok(good&&pathClear(good,rects));assert.ok(good.some(p=>p.y===-80));
});
test('blocked port leads never fall back to crossing a block',()=>{
 const a={x:110,y:50,side:1},b={x:390,y:50,side:-1};assert.equal(route(a,b,[{x:111,y:0,w:100,h:100}]),undefined);
});
test('visibility grid finds a route through staggered obstacles',()=>{
 const rects=[{x:30,y:-20,w:20,h:65},{x:70,y:20,w:20,h:65},{x:110,y:-50,w:20,h:90}];const points=routeBetween({x:0,y:0},{x:150,y:50},rects);assert.ok(points);assert.ok(pathClear(points,rects));
});
test('shared trunks are merged and only actual branches receive junction points',()=>{
 const p=(x,y)=>({x,y});const r=mergeSegments([[p(0,0),p(20,0),p(20,10)],[p(0,0),p(30,0),p(30,-10)]]);assert.deepEqual(r.junctions,[p(20,0)]);
 const crossing=mergeSegments([[p(0,0),p(20,0)],[p(10,-10),p(10,10)]]);assert.equal(crossing.junctions.length,0);
});
test('positions do not overlap and placement is deterministic',()=>{
 const r={x:0,y:0,w:100,h:100};assert.equal(place({x:50,y:50},{w:50,h:50},[r]),undefined);const p=freePosition({x:50,y:50},{w:50,h:50},[r]);assert.ok(!overlaps({...p,w:50,h:50},r,24));assert.deepEqual(p,freePosition({x:50,y:50},{w:50,h:50},[r]));
});
test('central layout path preserves hierarchy and rejects traversal',()=>{
 assert.equal(layoutPath('rtl/core/top.sv'),'tmp/yepbd/rtl/core/top.yepbd');assert.equal(sourcePath('tmp/yepbd/rtl/core/top.yepbd'),'rtl/core/top.sv');assert.notEqual(layoutPath('a/top.sv'),layoutPath('b/top.sv'));
 for(const name of ['../top.sv','a/../../top.sv','/top.sv','a\\top.sv','a//top.sv','top.txt'])assert.equal(layoutPath(name),undefined);
 for(const name of ['a/top.yepbd','tmp/yepbd/../top.yepbd','tmp/yepbd/a//top.yepbd'])assert.equal(sourcePath(name),undefined);
});
test('cross-file child module navigation has exact definition location; ambiguity is not navigable',()=>{
 const other={uri:'file:///p/child.sv',text:'// comment\nmodule child(input logic a); endmodule'};const text='module top; child u(); endmodule';const d=run(text,[other]);const child=d.nodes.find(n=>n.name==='u');assert.equal(child.definition.uri,other.uri);assert.equal(other.text.slice(child.definition.start,child.definition.end),'child');assert.equal(child.location.uri,uri);
 assert.equal(run(text,[other,{...other,uri:'file:///p/duplicate.sv'}]).nodes.find(n=>n.name==='u').definition,undefined);
});
test('masking a driver preserves the shared real consumer net without changing roles',()=>{
 const d=run('module producer(output logic x); endmodule module consumer(input logic x); endmodule module top; wire x; producer p(x); consumer a(x), b(x); endmodule');const l=emptyLayout(),net=d.nets.find(n=>n.name==='x');const p=d.nodes.find(n=>n.name==='p');l.masks[maskKey('instance',p.id)]=true;const visible=new Set(d.nodes.filter(n=>n.id!==p.id).map(n=>n.id));const pairs=visiblePairs(net,visible);assert.equal(pairs.length,1);assert.ok(pairs[0].every(e=>e.role==='consumer'));assert.equal(projectedHiddenPorts(d,l).size,0);
 l.masks[maskKey('instance',d.nodes.find(n=>n.name==='a').id)]=true;assert.ok(projectedHiddenPorts(d,l).has(d.nodes.find(n=>n.name==='b').ports[0].id));delete l.masks[maskKey('instance',p.id)];assert.equal(projectedHiddenPorts(d,l).size,0);
});
test('disjoint bus slices never become a visual connection after masking their driver',()=>{
 const d=run('module producer(output logic [7:0] x); endmodule module consumer(input logic [3:0] x); endmodule module top; wire [7:0] x; producer p(x); consumer a(x[3:0]), b(x[7:4]); endmodule');const p=d.nodes.find(n=>n.name==='p');const l=emptyLayout();l.masks[maskKey('instance',p.id)]=true;const net=d.nets.find(n=>n.name==='x');assert.equal(visiblePairs(net,new Set(d.nodes.filter(n=>n!==p).map(n=>n.id))).length,0);assert.equal(projectedHiddenPorts(d,l).size,2);
});
test('known port directions always stay on their corresponding side',()=>{
 for(const ref of [true,false]){assert.equal(portSide({direction:'input',referenceOnly:ref}),'left');assert.equal(portSide({direction:'output',referenceOnly:ref}),'right');}
});
test('viewport round-trips with legacy metadata and survives pruning',()=>{
 const l=emptyLayout();l.viewport={x:100,y:-40,zoom:.8};const result=parseMetadata(serializeMetadata({version:1,modules:{top:l}}));assert.deepEqual(result.modules.top.viewport,l.viewport);assert.deepEqual(pruneLayout(l,run('module top; endmodule')).viewport,l.viewport);
 assert.throws(()=>parseMetadata('{"version":1,"modules":{"top":{"positions":{},"collapsed":{},"routes":{},"viewport":{"x":0,"y":0,"zoom":0}}}}'));
});
test('multiple instances in one declaration have distinct stable identifiers and navigation locations',()=>{
 const text='module c #(parameter W=4)(input logic [W-1:0] a); endmodule module top; wire [7:0] x; c #(.W(8)) a(x), b(x); endmodule';const d=run(text);const a=d.nodes.find(n=>n.name==='a'),b=d.nodes.find(n=>n.name==='b');assert.ok(a&&b&&a.id!==b.id);assert.equal(a.ports[0].width,8);assert.equal(b.ports[0].width,8);assert.equal(text.slice(b.location.start,b.location.end),'b(x)');
});
test('inert timescale directive does not hide a module',()=>{
 const d=run('`timescale 1ns/1ps\nmodule top; missing u(); endmodule');assert.ok(d.nodes.find(n=>n.name==='u'));
});
