const {test}=require('node:test'),assert=require('node:assert/strict');
const {SourceIndex,analyze}=require('../dist/host/analyzer');
const {GridRouter}=require('../dist/host/geometry');
const sources=[
 {uri:'top.sv',text:'module top(input logic a); mid m(.a(a)); endmodule'},
 {uri:'leaf.v',text:'module leaf(input logic a); endmodule'},
 {uri:'mid.svh',text:'module mid(input logic a); leaf u(.a(a)); endmodule'},
 {uri:'unused.sv',text:'module unused; unknown x(); endmodule'}];
const link=(index,list=sources,primary=new Set(),macros={})=>index.link(list,macros,primary,'top.sv','top');
test('dependency closure reaches a third file and reuses unchanged units',()=>{
 const index=new SourceIndex(),r=link(index);assert.deepEqual([...r.used],['top.sv','mid.svh','leaf.v']);assert.equal(r.missing.size,0);
 assert.equal(analyze(r.project,'top.sv','top').nets[0].endpoints.length,2);
 link(index);assert.equal(index.parses,4);
 const changed=sources.map(s=>s.uri==='mid.svh'?{...s,text:s.text.replace('leaf','absent')}:s);
 assert.deepEqual([...link(index,changed).missing],['absent']);assert.equal(index.parses,5);
 link(index,changed,new Set(),{X:'1'});assert.equal(index.parses,9);
});
test('cycles terminate, duplicate candidates are ambiguous, configured definitions win',()=>{
 const index=new SourceIndex(),cycle=sources.map(s=>s.uri==='leaf.v'?{...s,text:'module leaf; mid m(); endmodule'}:s);
 assert.equal(link(index,cycle).used.size,3);
 const dup=[...sources,{...sources[2],uri:'other.sv'}];
 const r=link(index,dup);assert.ok(analyze(r.project,'top.sv','top').nodes[1].unresolved);
 const preferred=link(index,dup,new Set(['mid.svh']));assert.equal(preferred.project.definitions.get('mid').length,1);assert.ok(preferred.used.has('leaf.v'));
 assert.deepEqual([...link(index,[sources[0]]).missing],['mid']);
});
test('physical crossing counter counts straight intersections once, not repeated trunks',()=>{
 const r=new GridRouter([]);r.between({x:0,y:0},{x:8,y:0},'a');r.between({x:4,y:-3},{x:4,y:3},'b');assert.equal(r.crossings(),1);
 r.between({x:0,y:0},{x:8,y:0},'a');assert.equal(r.crossings(),1);
});
test('1000-file dependency chain converges and a one-file edit reparses only that file',()=>{
 const n=1000,units=Array.from({length:n},(_,i)=>({uri:i+'.sv',text:'module m'+i+'; '+(i<n-1?'m'+(i+1)+' u();':'')+' endmodule'}));
 const index=new SourceIndex(),run=()=>index.link(units,{},new Set(),'0.sv','m0');
 assert.equal(run().used.size,n);assert.equal(run().missing.size,0);assert.equal(index.parses,n);
 units[500].text+=' ';assert.equal(run().used.size,n);assert.equal(index.parses,n+1);
});
