const {test}=require('node:test');
const assert=require('node:assert/strict');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,visibleNodes,visiblePairs,portSide,maskKey,signalEntries,verificationDiagnostics}=require('../dist/host/display');
const {emptyLayout,cloneLayout,decodeSource}=require('../dist/host/layout');
const uri='file:///interfaces.sv';
const run=text=>analyze(parseProject([{uri,text}]),uri,'top');
const base='interface bus; logic a; logic b; logic c; modport rx(input a,b,c); modport tx(output a,b,c); endinterface module r(bus.rx p); endmodule module w(bus.tx p); endmodule module sink(input logic x); endmodule module src(output logic x); endmodule ';
const node=(d,name)=>d.nodes.find(n=>n.name===name);
const net=(d,name)=>d.nets.find(n=>n.name===name);
const port=(d,name,p)=>node(d,name).ports.find(x=>x.name===p);
const names=(d,n)=>n.endpoints.map(e=>d.nodes.find(x=>x.id===e.node).name).sort();
test('whole interface bindings form one neutral hyperedge per actual object, not type or formal name',()=>{
 const raw=run(base+'module top; bus a(); bus b(); r u(.p(a)); w v(.p(a)); r z(.p(b)); endmodule');
 const before=JSON.stringify(raw),d=diagramDesign(raw);
 assert.equal(JSON.stringify(raw),before);assert.equal(diagramDesign(d),d);assert.ok(verificationDiagnostics(raw).some(x=>x.message.includes('Undriven')));
 assert.deepEqual(names(d,net(d,'a')),['a','u','v']);assert.deepEqual(names(d,net(d,'b')),['b','z']);
 assert.equal(net(d,'a').kind,'interface');assert.equal(net(d,'a').uncertain,false);
 assert.ok(net(d,'a').endpoints.every(e=>e.role==='unknown'));
 assert.deepEqual(node(d,'u').ports.map(p=>[p.name,portSide(p)]),[['p','bottom']]);
 assert.ok(!d.nets.some(n=>n.name==='a.a'||n.name==='a.b'));
 assert.ok(raw.nets.some(n=>n.name==='a.a'&&n.endpoints.length===3));
});
test('explicit scalar accesses remain separate from the object edge; only used declaration members appear',()=>{
 const d=diagramDesign(run(base+'module top; bus a(); r u(.p(a)); sink s(.x(a.a)); src t(.x(a.b)); endmodule'));
 assert.deepEqual(node(d,'a').ports.map(p=>[p.name,portSide(p)]).sort(),[['a','right'],['a','bottom'],['b','left']].sort());
 assert.equal(portSide(port(d,'s','x')),'left');assert.equal(portSide(port(d,'t','x')),'right');
 assert.deepEqual(names(d,net(d,'a.a')),['a','s']);assert.deepEqual(names(d,net(d,'a.b')),['a','t']);
 assert.deepEqual(names(d,net(d,'a')),['a','u']);assert.equal(net(d,'a.c'),undefined);
 assert.equal(new Set(node(d,'a').ports.map(p=>p.id)).size,3);
});
test('conflicting explicit scalar directions are neutral; no invented direction from a modport',()=>{
 const d=diagramDesign(run(base+'module top; bus x(); r u(.p(x)); sink s(.x(x.a)); src t(.x(x.a)); endmodule'));
 assert.equal(portSide(port(d,'x','a')),'bottom');assert.deepEqual(names(d,net(d,'x.a')),['s','t','x']);
});
test('external interface port and open formal are shown as bottom whole objects',()=>{
 const d=diagramDesign(run(base+'module top(bus.rx ext); r u(.p(ext)); r v(); sink s(.x(ext.a)); endmodule'));
 assert.equal(portSide(port(d,'top','ext')),'bottom');assert.deepEqual(names(d,net(d,'ext')),['top','u']);
 assert.equal(port(d,'v','p').status,'open');assert.equal(portSide(port(d,'v','p')),'bottom');
 assert.deepEqual(names(d,net(d,'ext.a')),['s','top']);assert.equal(portSide(port(d,'top','ext.a')),'right');
});
test('static generated object instances stay distinct; unknown dynamic bindings never form an object edge',()=>{
 const raw=run(base+'module top(input logic sel); for(genvar i=0;i<2;i++) begin:g bus b(); r u(.p(b)); end r q(.p(g[sel].b)); endmodule');
 const d=diagramDesign(raw);
 assert.deepEqual(names(d,net(d,'g[0].b')),['g[0].b','g[0].u']);assert.deepEqual(names(d,net(d,'g[1].b')),['g[1].b','g[1].u']);
 assert.ok(!d.nets.some(n=>n.kind==='interface'&&n.endpoints.some(e=>e.node===node(d,'q').id)));assert.equal(port(d,'q','p').status,'unknown');assert.match(port(d,'q','p').reference,/sel/);
});
test('unresolved whole object bindings retain explicit shared identity and uncertainty',()=>{
 const d=diagramDesign(run('module top; missing b(); missing u(.vif(b)); missing v(.p(b)); missing s(.clk(b.clk)); endmodule'));
 assert.deepEqual(names(d,net(d,'b')),['b','u','v']);assert.equal(net(d,'b').uncertain,true);
 assert.equal(portSide(port(d,'u','vif')),'bottom');assert.deepEqual(names(d,net(d,'b.clk')),['b','s']);
 assert.ok(!d.nets.some(n=>n.kind==='reference'&&n.name==='b'));
});
test('masked instances remain inventoried and are reversible; visible peers retain the same hyperedge',()=>{
 const raw=run(base+'module top; bus b(); r u(.p(b)); w v(.p(b)); endmodule'),d=diagramDesign(raw),l=emptyLayout(),id=node(d,'b').id;
 l.masks[maskKey('instance',id)]=true;const restored=decodeSource({version:2,modules:{top:cloneLayout(l)}}).modules.top;
 const visible=new Set(visibleNodes(d,restored).map(n=>n.id));assert.ok(!visible.has(id));assert.equal(d.nodes.length,4);
 const pairs=visiblePairs(net(d,'b'),visible);assert.equal(pairs.length,1);assert.deepEqual(pairs[0].map(e=>d.nodes.find(n=>n.id===e.node).name).sort(),['u','v']);
 assert.ok(verificationDiagnostics(raw).every(x=>typeof x.message==='string'));assert.ok(signalEntries(d).some(e=>e.name==='b'));
 delete restored.masks[maskKey('instance',id)];assert.equal(visibleNodes(d,restored).length,4);
});
test('known modport selections do not create different interface identities',()=>{
 const d=diagramDesign(run(base+'module top; bus b(); r u(.p(b.rx)); w v(.p(b.tx)); endmodule'));
 assert.deepEqual(names(d,net(d,'b')),['b','u','v']);assert.ok(!d.nets.some(n=>n.kind==='interface'&&n.name.startsWith('b.')));
});
test('later typed nested object binding consolidates exact unresolved peer references, not sibling paths',()=>{
 const d=diagramDesign(run(base+'module top; missing b(); missing u(.p(b.nested[0])); r v(.p(b.nested[0])); missing z(.p(b.nested[1])); endmodule'));
 assert.deepEqual(names(d,net(d,'b.nested[0]')),['b','u','v']);assert.equal(net(d,'b.nested[0]').kind,'interface');
 assert.ok(!net(d,'b.nested[0]').endpoints.some(e=>e.node===node(d,'z').id));
});
test('unresolved ordinary signal naming hints may place a tap visually, never confirm direction',()=>{
 const raw=run('module top; missing b(); missing u(.vif(b)); missing s(.clk(b.clk)); endmodule');
 const d=diagramDesign(raw);assert.equal(portSide(port(d,'b','clk')),'right');assert.equal(port(d,'b','clk').direction,'unknown');assert.equal(net(d,'b.clk').uncertain,true);
});
test('masking an interface object net never masks explicit scalar member taps',()=>{
 const d=diagramDesign(run(base+'module top; bus b(); r u(.p(b)); sink s(.x(b.a)); endmodule'));
 const {hiddenPorts}=require('../dist/host/display'),l=emptyLayout(),whole=net(d,'b'),scalar=net(d,'b.a');
 l.masks[maskKey('net',whole.id)]=true;const hidden=hiddenPorts(signalEntries(d),l);
 assert.ok(whole.endpoints.every(e=>hidden.has(e.port)));assert.ok(scalar.endpoints.every(e=>!hidden.has(e.port)));
});
test('incompatible interface type is an explicit uncertain object binding, not verified connectivity',()=>{
 const d=diagramDesign(run(base+'interface different; logic a; endinterface module top; different b(); r u(.p(b)); endmodule'));
 assert.equal(net(d,'b').uncertain,true);assert.ok(net(d,'b').endpoints.every(e=>e.role==='unknown'));assert.equal(portSide(port(d,'u','p')),'bottom');
});
