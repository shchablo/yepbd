const {test}=require('node:test');
const assert=require('node:assert/strict');
const {flowRanks,minimumLayerOrder,automaticPositions,overlaps}=require('../dist/host/geometry');
const {inferVirtualSides,visiblePairs,diagramDesign,revealTarget,maskKey}=require('../dist/host/display');
const {parseProject,analyze,moduleAt}=require('../dist/host/analyzer');
const {emptyLayout}=require('../dist/host/layout');
const uri='file:///invariants.sv';
const run=text=>analyze(parseProject([{uri,text}]),uri,'top');
const node=(d,name)=>d.nodes.find(n=>n.name===name);
function rng(seed){return n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;};}

test('SCC condensation ranks agree with independent transitive closure and longest-path relaxation',()=>{
 const rand=rng(431);
 for(let t=0;t<150;t++){
  const n=1+rand(18),ids=Array.from({length:n},(_,i)=>String(i)),next=new Map(ids.map(id=>[id,new Set()]));
  const reach=ids.map((_,i)=>ids.map((_,j)=>i===j));
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(rand(5)===0){next.get(ids[i]).add(ids[j]);reach[i][j]=true;}
  for(let k=0;k<n;k++)for(let i=0;i<n;i++)for(let j=0;j<n;j++)reach[i][j]||=reach[i][k]&&reach[k][j];
  const comp=ids.map((_,i)=>ids.findIndex((_,j)=>reach[i][j]&&reach[j][i]));
  const expected=new Array(n).fill(0);
  for(let step=0;step<n;step++)for(let i=0;i<n;i++)for(const v of next.get(ids[i]))if(comp[i]!==comp[+v])expected[comp[+v]]=Math.max(expected[comp[+v]],expected[comp[i]]+1);
  const ranks=flowRanks(ids,next,100);
  assert.deepEqual(ids.map(id=>ranks.get(id)),comp.map(c=>expected[c]));
 }
});
test('SCC ranking uses an iterative traversal on long chains and preserves the visual rank cap',()=>{
 const ids=Array.from({length:20000},(_,i)=>String(i)),next=new Map(ids.slice(0,-1).map((id,i)=>[id,new Set([ids[i+1]])]));
 const r=flowRanks(ids,next);assert.equal(r.size,ids.length);assert.equal(r.get('0'),0);assert.equal(r.get('19999'),30);
 next.set(ids.at(-1),new Set([ids[0]]));assert.ok([...flowRanks(ids,next).values()].every(r=>r===0));
});
test('bounded exact layer ordering equals exhaustive permutation search',()=>{
 const rand=rng(9823);
 for(let trial=0;trial<80;trial++){
  const n=1+rand(7),cost=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?0:rand(20)));
  const score=order=>order.reduce((sum,v,i)=>sum+order.slice(0,i).reduce((a,u)=>a+cost[u][v],0),0);
  let best=Infinity;const visit=(order,left)=>{if(!left.length){best=Math.min(best,score(order));return;}for(const v of left)visit([...order,v],left.filter(u=>u!==v));};
  visit([],Array.from({length:n},(_,i)=>i));const result=minimumLayerOrder(cost);assert.equal(new Set(result).size,n);assert.equal(score(result),best);
 }
 assert.deepEqual(minimumLayerOrder([]),[]);assert.throws(()=>minimumLayerOrder(Array.from({length:11},()=>[])));
});
test('all overlapping endpoints of each individual bit stay connected in the interval forest',()=>{
 const rand=rng(117);
 for(let trial=0;trial<200;trial++){
  const es=Array.from({length:2+rand(30)},(_,i)=>{const a=rand(16)-8;return {node:`n${i}`,port:`p${i}`,role:i%3===0?'driver':'consumer',range:rand(9)===0?undefined:[a,a+rand(8)]};});
  const pairs=visiblePairs({endpoints:es},new Set(es.map(e=>e.node)));
  for(let bit=-8;bit<=15;bit++){
   const contains=e=>!e.range||e.range[0]<=bit&&bit<=e.range[1];const active=es.filter(contains);if(active.length<2)continue;
   const seen=new Set([active[0].port]);let changed=true;while(changed){changed=false;for(const [a,b] of pairs)if(contains(a)&&contains(b)&&(seen.has(a.port)||seen.has(b.port))&&(!seen.has(a.port)||!seen.has(b.port))){seen.add(a.port);seen.add(b.port);changed=true;}}
   assert.equal(seen.size,active.length);
  }
 }
});
test('range-sensitive direction evidence matches brute force, including whole nets and inout',()=>{
 const rand=rng(77);
 for(let t=0;t<250;t++){
  const directions=['input','output','unknown','inout'];const nodes=Array.from({length:3+rand(40)},(_,i)=>({id:String(i),ports:[{id:String(i),name:'ambiguous',direction:directions[rand(4)]}]}));
  const endpoints=nodes.map(n=>{const a=rand(24)-12;return {node:n.id,port:n.id,role:{input:'consumer',output:'driver',inout:'both',unknown:'unknown'}[n.ports[0].direction],range:rand(7)===0?undefined:[a,a+rand(4)]};});
  inferVirtualSides(nodes,[{endpoints}]);
  for(const n of nodes){const p=n.ports[0];if(p.direction!=='unknown')continue;const e=endpoints[+n.id];const peers=endpoints.filter(q=>q.port!==e.port&&(!q.range||!e.range||q.range[0]<=e.range[1]&&e.range[0]<=q.range[1]));const a=peers.some(q=>['driver','both'].includes(q.role)),b=peers.some(q=>['consumer','both'].includes(q.role));assert.equal(p.displaySide,a===b?'bottom':a?'left':'right');}
 }
});
test('disjoint bus slices cannot supply misleading direction evidence',()=>{
 const d=run('module src(output logic a); endmodule module sink(input logic a); endmodule module top; wire [3:0] bus; src s(bus[0]); sink t(bus[3]); missing u(.value(bus[0])),v(.value(bus[3])),w(.value(bus[1])); endmodule');
 assert.deepEqual(['u','v','w'].map(n=>node(d,n).ports[0].displaySide),['left','right','bottom']);assert.ok(['u','v','w'].every(n=>node(d,n).ports[0].direction==='unknown'));
});
test('reversed packed selections never become confirmed, valid ascending and descending selections remain connected',()=>{
 const d=run('module sink(input logic [3:0] a); endmodule module top; wire [7:0] x; wire [0:7] y; sink a(x[3:0]),b(x[0:3]),c(y[0:3]),d(y[3:0]),e(x[0+:4]); endmodule');
 for(const name of ['a','c','e'])assert.equal(node(d,name).ports[0].status,'connected');
 for(const name of ['b','d'])assert.equal(node(d,name).ports[0].status,'unknown');assert.ok(d.diagnostics.some(x=>x.message.includes('reversed')));
});
const iface='interface bus; logic [3:0] a; modport rx(input a); modport tx(output a); endinterface module reader(bus.rx p); endmodule ';
test('known scalar interface fields and invalid array indices cannot become whole-object identities',()=>{
 const d=diagramDesign(run(iface+'module top; bus b(); bus arr[1:3](); reader a(.p(b.a[0])),c(.p(b.fake)),e(.p(b[0])),f(.p(arr[0])),g(.p(arr[1])),h(.p(arr[1])); endmodule'));
 for(const name of ['a','c','e','f']){const n=node(d,name);assert.ok(!d.nets.some(x=>x.kind==='interface'&&x.endpoints.some(e=>e.node===n.id)));assert.equal(n.ports[0].status,'unknown');assert.ok(n.ports[0].reference);}
 const arr=d.nets.find(n=>n.kind==='interface'&&n.name==='arr[1]');assert.ok(arr&&arr.uncertain);assert.equal(arr.endpoints.length,3);
});
test('explicit compatible modport resolves members; conflicting view stays uncertain',()=>{
 const good=run(iface+'module top; bus b(); reader a(.p(b.rx)); endmodule');assert.equal(good.incomplete,false);assert.equal(node(good,'a').ports[0].status,'connected');assert.ok(good.nets.find(n=>n.name==='b.a').endpoints.some(e=>e.node===node(good,'a').id&&e.role==='consumer'));assert.equal(diagramDesign(good).nets.find(n=>n.name==='b').uncertain,false);
 const bad=run(iface+'module top; bus b(); reader a(.p(b.tx)); endmodule');assert.equal(bad.incomplete,true);assert.equal(node(bad,'a').ports[0].status,'unknown');assert.equal(diagramDesign(bad).nets.find(n=>n.name==='b').uncertain,true);
});
test('source cursor selects the unique binding, not its enclosing instance or following character',()=>{
 const text='// 😀\nmodule c(input logic a); endmodule\nmodule top; wire x; c u(.a(x)); endmodule';const d=run(text),u=node(d,'u'),x=d.nets.find(n=>n.name==='x');
 assert.deepEqual(revealTarget(d,uri,text.indexOf('.a(x)')+3),{signal:maskKey('net',x.id)});assert.deepEqual(revealTarget(d,uri,text.indexOf('u(')),{node:u.id});assert.equal(revealTarget(d,uri,u.location.end),undefined);assert.equal(revealTarget(d,'file:///other.sv',u.location.start),undefined);
});
test('ambiguous wildcard and generated binding spans reveal instances, not arbitrary nets',()=>{
 const text='module c(input logic a,b); endmodule module top; wire a,b; c u(.*); for(genvar i=0;i<2;i++) begin:g wire x; c v(.a(x),.b(b)); end endmodule';const d=run(text);
 assert.deepEqual(revealTarget(d,uri,text.indexOf('.*')),{node:node(d,'u').id});assert.deepEqual(revealTarget(d,uri,text.indexOf('.a(x)')+3),{nodes:['g[0].v','g[1].v'].map(n=>node(d,n).id)});
});
test('module selection uses source spans and refuses duplicate names within one file',()=>{
 const text='module one; endmodule\n\nmodule top; endmodule';const p=parseProject([{uri,text}]);assert.equal(moduleAt(p,uri,text.indexOf('one')),'one');assert.equal(moduleAt(p,uri,text.indexOf('top')),'top');assert.equal(moduleAt(p,uri,text.indexOf('\n')),undefined);
 const duplicate='module top; endmodule module top; endmodule';const q=parseProject([{uri,text:duplicate}]);assert.equal(moduleAt(q,uri,8),undefined);assert.equal(analyze(q,uri,'top').reliable,false);
});

