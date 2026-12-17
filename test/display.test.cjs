const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {signalEntries,instanceEntries,hiddenPorts,maskKey,isMasked,portSide,visiblePairs}=require('../dist/host/display');
const {emptyLayout,decodeSource,importLegacy,pruneLayout,sectionKey}=require('../dist/host/layout');
const uri='file:///test.sv';
const run=(text,mod='top')=>analyze(parseProject([{uri,text}]),uri,mod);
const example=()=>run(fs.readFileSync('examples/design.sv','utf8'));
test('all supported nets including resolved, unused, open ports and constants are inventoried',()=>{
 const d=example(), entries=signalEntries(d);
 assert.equal(entries.filter(e=>e.key===maskKey('net',d.nets.find(n=>n.name==='shared_data').id)).length,1);
 assert.ok(entries.some(e=>e.name==='shared_data'&&e.detail.includes('Resolved')));
 assert.ok(entries.some(e=>e.name==='unused_signal'&&e.detail.includes('Undriven')));
 assert.ok(entries.some(e=>e.name.startsWith('u_monitor.')&&e.detail.includes('Open port')));
 const c=run('module c(input logic a); endmodule module top; c u(1\'b1); endmodule');
 assert.ok(signalEntries(c).some(e=>e.name==='u.a'&&e.detail.includes('Constant')));
 assert.equal(new Set(entries.map(e=>e.key)).size,entries.length);
});
test('connected interface members are grouped by actual interface instance',()=>{
 const e=signalEntries(example());
 assert.ok(e.some(s=>s.name==='stream.data'&&s.group==='stream'));
 assert.ok(e.some(s=>s.name==='stream.valid'&&s.group==='stream'));
});
test('unresolved object member references are grouped without inventing directions',()=>{
 const d=run('module top; missing obj(); child u(.a(obj.clk_vif[0].clk),.b(obj.rst)); endmodule');
 const e=signalEntries(d);
 assert.ok(e.some(s=>s.name==='obj.clk_vif[0].clk'&&s.group==='obj'&&s.detail.includes('unverified')));
 assert.ok(e.some(s=>s.name==='obj.rst'&&s.group==='obj'));
 assert.deepEqual(instanceEntries(d).map(s=>s.name),['obj','u']);
});
test('signal masking stays visual and reversible',()=>{
 const d=example(), original=JSON.stringify(d), layout=emptyLayout(), sig=signalEntries(d).find(e=>e.name==='shared_data');
 assert.equal(hiddenPorts(signalEntries(d),layout).size,0);
 layout.masks[sig.key]=true;
 assert.equal(isMasked(layout,sig.key),true);
 assert.ok(sig.ports.every(p=>hiddenPorts(signalEntries(d),layout).has(p)));
 delete layout.masks[sig.key];
 assert.equal(hiddenPorts(signalEntries(d),layout).size,0);
 assert.equal(JSON.stringify(d),original);
});
test('a shared port remains visible if one of its connections is unmasked',()=>{
 const l=emptyLayout();l.masks.a=true;
 const entries=[{key:'a',ports:['p','q']},{key:'b',ports:['p']}];
 assert.deepEqual([...hiddenPorts(entries,l)],['q']);l.masks.b=true;
 assert.deepEqual([...hiddenPorts(entries,l)].sort(),['p','q']);
});
test('instance navigation targets the actual declaration, including parameter overrides and updated source offsets',()=>{
 const text='module c #(parameter W=1)(); endmodule\nmodule top;\n  c #(.W(2))\n    actual ();\nendmodule';
 for (const prefix of ['', '// inserted comment\n\n']) {
  const entry=instanceEntries(run(prefix+text)).find(e=>e.name==='actual');
  assert.equal((prefix+text).slice(entry.location.start,entry.location.end),'c #(.W(2))\n    actual ()');
  assert.equal(entry.location.start,(prefix+text).indexOf('c #(.W(2))'));
 }
});


