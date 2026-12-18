const {test}=require('node:test');const assert=require('node:assert/strict');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,signalEntries,instanceEntries,automaticMaskKeys,applyMaskDefaults}=require('../dist/host/display');
const {emptyLayout,sectionKey,decodeSource}=require('../dist/host/layout');
const {readLayout,writeLayout,layoutLimit}=require('../dist/host/portable');
const rtl='interface bus; logic a; endinterface module child(bus p,input logic clk); endmodule module top(input logic clk); bus b(); child u(b,clk); child v(b,clk); child unused(); endmodule';
const design=(uri='file:///one/top.sv',text=rtl)=>diagramDesign(analyze(parseProject([{uri,text}]),uri,'top'));
const byName=(d,name)=>d.nodes.find(n=>n.name===name).id;
const key=(d,name)=>instanceEntries(d).find(e=>e.name===name).key;
test('portable layout round-trips across workspaces without source paths, routes or viewport',()=>{
 const a=design(),b=design('file:///other/renamed.sv'),l=emptyLayout(),u=byName(a,'u'),v=byName(a,'v'),hidden=byName(a,'unused');
 l.positions[hidden]={x:15,y:20};l.positions[u]={x:2,y:4};l.collapsed[sectionKey(u,'params')]=false;l.collapsed[sectionKey(v,'signals:bottom')]=true;
 l.masks[key(a,'unused')]=false;l.masks[key(a,'v')]=true;const net=signalEntries(a).find(e=>e.name==='b');assert.ok(net);l.masks[net.key]=true;l.viewport={x:2,y:3,zoom:1};
 const text=writeLayout(a,l,{[u]:{x:-3,y:7},[v]:{x:30,y:0}}),parsed=JSON.parse(text),result=readLayout(text,b);
 assert.equal(result.skipped,0);assert.equal(result.layout.viewport,undefined);assert.equal(parsed.layout.routes,undefined);assert.ok(!text.includes('file:///'));assert.ok(!text.includes(rtl));
 assert.deepEqual(result.layout.positions[u],{x:-3,y:7});assert.deepEqual(result.layout.positions[v],{x:30,y:0});assert.deepEqual(result.layout.positions[hidden],{x:15,y:20});assert.equal(result.layout.masks[key(b,'unused')],false);assert.equal(result.layout.masks[key(b,'v')],true);assert.equal(result.layout.masks[net.key],true);assert.equal(result.layout.collapsed[sectionKey(u,'params')],false);assert.equal(result.layout.collapsed[sectionKey(v,'signals:bottom')],true);
 assert.deepEqual(decodeSource({version:2,modules:{top:result.layout}}).modules.top,result.layout);
 assert.deepEqual(l.positions[u],{x:2,y:4});
});
test('automatic masking is not frozen by sharing; explicit Unmask remains stronger than defaults',()=>{
 const d=design(),l=emptyLayout(),unused=key(d,'unused'),defaults=automaticMaskKeys(d);assert.ok(defaults.has(unused));
 let r=readLayout(writeLayout(d,l,{}),d).layout;assert.equal(r.masks[unused],undefined);assert.equal(applyMaskDefaults(r,defaults).masks[unused],true);
 l.masks[unused]=false;r=readLayout(writeLayout(d,l,{}),d).layout;assert.equal(applyMaskDefaults(r,defaults).masks[unused],false);
});
test('changed RTL matches only surviving IDs and leaves new objects on defaults',()=>{
 const a=design(),b=design('file:///another/top.sv',rtl.replace('child v(b,clk);','child new_child(b,clk);')),l=emptyLayout(),u=byName(a,'u'),v=byName(a,'v');l.masks[key(a,'v')]=true;l.collapsed[sectionKey(v,'signals:right')]=true;
 const r=readLayout(writeLayout(a,l,{[u]:{x:1,y:2},[v]:{x:30,y:4}}),b);assert.equal(r.skipped,3);assert.equal(r.matched,1);assert.deepEqual(r.layout.positions[u],{x:1,y:2});assert.equal(r.layout.positions[byName(b,'new_child')],undefined);assert.equal(r.layout.masks[key(b,'new_child')],undefined);
});
test('wrong module, format, version, grid, invalid positions and oversized documents are rejected',()=>{
 const d=design(),u=byName(d,'u'),base=JSON.parse(writeLayout(d,emptyLayout(),{[u]:{x:1,y:2}}));
 for(const edit of [r=>r.module='other',r=>r.version=999,r=>r.grid=8,r=>r.format='other',r=>r.layout.positions[u].x=0.1,r=>r.layout.positions[u].y=100001,r=>r.layout.masks[key(d,'u')]='false',r=>delete r.layout.collapsed,r=>r.layout.positions=[]]){const r=structuredClone(base);edit(r);assert.throws(()=>readLayout(JSON.stringify(r),d));}
 assert.throws(()=>readLayout('not JSON',d));assert.throws(()=>readLayout(' '.repeat(layoutLimit+1),d));
});
test('unmatched and malicious object keys never enter imported state',()=>{
 const d=design(),r=JSON.parse(writeLayout(d,emptyLayout(),{[byName(d,'u')]:{x:1,y:2}}));r.layout.positions=JSON.parse('{"__proto__":{"x":0,"y":0}}');assert.throws(()=>readLayout(JSON.stringify(r),d),/No matching/);r.layout.positions[byName(d,'u')]={x:2,y:3};r.layout.masks['constructor']=true;const result=readLayout(JSON.stringify(r),d);assert.equal(result.skipped,2);assert.equal(Object.getPrototypeOf(result.layout.positions),null);assert.equal(result.layout.positions.__proto__,undefined);assert.equal(result.layout.masks.constructor,undefined);
});