test('exact layer order breaks crossing ties by minimum weighted same-layer edge span',()=>{
 const rand=rng(654);
 for(let t=0;t<45;t++){
  const n=2+rand(6),cost=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?0:rand(3))),weights=Array.from({length:n},()=>new Array(n).fill(0));
  for(let i=0;i<n;i++)for(let j=0;j<i;j++)weights[i][j]=weights[j][i]=rand(4);
  const score=order=>{let c=0,s=0;for(let i=0;i<n;i++)for(let j=0;j<i;j++){c+=cost[order[j]][order[i]];s+=weights[order[j]][order[i]]*(i-j);}return [c,s];};
  const less=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1];let best=[Infinity,Infinity];const visit=(order,left)=>{if(!left.length){const v=score(order);if(less(v,best))best=v;return;}for(const v of left)visit([...order,v],left.filter(u=>u!==v));};visit([],Array.from({length:n},(_,i)=>i));assert.deepEqual(score(minimumLayerOrder(cost,weights)),best);
 }
});
test('integer median alignment attains the exhaustive minimum L1 center distance',()=>{
 const {medianShift}=require('../dist/host/geometry'),rand=rng(1234);for(let t=0;t<200;t++){const offsets=Array.from({length:rand(40)},()=>rand(81)-40),score=d=>offsets.reduce((sum,o)=>sum+Math.abs(2*d-o),0);let best=Infinity;for(let d=-25;d<=25;d++)best=Math.min(best,score(d));assert.equal(score(medianShift(offsets)),best);}
});
test('UTF-16 line index handles LF, CRLF, CR, empty lines, surrogate pairs and exact EOF',()=>{
 const {sourcePositionIndex}=require('../dist/host/lexer');const text='a😀\r\n\r\nβ\rZ\n';const pos=sourcePositionIndex(text);assert.deepEqual(Array.from({length:text.length+1},(_,i)=>pos(i)),[{line:0,character:0},{line:0,character:1},{line:0,character:2},{line:0,character:3},{line:0,character:3},{line:1,character:0},{line:1,character:0},{line:2,character:0},{line:2,character:1},{line:3,character:0},{line:3,character:1},{line:4,character:0}]);assert.throws(()=>pos(-1));assert.throws(()=>pos(text.length+1));assert.deepEqual(sourcePositionIndex('')(0),{line:0,character:0});
});