test('known directions are not overwritten and unknown references use display hints only',()=>{
 const d=run('interface sig_if #(parameter IDX=1); logic clk; logic trigger; endinterface module counter(input logic clk); endmodule module top; sig_if #(.IDX(0)) sig(); counter c(.clk(sig.clk)); assign sig.trigger = 1; endmodule');
 const sig=d.nodes.find(n=>n.name==='sig'),c=d.nodes.find(n=>n.name==='c');
 assert.ok(sig.ports.every(p=>p.direction==='unknown'));
 assert.equal(portSide(sig.ports.find(p=>p.name==='clk')),'right');
 assert.equal(portSide(sig.ports.find(p=>p.name==='trigger')),'left');
 assert.equal(portSide(c.ports[0]),'left');
 assert.equal(sig.parameters[0].value,'0');
 assert.equal(d.nets.filter(n=>n.kind==='reference').length,0);
 const clk=d.nets.find(n=>n.name==='sig.clk');assert.equal(visiblePairs(clk,new Set(d.nodes.map(n=>n.id))).length,1);
});
test('parameters include effective overrides, defaults and localparams; unsupported expressions retain source text',()=>{
 const d=run('module c #(parameter W=4, parameter MODE=1)(input logic [W-1:0] a); localparam DOUBLE=W*2; endmodule module top #(parameter T=8); c #(.W(T),.MODE(pkg::VALUE)) u(); unknown #(.IDX(0)) m(); endmodule');
 const get=n=>d.nodes.find(x=>x.name===n).parameters.map(p=>[p.name,p.value]);
 assert.deepEqual(get('top'),[['T','8']]);assert.deepEqual(get('u'),[['W','8'],['MODE','pkg::VALUE'],['DOUBLE','16']]);assert.deepEqual(get('m'),[['IDX','0']]);
});
test('old instance masks are ignored and removed on migration, while section state persists',()=>{
 const d=example(),l=emptyLayout(),n=d.nodes.find(x=>x.kind==='instance'),key=maskKey('instance',n.id);l.masks[key]=true;l.collapsed[sectionKey(n.id,'params')]=false;l.collapsed[sectionKey(n.id,'signals:left')]=true;
 assert.equal(isMasked(l,key),false);
 const m=importLegacy(JSON.stringify({version:1,modules:{top:l}}));assert.equal(m.modules.top.masks[key],undefined);
 const restored=decodeSource({version:2,modules:{top:l}});assert.equal(restored.modules.top.masks[key],undefined);assert.equal(pruneLayout(l,d).masks[key],undefined);assert.equal(pruneLayout(l,d).collapsed[sectionKey(n.id,'params')],false);assert.equal(pruneLayout(l,d).collapsed[sectionKey(n.id,'signals:left')],true);
});
test('actual interface parameter values determine flattened member widths',()=>{
 const d=run('interface bus #(parameter W=4); logic [W-1:0] data; modport rx(input data); endinterface module c(bus.rx p); endmodule module top; bus #(.W(8)) b(); c u(.p(b)); endmodule');
 const u=d.nodes.find(n=>n.name==='u');assert.deepEqual(u.ports.map(p=>[p.name,p.width,p.direction]),[['p.data',8,'input']]);assert.equal(d.nets.find(n=>n.name==='b.data').width,8);assert.ok(!d.nets.some(n=>n.kind==='reference'));
});
test('missing definitions preserve explicit object bindings without confirmed directions',()=>{
 const d=run('module top; missing sig(); missing_child u(.vif(sig),.clk(sig.clk)); assign sig.trigger=1; endmodule');
 const u=d.nodes.find(n=>n.name==='u'),sig=d.nodes.find(n=>n.name==='sig');assert.deepEqual(u.ports.map(p=>p.name),['vif','clk']);assert.equal(u.ports[0].direction,'unknown');assert.ok(sig.ports.every(p=>p.direction==='unknown'));assert.equal(portSide(sig.ports.find(p=>p.name==='trigger')),'left');assert.equal(portSide(sig.ports.find(p=>p.name==='clk')),'right');assert.ok(d.nets.every(n=>n.uncertain));
});

test('Reveal targets the cursor in the current source, not a coincident offset elsewhere',()=>{
 const {revealTarget}=require('../dist/host/display');const text='module c(input logic a); endmodule module top(input logic a); c u(a); endmodule';const d=run(text);
 const u=d.nodes.find(n=>n.name==='u');assert.deepEqual(revealTarget(d,uri,text.indexOf('u(a)')),{node:u.id});assert.equal(revealTarget(d,'file:///else.sv',u.location.start),undefined);
 const a=d.nets.find(n=>n.name==='a');assert.deepEqual(revealTarget(d,uri,a.location.start),{signal:maskKey('net',a.id)});assert.equal(revealTarget(d,uri,0),undefined);
});

