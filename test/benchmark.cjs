// Development benchmark; no VS Code or EDA installation required.
const {performance}=require('node:perf_hooks');
const {parseProject,analyze}=require('../dist/host/analyzer');
const uri='file:///benchmark.sv';
for(const count of [100,1000,5000]) {
  const text='module leaf(input logic [7:0] a); endmodule\nmodule top(input logic [7:0] a);\n'+Array.from({length:count},(_,i)=>`leaf u${i}(.a(a));`).join('\n')+'\nendmodule';
  const t=performance.now();const project=parseProject([{uri,text}]);const p=performance.now();const design=analyze(project,uri,'top');const end=performance.now();
  if(design.nodes.length!==count+1||design.nets[0].endpoints.length!==count+1||design.diagnostics.length)throw Error('Incorrect benchmark model');
  console.log(`${count} instances: parse ${(p-t).toFixed(1)} ms, connectivity ${(end-p).toFixed(1)} ms, ${text.length} UTF-16 units`);
}
// A shared clock-like net, with 10/50/100/250 consumers arranged in 5 columns.
const {GridRouter,pathClear}=require('../dist/host/geometry');
for(const count of [10,50,100,250]){
  const bodies=[{x:0,y:0,w:8,h:10},...Array.from({length:count},(_,i)=>({x:20+(i%5)*14,y:Math.floor(i/5)*12,w:8,h:6}))];
  const a={x:9,y:5,side:1},ends=bodies.slice(1).map(r=>({x:r.x-1,y:r.y+3,side:-1})),router=new GridRouter(bodies,[a,...ends]);
  const t=performance.now();let good=0;for(const b of ends){const p=router.route(a,b,'fanout');if(p){if(!pathClear(p,bodies))throw Error('Unsafe route');good++;}}
  console.log(`${count} branches: ${good} routed, ${(performance.now()-t).toFixed(1)} ms`);
}
