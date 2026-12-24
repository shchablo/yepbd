// Run after npm run build. A small in-memory VS Code workspace exercises the host resolver.
const assert=require('node:assert/strict'),Module=require('node:module');
const file=fsPath=>({fsPath,scheme:'file',toString:()=>fsPath});
const folder={uri:file('/rtl')},files=new Map([['/rtl/a.sv','module a; b u(); endmodule'],['/rtl/b.v','module b; c u(); endmodule'],['/rtl/c.svh','module c; endmodule']]);
let finds=0,reads=0;
const workspace={isTrusted:true,getWorkspaceFolder:()=>folder,getConfiguration:()=>({get:(k,d)=>d}),textDocuments:[],
 findFiles:async()=>{finds++;return [...files.keys()].map(file);},
 fs:{stat:async()=>({size:100}),readFile:async u=>{reads++;return Buffer.from(files.get(u.fsPath));}}};
const load=Module._load;
Module._load=function(k,...args){if(k==='vscode')return {workspace,Uri:{file},RelativePattern:class{}};return load.call(this,k,...args);};
const {resolve}=require('../dist/host/resolver'),{SourceIndex}=require('../dist/host/analyzer');Module._load=load;
(async()=>{
 const doc={uri:file('/rtl/a.sv'),getText:()=>files.get('/rtl/a.sv'),version:1},index=new SourceIndex();
 const probe=c=>index.link(c.sources,c.macros,c.primary,doc.uri.toString(),'a',true).missing.size>0;
 const r=await resolve(doc,probe);assert.equal(r.sources.length,3);assert.equal(finds,1);assert.equal(reads,2);assert.equal(probe(r),false);
 doc.getText=()=> 'module a; endmodule';const local=await resolve(doc,probe);assert.equal(local.sources.length,1);assert.equal(finds,1);
 workspace.isTrusted=false;const restricted=await resolve(doc,()=>true);assert.equal(restricted.sources.length,1);assert.equal(finds,1);
 console.log('PASS local, transitive workspace fallback, unsaved buffer, untrusted workspace');
})().catch(e=>{console.error(e);process.exitCode=1;});
