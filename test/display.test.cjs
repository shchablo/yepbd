const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {signalEntries,instanceEntries,hiddenPorts,maskKey,isMasked,nodeVisible,portSide,visiblePairs}=require('../dist/host/display');
const {emptyLayout,emptyMetadata,parseMetadata,serializeMetadata,pruneLayout,sectionKey}=require('../dist/host/layout');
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
test('single sidecar migrates old layouts and round-trips masks without losing geometry',()=>{
 const raw=JSON.parse(fs.readFileSync('tmp/yepbd/examples/design.yepbd','utf8'));delete raw.modules.top.masks;
 const old=parseMetadata(JSON.stringify(raw));
 const l=old.modules.top;assert.equal(Object.keys(l.masks).length,0);
 const e=signalEntries(example())[0];l.masks[e.key]=true;
 const restored=parseMetadata(serializeMetadata(old));assert.equal(restored.modules.top.masks[e.key],true);
 assert.deepEqual(restored.modules.top.positions,l.positions);
 assert.equal(pruneLayout(l,example()).masks[e.key],true);
 assert.throws(()=>parseMetadata('{"version":1,"modules":{"x":{"positions":{},"collapsed":{},"routes":{},"masks":{"a":3}}}}'));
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
 assert.equal(nodeVisible(n,l),true);assert.equal(isMasked(l,key),false);
 const m=parseMetadata(JSON.stringify({version:1,modules:{top:l}}));assert.equal(m.modules.top.masks[key],undefined);
 const restored=parseMetadata(serializeMetadata({version:1,modules:{top:l}}));assert.equal(restored.modules.top.masks[key],undefined);assert.equal(pruneLayout(l,d).masks[key],undefined);assert.equal(pruneLayout(l,d).collapsed[sectionKey(n.id,'params')],false);assert.equal(pruneLayout(l,d).collapsed[sectionKey(n.id,'signals:left')],true);
});
test('actual interface parameter values determine flattened member widths',()=>{
 const d=run('interface bus #(parameter W=4); logic [W-1:0] data; modport rx(input data); endinterface module c(bus.rx p); endmodule module top; bus #(.W(8)) b(); c u(.p(b)); endmodule');
 const u=d.nodes.find(n=>n.name==='u');assert.deepEqual(u.ports.map(p=>[p.name,p.width,p.direction]),[['p.data',8,'input']]);assert.equal(d.nets.find(n=>n.name==='b.data').width,8);assert.ok(!d.nets.some(n=>n.kind==='reference'));
});
test('missing definitions do not produce fake interface ports or confirmed directions',()=>{
 const d=run('module top; missing sig(); missing_child u(.vif(sig),.clk(sig.clk)); assign sig.trigger=1; endmodule');
 const u=d.nodes.find(n=>n.name==='u'),sig=d.nodes.find(n=>n.name==='sig');assert.deepEqual(u.ports.map(p=>p.name),['clk']);assert.equal(u.ports[0].direction,'unknown');assert.ok(sig.ports.every(p=>p.direction==='unknown'));assert.equal(portSide(sig.ports.find(p=>p.name==='trigger')),'left');assert.equal(portSide(sig.ports.find(p=>p.name==='clk')),'right');assert.ok(d.nets.every(n=>n.uncertain));
});
