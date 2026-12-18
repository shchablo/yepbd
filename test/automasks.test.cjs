const {test}=require('node:test');
const assert=require('node:assert/strict');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,automaticMaskKeys,applyMaskDefaults,instanceEntries,signalEntries,visibleNodes,hiddenPorts,maskKey,isMasked,verificationDiagnostics}=require('../dist/host/display');
const {emptyLayout,cloneLayout,decodeSource,pruneLayout,WorkspaceLayouts}=require('../dist/host/layout');
const uri='file:///masks.sv';
const defs='interface bus; logic a; modport rx(input a); endinterface module leaf(input logic i, output logic o); endmodule module r(bus.rx p); endmodule ';
const analyzeText=text=>analyze(parseProject([{uri,text}]),uri,'top');
const design=text=>diagramDesign(analyzeText(defs+text));
const find=(entries,name)=>{const entry=entries.find(e=>e.name===name);assert.ok(entry,name);return entry.key;};
const instance=(d,name)=>find(instanceEntries(d),name),signal=(d,name)=>find(signalEntries(d),name);
const fixture='module top(input logic a); wire idle, lone; bus free_bus(); bus used_bus(); r r0(.p(used_bus)); r r1(); leaf isolated(); leaf single(.i(lone)); leaf connected(.i(a)); leaf literal(.i(1\'b0)); missing mystery(.i(foo[sel])); endmodule';
test('automatic masking hides isolated blocks, unused nets, dangling nets and open ports, not constants or explicit uncertain bindings',()=>{
 const d=design(fixture),defaults=automaticMaskKeys(d),l=applyMaskDefaults(emptyLayout(),defaults);
 for(const name of ['free_bus','r1','isolated','single'])assert.ok(isMasked(l,instance(d,name)),name);
 for(const name of ['used_bus','r0','connected','literal','mystery'])assert.ok(!isMasked(l,instance(d,name)),name);
 for(const name of ['idle','lone','free_bus','r1.p','isolated.i','isolated.o','connected.o'])assert.ok(isMasked(l,signal(d,name)),name);
 for(const name of ['a','used_bus','literal.i','mystery.i'])assert.ok(!isMasked(l,signal(d,name)),name);
 assert.ok(visibleNodes(d,l).some(n=>n.kind==='top'));
 assert.equal(instanceEntries(d).length,9);assert.ok(signalEntries(d).some(e=>e.name==='idle'));
});
test('unmask overrides auto mask even after serialization, pruning, refresh and undo',()=>{
 const d=design(fixture),defaults=automaticMaskKeys(d),l=emptyLayout(),i=instance(d,'isolated'),s=signal(d,'isolated.i'),before=cloneLayout(l);
 l.masks[i]=false;l.masks[s]=false;
 const restored=pruneLayout(decodeSource({version:2,modules:{top:cloneLayout(l)}}).modules.top,d);
 assert.deepEqual(Object.keys(restored.masks).sort(),[i,s].sort());assert.equal(restored.masks[i],false);assert.equal(restored.masks[s],false);
 const view=applyMaskDefaults(restored,defaults);assert.ok(!isMasked(view,i));assert.ok(!isMasked(view,s));assert.ok(visibleNodes(d,view).some(n=>n.name==='isolated'));
 const p=d.nodes.find(n=>n.name==='isolated').ports.find(p=>p.name==='i');assert.ok(!hiddenPorts(signalEntries(d),view).has(p.id));
 assert.ok(isMasked(applyMaskDefaults(before,defaults),i));assert.ok(isMasked(applyMaskDefaults(before,defaults),s));
 assert.equal(Object.keys(before.masks).length,0);
});
test('manual masks do not cascade and do not change semantic verification or graph',()=>{
 const raw=analyzeText(defs+fixture),d=diagramDesign(raw),original=JSON.stringify(raw),issues=verificationDiagnostics(raw),defaults=automaticMaskKeys(d),l=emptyLayout();
 l.masks[instance(d,'used_bus')]=true;l.masks[signal(d,'a')]=true;
 const view=applyMaskDefaults(l,defaults);assert.ok(!isMasked(view,instance(d,'r0')));assert.ok(!isMasked(view,instance(d,'connected')));assert.ok(!isMasked(view,signal(d,'used_bus')));
 assert.deepEqual(automaticMaskKeys(d),defaults);assert.deepEqual(verificationDiagnostics(raw),issues);assert.equal(JSON.stringify(raw),original);
 assert.equal(Object.keys(l.masks).length,2);
});
test('automatic defaults follow RTL edits, explicit unmask survives later disconnection',()=>{
 const old=design('module top(input logic a); leaf u(.i(a)); endmodule'),next=design('module top(input logic a); leaf u(); endmodule');
 const l=emptyLayout(),i=instance(old,'u');assert.equal(i,instance(next,'u'));
 assert.ok(!isMasked(applyMaskDefaults(l,automaticMaskKeys(old)),i));assert.ok(isMasked(applyMaskDefaults(l,automaticMaskKeys(next)),i));
 l.masks[i]=false;assert.ok(!isMasked(applyMaskDefaults(l,automaticMaskKeys(next)),i));
 l.masks[i]=true;assert.ok(isMasked(applyMaskDefaults(l,automaticMaskKeys(old)),i));
});
test('disjoint bus ranges do not count as a connection, but compatible ranges do',()=>{
 const d=design('module top; wire [1:0] x; leaf a(.o(x[0])); leaf b(.i(x[1])); endmodule');
 const defaults=automaticMaskKeys(d);assert.ok(defaults.has(signal(d,'x')));assert.ok(defaults.has(instance(d,'a')));assert.ok(defaults.has(instance(d,'b')));
 const e=design('module top; wire [1:0] x; leaf a(.o(x[0])); leaf b(.i(x[0])); endmodule');
 const connected=automaticMaskKeys(e);assert.ok(!connected.has(signal(e,'x')));assert.ok(!connected.has(instance(e,'a')));assert.ok(!connected.has(instance(e,'b')));
});
test('only explicit mask overrides survive workspace persistence, including false',async()=>{
 const d=design(fixture),i=instance(d,'isolated');let snapshot;const store=new WorkspaceLayouts(undefined,async value=>{snapshot=JSON.parse(JSON.stringify(value));},e=>{throw e;});
 const l=emptyLayout();store.get(uri).modules.top=l;l.masks[i]=false;
 const defaults=automaticMaskKeys(d);assert.ok(defaults.size>1);applyMaskDefaults(l,defaults);await store.persist(uri);
 const restored=new WorkspaceLayouts(snapshot,async()=>{},()=>{}).get(uri).modules.top;
 assert.deepEqual(Object.entries(restored.masks),[[i,false]]);assert.ok(!isMasked(applyMaskDefaults(restored,defaults),i));
});
test('undriven but shared nets stay visible and remain diagnosable after masking',()=>{
 const raw=analyzeText(defs+'module top; wire x; leaf a(.i(x)); leaf b(.i(x)); endmodule'),d=diagramDesign(raw),defaults=automaticMaskKeys(d),l=emptyLayout();
 const k=signal(d,'x');assert.ok(!defaults.has(k));assert.ok(!defaults.has(instance(d,'a')));assert.ok(!defaults.has(instance(d,'b')));
 const diagnostics=verificationDiagnostics(raw);assert.ok(diagnostics.some(e=>e.message.includes('top.x: Undriven')));
 l.masks[k]=true;assert.ok(isMasked(applyMaskDefaults(l,defaults),k));assert.deepEqual(verificationDiagnostics(raw),diagnostics);
});