test('neutral same-layer interface connections are grouped without inventing directed flow',()=>{
 const raw=run('module top; missing b(); missing c(); missing u(.p(b)); missing v(.p(c)); endmodule'),d=diagramDesign(raw),nodes=d.nodes.filter(n=>n.kind==='instance'),sizes=new Map(nodes.map(n=>[n.id,{w:8,h:6}]));const pos=automaticPositions(d,nodes,emptyLayout(),sizes),y=name=>pos.get(node(d,name).id).y;
 assert.equal(new Set(nodes.map(n=>pos.get(n.id).x)).size,1);assert.equal(Math.abs(y('b')-y('u'))+Math.abs(y('c')-y('v')),20);const rects=nodes.map(n=>({...pos.get(n.id),...sizes.get(n.id)}));assert.ok(rects.every((r,i)=>rects.slice(i+1).every(q=>!overlaps(r,q,4))));
});
test('an external restricted interface cannot silently switch to a different modport',()=>{
 const d=run(iface+'module writer(bus.tx p); endmodule module top(bus.rx ext); writer u(.p(ext.tx)); endmodule');assert.equal(d.incomplete,true);assert.equal(node(d,'u').ports[0].status,'unknown');assert.equal(diagramDesign(d).nets.find(n=>n.name==='ext').uncertain,true);
});