test('Reveal highlights every generated instance sharing the source declaration',()=>{
 const {revealTarget}=require('../dist/host/display');const text='module c(); endmodule module top; for(genvar i=0;i<3;i++) begin:g c u(); end endmodule';const d=run(text);assert.deepEqual(revealTarget(d,uri,text.indexOf('u()')),{nodes:d.nodes.filter(n=>n.kind==='instance').map(n=>n.id)});
});
test('verification flags undriven inputs, open input ports and overlapping known drivers, but not unused or disjoint ranges',()=>{
 const {verificationDiagnostics}=require('../dist/host/display');const d=run('module src(output logic a); endmodule module sink(input logic a); endmodule module top; wire x,y,unused; wire [1:0] z; src a0(x),a1(x),a2(z[0]),a3(z[1]); sink b0(y),b1(); endmodule');
 const messages=verificationDiagnostics(d).map(x=>x.message);assert.ok(messages.some(x=>x.includes('top.x: Potential multiple drivers')));assert.ok(messages.some(x=>x.includes('top.y: Undriven')));assert.ok(messages.some(x=>x.includes('b1.a: Open port')));assert.ok(!messages.some(x=>x.includes('top.z: Potential')||x.includes('unused')));assert.deepEqual(verificationDiagnostics({...d,incomplete:true}),[]);
});

test('no directional evidence: unresolved interface objects and ordinary logic use independent bottom ports',()=>{
 const d=run('module c(bus p); endmodule module top; logic shared; missing obj(); c u(.p(obj)); missing a(.value(shared)), b(.value(shared)); endmodule');
 const obj=d.nodes.find(n=>n.name==='obj'),u=d.nodes.find(n=>n.name==='u');
 for(const p of [...obj.ports,...u.ports,...d.nodes.filter(n=>['a','b'].includes(n.name)).flatMap(n=>n.ports)]){assert.equal(p.direction,'unknown');assert.equal(portSide(p),'bottom');}
 assert.equal(d.nets.find(n=>n.name==='obj').endpoints.length,2);assert.equal(d.nets.find(n=>n.name==='shared').endpoints.length,2);assert.ok(d.nets.every(n=>n.uncertain));
});
test('contradictory connected directions stay neutral rather than guessing by count or name',()=>{
 const d=run('module producer(output logic x); endmodule module consumer(input logic x); endmodule module top; logic shared; producer p(shared); consumer c(shared); missing m(.out(shared)); endmodule');
 const port=d.nodes.find(n=>n.name==='m').ports[0];assert.equal(port.direction,'unknown');assert.equal(portSide(port),'bottom');assert.match(port.displayReason,/Conflicting/);
 assert.equal(portSide(d.nodes.find(n=>n.name==='p').ports[0]),'right');assert.equal(portSide(d.nodes.find(n=>n.name==='c').ports[0]),'left');
 assert.equal(portSide({direction:'inout'}),'bottom');
});
test('unresolved object member shared by known input and output stays on bottom',()=>{
 const d=run('module producer(output logic x); endmodule module consumer(input logic x); endmodule module top; missing obj(); producer p(obj.value); consumer c(obj.value); endmodule');
 const port=d.nodes.find(n=>n.name==='obj').ports.find(p=>p.name==='value');assert.equal(portSide(port),'bottom');assert.equal(port.direction,'unknown');
});

test('large unresolved fan-out aggregates evidence without changing electrical direction',()=>{
 const {inferVirtualSides}=require('../dist/host/display');const nodes=Array.from({length:20001},(_,i)=>({id:String(i),ports:[{id:String(i),name:'ambiguous',direction:i===0?'output':'unknown'}]}));const net={endpoints:nodes.map((n,i)=>({node:n.id,port:n.id,role:i===0?'driver':'unknown'}))};inferVirtualSides(nodes,[net]);assert.ok(nodes.slice(1).every(n=>n.ports[0].direction==='unknown'&&n.ports[0].displaySide==='left'));assert.equal(nodes[0].ports[0].direction,'output');
});
