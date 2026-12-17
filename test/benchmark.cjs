// Reproducible, offline development benchmark. Medians of five measured runs
// after one warm-up; model and route correctness checked outside the timer.
const {performance}=require('node:perf_hooks');
const {parseProject,analyze}=require('../dist/host/analyzer');
const {visiblePairs,inferVirtualSides}=require('../dist/host/display');
const {GridRouter,pathClear}=require('../dist/host/geometry');
const uri='file:///benchmark.sv';
function measure(label,setup,run,check){const times=[];for(let i=0;i<6;i++){const input=setup(),start=performance.now(),result=run(input),elapsed=performance.now()-start;check(result,input);if(i)times.push(elapsed);}times.sort((a,b)=>a-b);console.log(`${label}: ${times[2].toFixed(2)} ms (median; ${times[0].toFixed(2)}–${times[4].toFixed(2)})`);}
for(const count of [100,1000,5000]){
 const text='module leaf(input logic [7:0] a); endmodule\nmodule top(input logic [7:0] a);\n'+Array.from({length:count},(_,i)=>`leaf u${i}(.a(a));`).join('\n')+'\nendmodule';
 measure(`parse ${count} instances`,()=>[{uri,text}],parseProject,p=>{if(!p.definitions.has('top'))throw Error('Missing module');});
 measure(`connectivity ${count} instances`,()=>parseProject([{uri,text}]),p=>analyze(p,uri,'top'),d=>{if(d.nodes.length!==count+1||d.nets[0].endpoints.length!==count+1||d.diagnostics.length)throw Error('Incorrect model');});
}
for(const count of [1000,10000]){
 const endpoints=Array.from({length:count},(_,i)=>({node:String(i),port:String(i),role:'consumer',range:[2*i,2*i]}));
 measure(`${count} disjoint slices`,()=>[{endpoints},new Set(endpoints.map(e=>e.node))],([n,ids])=>visiblePairs(n,ids),p=>{if(p.length)throw Error('False connections');});
}
for(const count of [1000,5000]){
 measure(`${count} unknown directions`,()=>{const nodes=Array.from({length:count+1},(_,i)=>({id:String(i),ports:[{id:String(i),name:'ambiguous',direction:i===0?'output':'unknown'}]}));return {nodes,nets:[{endpoints:nodes.map((n,i)=>({node:n.id,port:n.id,role:i===0?'driver':'unknown'}))}]};},({nodes,nets})=>inferVirtualSides(nodes,nets),(_,input)=>{if(!input.nodes.slice(1).every(n=>n.ports[0].direction==='unknown'&&n.ports[0].displaySide==='left'))throw Error('Incorrect direction projection');});
}
for(const count of [10,50,100,250]){
 const bodies=[{x:0,y:0,w:8,h:10},...Array.from({length:count},(_,i)=>({x:20+(i%5)*14,y:Math.floor(i/5)*12,w:8,h:6}))];
 const a={x:9,y:5,side:1},ends=bodies.slice(1).map(r=>({x:r.x-1,y:r.y+3,side:-1}));
 measure(`route ${count} fan-out branches`,()=>new GridRouter(bodies,[a,...ends]),router=>ends.map(b=>router.route(a,b,'fanout')),paths=>{if(!paths.every(p=>p&&pathClear(p,bodies)))throw Error('Missing or unsafe route');});
}
