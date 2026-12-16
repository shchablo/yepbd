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