test('segment sweep preserves unit edges and junction degree on overlapping and reversed runs',()=>{
 const {mergeSegments}=require('../dist/host/geometry'),rand=rng(2191);
 function reference(paths){
  const adj=new Map(),edges=new Set();
  for(const path of paths)for(let i=1;i<path.length;i++){
   let {x,y}=path[i-1];const b=path[i];
   while(x!==b.x||y!==b.y){
    const u=[x,y].join();x+=Math.sign(b.x-x);y+=Math.sign(b.y-y);const v=[x,y].join();
    edges.add([u,v].sort().join('|'));
    for(const [a,b] of [[u,v],[v,u]]){if(!adj.has(a))adj.set(a,new Set());adj.get(a).add(b);}
   }
  }
  return {edges,junctions:[...adj].filter(([,links])=>links.size>=3).map(([k])=>k).sort()};
 }
 for(let t=0;t<200;t++){
  const paths=Array.from({length:rand(42)},()=>{
   const x=rand(17)-8,y=rand(17)-8,z=rand(17)-8;
   return [{x,y},rand(2)?{x:z,y}:{x,y:z}];
  });
  const expected=reference(paths),{segments,junctions}=mergeSegments(paths);
  assert.deepEqual(reference(segments.map(({a,b})=>[a,b])).edges,expected.edges);
  assert.deepEqual(junctions.map(p=>[p.x,p.y].join()).sort(),expected.junctions);
 }
});
test('segment union cost is independent of empty grid distance',()=>{
 const {mergeSegments}=require('../dist/host/geometry'),p=(x,y)=>({x,y});
 const result=mergeSegments([[p(-1e9,0),p(1e9,0)],[p(0,0),p(0,1e9)],[p(0,0),p(-1e9,0)]]);
 assert.equal(result.segments.length,2);assert.deepEqual(result.junctions,[p(0,0)]);
});
test('A* lower bound is consistent for all local axis transitions including constrained terminal bends',()=>{
 const {routeBound}=require('../dist/host/geometry'),goal={x:0,y:0};
 for(const step of [1,4])for(let dir=0;dir<=4;dir++)for(let end=0;end<=4;end++)
 for(let x=-3;x<=3;x++)for(let y=-3;y<=3;y++){
  const h=routeBound({x,y},goal,dir,end,step);
  if(!x&&!y)assert.equal(h,0);
  for(const [d,[dx,dy]] of [[1,0],[0,1],[-1,0],[0,-1]].entries()){
   const q={x:x+dx,y:y+dy};
   const cost=step+(dir<4&&dir%2!==d%2?8:0)+(!q.x&&!q.y&&end<4&&d%2!==end%2?8:0);
   assert.ok(h<=cost+routeBound(q,goal,d,end,step));
  }
 }
});

test('adjacent inversion deltas improve large layers with shared endpoints',()=>{
 const nodes=Array.from({length:24},(_,i)=>({id:String(i),ports:[],kind:'instance'}));
 const sizes=new Map(nodes.map(n=>[n.id,{w:8,h:6}]));
 const edges=Array.from({length:12},(_,i)=>[i,12+i]);
 for(let i=0;i<12;i++)edges.push([i,12+(i*5+3)%12],[i,12+(i*7+4)%12]);
 const nets=edges.map(([a,b],i)=>({id:String(i),endpoints:[{node:String(a),role:'driver',port:'a'+i},{node:String(b),role:'sink',port:'b'+i}]}));
 const pos=automaticPositions({nets},nodes,{masks:{}},sizes);
 const y=i=>pos.get(String(i)).y;
 let crossings=0;
 for(const [a,b] of edges)for(const [c,d] of edges)if(y(a)<y(c)&&y(b)>y(d))crossings++;
 assert.ok(crossings<116, "improve the 2.0 ordering on a pair of 12-node layers");
});
