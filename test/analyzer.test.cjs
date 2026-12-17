const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {lex,integer}=require('../dist/host/lexer');const {parseProject,analyze,modulesIn}=require('../dist/host/analyzer');const uri='file:///test.sv';const run=(text,mod='top')=>analyze(parseProject([{uri,text}]),uri,mod);const net=(d,name)=>d.nets.find(n=>n.name===name);const node=(d,name)=>d.nodes.find(n=>n.name===name);
test('lexer comments strings escaped names and UTF-16 offsets',()=>{const text='// 😀\nmodule \\a.b ; /* ignored */ string s="endmodule \\""; endmodule';const l=lex({uri,text});assert.equal(l.diagnostics.length,0);assert.equal(l.tokens[1].text,'\\a.b');assert.equal(l.tokens[1].start,text.indexOf('\\a.b'));assert.equal(l.tokens.filter(t=>t.kind==='string').length,1);});
test('unterminated lexical constructs',()=>{assert.equal(lex({uri,text:'/*'}).diagnostics.length,1);assert.equal(lex({uri,text:'"x'}).diagnostics.length,1);});
test('example modules, fan-out, parameter width, PL, interface, open port',()=>{const text=fs.readFileSync('examples/design.sv','utf8');const p=parseProject([{uri,text}]);assert.deepEqual(modulesIn(p,uri),['source','sink','publisher','subscriber','top']);const d=analyze(p,uri,'top');assert.equal(d.reliable,true);assert.equal(d.nodes.length,8);assert.equal(net(d,'shared_data').width,8);assert.equal(net(d,'shared_data').endpoints.length,4);assert.equal(net(d,'stream.data').endpoints.length,3);assert.equal(net(d,'stream.valid').endpoints.length,3);assert.equal(node(d,'u_monitor').ports[1].status,'open');assert.ok(node(d,'PL').ports.some(p=>p.name==='transformed'&&p.direction==='output'));assert.ok(d.issues.some(i=>i.name==='unused_signal'&&i.status==='Undriven'));assert.equal(d.diagnostics.length,0);});
test('positional, named, implicit and wildcard bindings',()=>{const d=run('module c(input logic a, output logic b); endmodule module top(input logic a, output logic b); logic x,y; c one(a,x); c two(.a(x),.b(y)); c three(.a(y),.b); c four(.a,.b()); c five(.*); endmodule');assert.equal(net(d,'a').endpoints.length,4);assert.equal(net(d,'x').endpoints.length,2);assert.equal(node(d,'four').ports[1].status,'open');assert.equal(net(d,'b').endpoints.length,3);});
test('parameter override and constant arithmetic',()=>{const d=run('module c #(parameter W=4)(input logic [W-1:0] a); endmodule module top(input logic [15:0] a); c #(2*8) u(a); endmodule');assert.equal(node(d,'u').ports[0].width,16);assert.equal(net(d,'a').endpoints.length,2);assert.equal(integer(lex({uri,text:'(2+3)*4'}).tokens,new Map()),20);});
test('bit slices and partial coverage',()=>{const d=run('module c(input logic [3:0] a); endmodule module top(input logic [7:0] a); c u(a[3:0]); endmodule');assert.deepEqual(net(d,'a').endpoints[1].range,[0,3]);assert.ok(d.issues.some(i=>i.status==='Partial consumer coverage'));});
test('width mismatch and unresolved module cannot become confirmed',()=>{const d=run('module c(input logic [3:0] a); endmodule module top(input logic a); c u(a); missing m(.a(a)); endmodule');assert.equal(node(d,'u').ports[0].status,'unknown');assert.equal(node(d,'m').ports[0].status,'unknown');assert.equal(net(d,'a').endpoints.length,3);assert.equal(net(d,'a').endpoints.filter(e=>e.role==='unknown').length,2);assert.equal(net(d,'a').uncertain,true);});
test('temporary syntax error, duplicate definition, unresolved generate',()=>{assert.equal(run('module top(input logic a);').reliable,false);const d=run('module c(); endmodule module c(); endmodule module top(); c u(); endmodule');assert.ok(d.diagnostics.some(x=>x.message.includes('Duplicate definition')));assert.ok(d.diagnostics.some(x=>x.message.includes('ambiguous')));const g=run('module top(input logic a); generate if (UNKNOWN) begin end endgenerate endmodule');assert.ok(g.diagnostics.some(x=>x.message.includes('Unresolved generate if')));assert.equal(net(g,'a').uncertain,true);});
test('stable IDs and navigation source offsets after editing',()=>{const text='module c(); endmodule module top(); c u(); endmodule';const a=run(text),b=run('\n// edit\n'+text);assert.equal(node(a,'u').id,node(b,'u').id);assert.equal(node(b,'u').location.start-node(a,'u').location.start,9);assert.equal(text.slice(node(a,'u').location.start,node(a,'u').location.end),'c u()');});
test('expressions create PL instead of direct electrical connection',()=>{const d=run('module c(input logic a); endmodule module top(input logic x, y); c u(x ^ y); endmodule');assert.ok(node(d,'PL'));assert.equal(net(d,'x').endpoints.some(e=>e.node===node(d,'u').id),false);assert.equal(d.nets.find(n=>n.name.startsWith('expression:')).endpoints.length,2);});
test('unsupported macro source is not analyzed; configured decimal macro works',()=>{const source={uri,text:'module top(input logic [`W-1:0] a); endmodule'};assert.equal(modulesIn(parseProject([source]),uri).length,0);assert.equal(net(analyze(parseProject([source],{W:'8'}),uri,'top'),'a').width,8);});
test('unused driven signal is not an error',()=>{const d=run('module c(output logic a); endmodule module top(); logic x; c u(x); endmodule');assert.ok(d.issues.some(i=>i.name==='x'&&i.status==='Unused'));assert.equal(d.diagnostics.length,0);});
test('unsupported procedural control flow is explicitly unknown',()=>{const d=run('module top(input logic a, output logic b); always_comb begin while(a) b=1; end endmodule');assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported procedural')));assert.ok(d.nets.every(n=>n.uncertain));});
test('unsupported function call and unsupported typed port are not confirmed',()=>{const d=run('module c(input int a); endmodule module top(input logic a, output logic y); c u(a); assign y = a(a); endmodule');assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported typed declaration')));assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported procedural')));assert.ok(d.nets.every(n=>n.uncertain));});

test('lexer delimiter tables ignore prototype identifiers and CR comments',()=>{const {split,group}=require('../dist/host/lexer');const t=lex({uri,text:'(constructor, __proto__) // comment\r module'}).tokens;assert.equal(split(group(t,0).inner).length,2);assert.equal(t.at(-1).text,'module');});
test('integer evaluator rejects unsafe intermediate values and negative shifts',()=>{const v=text=>integer(lex({uri,text}).tokens,new Map());assert.equal(v('9007199254740993 - 9007199254740992'),undefined);assert.equal(v('8 << -1'),undefined);assert.equal(v('8 >> 2'),2);});
test('unresolved binding cannot produce confirmed unused diagnostics',()=>{const d=run('module c(input logic a); endmodule module top(input logic a); c u(missing); endmodule');assert.equal(net(d,'a').uncertain,true);assert.ok(d.issues.every(i=>i.status==='Unknown connectivity'));});
test('unresolved interface marks all connectivity uncertain',()=>{const d=run('module top(input logic a, missing_if.rx link); endmodule');assert.equal(net(d,'a').uncertain,true);assert.ok(d.diagnostics.some(x=>x.message.includes('Unresolved interface')));});
test('duplicate parameter override is diagnosed',()=>{const d=run('module c #(parameter W=4)(input logic [W-1:0] a); endmodule module top(input logic [3:0] a); c #(.W(4),.W(8)) u(a); endmodule');assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported parameter override')));assert.ok(net(d,'a').uncertain);});
test('PL supports nested if/else and asynchronous reset references',()=>{const d=run('module top(input logic clk,rst,d,en, output logic q); always_ff @(posedge clk or negedge rst) begin if(!rst) q<=0; else if(en) q<=d; end endmodule');const p=node(d,'PL');assert.ok(p);assert.deepEqual(p.ports.filter(x=>x.direction==='input').map(x=>x.name).sort(),['clk','d','en','rst']);assert.ok(p.ports.some(x=>x.name==='q'&&x.direction==='output'));assert.equal(d.diagnostics.length,0);});
test('localparam cannot be overridden, positional parameter order excludes localparams',()=>{const text='module c #(parameter W=4, localparam L=W, parameter N=2)(input logic [L-1:0] a); endmodule module top(input logic [7:0] a); c #(8,3) u(a); c #(.L(8)) bad(a); endmodule';const d=run(text);assert.equal(node(d,'u').ports[0].width,8);assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported parameter override')));});
test('interface-member signal issues are maskable; invalid modports are diagnosed',()=>{const d=run('interface stream; logic unused; modport rx(input missing); endinterface module top(); stream s(); endmodule');assert.ok(d.diagnostics.some(x=>x.message.includes('Unknown member missing')));assert.ok(d.issues.some(i=>i.name==='s.unused'&&i.interfaceType==='stream'&&i.group==='s'));});
test('preprocessor directives cannot be disguised as configured numeric macros',()=>{const p=parseProject([{uri,text:'`ifdef FLAG\nmodule top(); endmodule\n`endif'}],{ifdef:'1',endif:'1'});assert.equal(p.reliable,false);assert.equal(modulesIn(p,uri).length,0);});
test('unsupported loop does not fabricate later structural instances',()=>{const d=run('module c(); endmodule module top(); always begin for(int i=0;i<2;i++) begin c not_a_real_instance(); end end endmodule');assert.equal(d.reliable,true);assert.equal(d.incomplete,true);assert.equal(node(d,'not_a_real_instance'),undefined);});

test('package import does not hide instances; explicit indexed object references survive missing definitions',()=>{
 const d=run(`module top;
 import tb_pkg::*;
 bus_if bus();
 controller ctrl(.bus(bus));
 data_if #(.IDX(0)) data();
 adapter #(.IDX(0)) cvt(.clk(bus.clocks[0].clk),.rst(bus.resets[0].rst),.src(bus.channels[0]),.dst(data));
 counter dut(.clk(data.clk),.rst(data.rst),.count(data.value));
 assign data.trigger = 1'b1;
 endmodule : top`);
 assert.equal(d.reliable,true);
 assert.deepEqual(d.nodes.map(n=>n.name),['top','bus','ctrl','data','cvt','dut','PL']);
 assert.ok(d.nodes.filter(n=>n.kind==='instance').every(n=>n.unresolved));
 const refs=d.nets.filter(n=>n.kind==='reference');
 assert.deepEqual(refs.map(n=>n.name),['bus','bus.clocks[0].clk','bus.resets[0].rst','bus.channels[0]','data','data.clk','data.rst','data.value','data.trigger']);
 assert.ok(refs.every(n=>n.uncertain&&n.endpoints.length===2&&n.endpoints.every(e=>e.role==='unknown')));
 assert.equal(d.nets.filter(n=>n.kind!=='reference').length,0);
 assert.equal(node(d,'cvt').ports.find(p=>p.name==='clk').reference,'bus.clocks[0].clk');
 assert.equal(node(d,'cvt').ports.find(p=>p.name==='clk').width,undefined);
 assert.ok(d.diagnostics.some(x=>x.severity==='info'&&x.message.includes('Package import preserved')));
});
test('resolved interface members connect electrically without extra object reference edges',()=>{
 const d=run('interface stream; logic data; modport tx(output data); modport rx(input data); endinterface module src(stream.tx link); endmodule module dst(stream.rx link); endmodule module top; stream s(); src a(.link(s)); dst b(.link(s)); endmodule');
 assert.equal(node(d,'s').interfaceInstance,true);
 assert.equal(net(d,'s.data').uncertain,false);
 assert.equal(net(d,'s.data').endpoints.length,3);
 assert.equal(net(d,'s.data').endpoints.find(e=>e.node===node(d,'s').id).role,'unknown');
 assert.deepEqual(node(d,'a').ports.map(p=>[p.name,p.direction]),[['link.data','output']]);
 assert.deepEqual(node(d,'b').ports.map(p=>[p.name,p.direction]),[['link.data','input']]);
 assert.equal(d.nets.filter(n=>n.kind==='reference').length,0);
 assert.equal(d.diagnostics.length,0);
});
test('unrelated source preprocessing failure cannot freeze an otherwise readable selected module',()=>{
 const p=parseProject([{uri,text:'module top; absent u(); endmodule'},{uri:'file:///external.sv',text:'`include "external.svh"'}]);
 assert.equal(p.reliable,false); assert.equal(p.unreliableSources.has(uri),false);
 const d=analyze(p,uri,'top'); assert.equal(d.reliable,true); assert.ok(node(d,'u'));
});
test('explicit reference edges do not invent links for dynamic indices or coincident port names',()=>{
 const d=run('module top; unknown a(); unknown b(.clk(a.clocks[i].clk)); unknown c(.clk(missing)); unknown d(.clk(missing)); endmodule');
 assert.equal(d.nets.filter(n=>n.kind==='reference').length,0);
 assert.ok(d.nodes.filter(n=>n.kind==='instance').every(n=>n.unresolved));
});
test('explicit generate scope elaborates instances and preserves later declarations',()=>{const d=run('module c(); endmodule module top; generate if(1) begin c nested(); end endgenerate c later(); endmodule');assert.ok(node(d,'later'));assert.ok(node(d,'genblk1.nested'));assert.equal(d.diagnostics.length,0);});
test('unsupported typedef and function bodies are skipped at known boundaries',()=>{const d=run('module c(); endmodule module top; typedef logic data_t; function void f(); c not_instance(); endfunction c actual(); endmodule');assert.ok(node(d,'actual'));assert.equal(node(d,'not_instance'),undefined);});
test('declared interface arrays remain visible without inventing scalar element connectivity',()=>{const d=run('interface bus; logic clk; endinterface module c(input logic a); endmodule module top; bus vif[0:3](); c u(.a(vif[0].clk)); endmodule');assert.ok(node(d,'vif[0:3]'));assert.ok(node(d,'u'));assert.ok(d.nets.some(n=>n.name==='vif[0].clk'&&n.kind==='reference'&&n.uncertain));assert.ok(!d.nets.some(n=>n.name==='vif.clk'));assert.ok(d.diagnostics.some(x=>x.message.includes('element elaboration')));});

test('direct object binding survives when interface definitions are missing, including direction-neutral converter binding',()=>{
 const d=run(`module top; yep_vif vif(); yep_sig_vif #(.IDX(0)) sig_vif(); yep_sig_cnv #(.IDX(0)) sig_cnv(.clk(vif.clk_vif[0].clk),.rst(vif.rst_vif[0].rst),.yep_vif(vif.sig_vif[0]),.sig_vif(sig_vif)); yep_dump_counter dut(.clk(sig_vif.clk),.rst(sig_vif.rst),.count(sig_vif.tsignal)); assign sig_vif.trigger=1'b1; endmodule`);
 const cnv=node(d,'sig_cnv'),vif=node(d,'sig_vif'),p=cnv.ports.find(p=>p.name==='sig_vif'),binding=net(d,'sig_vif');
 assert.ok(p&&binding);assert.equal(p.direction,'unknown');assert.equal(p.displaySide,'bottom');
 assert.equal(binding.kind,'reference');assert.equal(binding.uncertain,true);assert.equal(binding.endpoints.length,2);assert.ok(binding.endpoints.every(e=>e.role==='unknown'));
 assert.ok(binding.endpoints.some(e=>e.port===p.id));assert.ok(binding.endpoints.some(e=>e.node===vif.id));
 assert.equal(vif.ports.find(p=>p.id===binding.endpoints[0].port).displaySide,'bottom');
 assert.ok(net(d,'sig_vif.clk'));assert.ok(net(d,'sig_vif.rst'));assert.ok(net(d,'sig_vif.tsignal'));
});
test('a typed interface port with missing definition preserves its explicit object reference only',()=>{
 const d=run('module c(missing_if p); endmodule module top; missing_if obj(); c u(.p(obj)); endmodule');
 assert.equal(net(d,'obj').kind,'reference');assert.equal(net(d,'obj').uncertain,true);assert.deepEqual(node(d,'u').ports.map(p=>[p.name,p.direction]),[['p','unknown']]);
});

test('generate for elaborates real indexed instances and resolves genvar slices and overrides',()=>{
 const text=`module lane #(parameter ID=0, parameter W=2)(input logic [W-1:0] a, output logic [W-1:0] b); endmodule
 module top #(parameter N=4, W=2)(input logic [N*W-1:0] a, output logic [N*W-1:0] b);
 genvar i; generate for(i=0;i<N;i=i+1) begin : g_lane
 lane #(.ID(i),.W(W)) u(.a(a[i*W +: W]),.b(b[i*W+W-1 -: W]));
 end endgenerate endmodule`;
 const d=run(text);assert.equal(d.diagnostics.length,0);assert.equal(d.reliable,true);
 for(let i=0;i<4;i++){const n=node(d,`g_lane[${i}].u`);assert.ok(n);assert.equal(n.parameters.find(p=>p.name==='ID').value,String(i));assert.equal(n.ports[0].width,2);assert.deepEqual(net(d,'a').endpoints.find(e=>e.node===n.id).range,[i*2,i*2+1]);assert.deepEqual(net(d,'b').endpoints.find(e=>e.node===n.id).range,[i*2,i*2+1]);assert.match(text.slice(n.location.start,n.location.end),/^lane #/);assert.equal(n.id,node(run('//comment\n'+text),n.name).id);}
 assert.equal(net(d,'a').uncertain,false);assert.equal(net(d,'b').uncertain,false);
});
test('nested implicit generate and local signals use independent scoped names',()=>{
 const d=run(`module source(output logic data); endmodule module sink(input logic data); endmodule
 module top; for(genvar i=0;i<2;++i) begin : g
 localparam N=i+1; for(genvar j=0;j<N;j++) begin : inner
 wire data; source p(.*); sink c(.*); end end endmodule`);
 assert.equal(d.diagnostics.length,0);const scopes=['g[0].inner[0]','g[1].inner[0]','g[1].inner[1]'];
 assert.equal(d.nodes.filter(n=>n.kind==='instance').length,6);
 for(const prefix of scopes){const n=net(d,prefix+'.data');assert.ok(n&&!n.uncertain);assert.deepEqual(n.endpoints.map(e=>e.node).sort(),[node(d,prefix+'.p').id,node(d,prefix+'.c').id].sort());}
});
test('generate if else and case choose only active branch, including direct else-if',()=>{
 const d=run(`module c(); endmodule module top #(parameter MODE=2); if(MODE==0) begin: zero c u(); end else if(MODE==2) begin: two c u(); end else begin: other c u(); end
 case(MODE) 0,1: begin: small c x(); end 2: begin: match c x(); end default: begin: fallback c x(); end endcase
 if(0) c absent(); if(1) c present(); endmodule`);
 assert.equal(d.diagnostics.length,0);assert.deepEqual(d.nodes.filter(n=>n.kind==='instance').map(n=>n.name),['two.u','match.x','genblk4.present']);
});
test('descending and stepped generate loops support negative genvar values',()=>{
 const d=run('module c #(parameter IDX=0)(); endmodule module top; for(genvar i=3;i>=-1;i-=2) begin:g c #(.IDX(i)) u(); end endmodule');assert.equal(d.diagnostics.length,0);assert.deepEqual(d.nodes.filter(n=>n.kind==='instance').map(n=>[n.name,n.parameters[0].value]),[['g[3].u','3'],['g[1].u','1'],['g[-1].u','-1']]);
});
test('unknown and nonterminating generate constructs do not fabricate active instances or hide later ones',()=>{
 const d=run('module c(); endmodule module top; if(UNDEFINED) begin:a c u(); end else begin:b c u(); end for(genvar i=0;i<4;i=i) begin:g c u(); end c later(); endmodule');assert.deepEqual(d.nodes.filter(n=>n.kind==='instance').map(n=>n.name),['later']);assert.ok(d.diagnostics.some(x=>x.message.includes('Unresolved generate if')));assert.ok(d.diagnostics.some(x=>x.message.includes('cyclic')));
});
test('generated virtual member references retain per-iteration indices and visual directions',()=>{
 const d=run('module top; missing bus(); for(genvar i=0;i<2;i++) begin:g missing child(.clk(bus.clk[i]),.out_data(bus.data[i])); end endmodule');
 for(let i=0;i<2;i++){const u=node(d,`g[${i}].child`);assert.ok(u);assert.equal(u.ports[0].displaySide,'left');assert.equal(u.ports[1].displaySide,'right');assert.ok(u.ports.every(p=>p.direction==='unknown'));assert.ok(net(d,`bus.clk[${i}]`).uncertain);assert.ok(net(d,`bus.data[${i}]`).uncertain);}
});
test('generated local interface objects resolve member connections independently',()=>{
 const d=run(`interface stream; logic data; modport tx(output data); modport rx(input data); endinterface
 module source(stream.tx link); endmodule module sink(stream.rx link); endmodule
 module top; for(genvar i=0;i<2;i++) begin:g stream link(); source s(.link(link)); sink t(.link(link)); end endmodule`);
 assert.equal(d.diagnostics.length,0);for(let i=0;i<2;i++){const n=net(d,`g[${i}].link.data`);assert.ok(n&&!n.uncertain);assert.equal(n.endpoints.length,3);}
});
test('generate expansion budget does not publish partially expanded loop',()=>{
 const d=run('module c(); endmodule module top; for(genvar i=0;i<1000;i++) begin:g c u(); end c later(); endmodule');assert.deepEqual(d.nodes.filter(n=>n.kind==='instance').map(n=>n.name),['later']);assert.ok(d.diagnostics.some(x=>x.message.includes('expansion limit')));
});
test('virtual direction heuristic uses declared ports, names, whole object context and never changes semantic roles',()=>{
 const d=run(`module receiver(input logic data); endmodule module sender(output logic data); endmodule module top;
 missing bus(); receiver rx(.data(bus.read)); sender tx(.data(bus.write)); missing cvt(.clk(bus.clk),.rst(bus.rst),.dst(bus.payload),.src(bus.in_data)); endmodule`);
 const b=node(d,'bus'),c=node(d,'cvt');assert.equal(b.ports.find(p=>p.name==='read').displaySide,'right');assert.equal(b.ports.find(p=>p.name==='write').displaySide,'left');assert.equal(c.ports.find(p=>p.name==='dst').displaySide,'right');assert.equal(c.ports.find(p=>p.name==='src').displaySide,'left');assert.equal(c.ports.find(p=>p.name==='clk').displaySide,'left');assert.ok(c.ports.every(p=>p.direction==='unknown'&&p.displayReason));assert.ok(d.nets.filter(n=>n.kind==='reference').every(n=>n.uncertain&&n.endpoints.every(e=>e.role==='unknown')));
});
test('unknown whole-object input and output are not unconditionally placed on the right',()=>{
 const d=run('module top; missing a(); missing b(); missing c(.src(a),.dst(b)); endmodule');const c=node(d,'c');assert.equal(c.ports[0].displaySide,'left');assert.equal(c.ports[1].displaySide,'right');assert.equal(node(d,'a').ports[0].displaySide,'right');assert.equal(node(d,'b').ports[0].displaySide,'left');
});
test('external static references to generated interface members resolve without duplicate object anchors',()=>{
 const d=run('interface stream; logic data; modport tx(output data); endinterface module source(stream.tx link); endmodule module sink(input logic data); endmodule module top; for(genvar i=0;i<2;i++) begin:g stream link(); source s(.link(link)); end sink t(.data(g[1].link.data)); endmodule');
 const n=net(d,'g[1].link.data');assert.ok(n&&!n.uncertain);assert.equal(n.endpoints.length,3);assert.ok(n.endpoints.some(e=>e.node===node(d,'t').id));assert.equal(net(d,'g[0].link.data').endpoints.length,2);
});
test('generated virtual member references from inside and outside a scope share one canonical reference',()=>{
 const d=run('module top; for(genvar i=0;i<2;i++) begin:g missing vif(); missing u(.clk(vif.clk)); end missing other(.clk(g[1].vif.clk)); endmodule');
 assert.equal(d.nets.filter(n=>n.name==='g[1].vif.clk').length,1);assert.equal(net(d,'g[1].vif.clk').endpoints.length,3);
});
test('unsupported procedural generate block does not hide real instances or fabricate procedural instances',()=>{
 const d=run('module c(); endmodule module top; for(genvar i=0;i<2;i++) begin:g always_comb begin for(int j=0;j<2;j++) begin c not_real(); end end c u(); end c later(); endmodule');assert.equal(d.reliable,true);assert.ok(node(d,'g[0].u')&&node(d,'g[1].u')&&node(d,'later'));assert.ok(!d.nodes.some(n=>n.name.includes('not_real')));assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported procedural')));
});

test('attributes and old-style ports preserve real instances, widths, and source offsets',()=>{
 const text='module leaf(a,b); input wire [3:0] a; output logic [3:0] b; endmodule module top(input logic [3:0] x,output logic [3:0] y); (* keep = "true" *) leaf u(.a(x),.b(y)); endmodule';
 const d=run(text),u=node(d,'u');assert.ok(u);assert.deepEqual(u.ports.map(p=>[p.name,p.direction,p.width]),[['a','input',4],['b','output',4]]);assert.equal(d.incomplete,false);assert.equal(text.slice(u.ports[0].location.start,u.ports[0].location.end),'.a(x)');
});
test('unresolved ordinary wire bindings remain dashed endpoints and explicit expressions survive',()=>{
 const d=run('module c(input logic a); endmodule module top(input logic clk); wire x; missing m(.out(x),.clock(clk),.opaque(pkg::X)); c u(.a(x)); endmodule');
 const m=node(d,'m');assert.equal(net(d,'x').endpoints.length,2);assert.equal(net(d,'x').endpoints.find(e=>e.node===m.id).role,'unknown');assert.equal(net(d,'clk').endpoints.length,2);assert.equal(m.ports[1].displaySide,'left');assert.equal(m.ports[2].reference,'pkg::X');assert.ok(d.incomplete);
});
test('unknown and excess explicit bindings are not discarded',()=>{
 const d=run('module c(input logic a); endmodule module top(input logic x); c u(.bad(x)); c v(x,x); endmodule');assert.ok(node(d,'u').ports.some(p=>p.name==='bad'&&p.status==='unknown'));assert.ok(node(d,'v').ports.some(p=>p.name==='#1'&&p.status==='unknown'));assert.equal(net(d,'x').endpoints.length,4);assert.ok(d.incomplete);
});
test('procedural loops, cases, delayed statements and assertion blocks cannot hide later instances',()=>{
 const d=run('module c(); endmodule module top(input logic clk); initial begin:seq for(int i=0;i<2;i++) begin c not_real(); end case(clk) 0: #1; default: begin #2; end endcase end:seq assertion0: assert property (@(posedge clk) clk) else begin $error("bad"); end c real_u(); endmodule');
 assert.ok(node(d,'real_u'));assert.ok(!d.nodes.some(n=>n.name==='not_real'||n.type==='assert'));assert.ok(d.reliable&&d.incomplete);assert.ok(d.diagnostics.some(x=>x.message.includes('Unsupported procedural')));
});
test('known macro definitions and conditional branches retain exact offsets and do not invent inactive instances',()=>{
 const text='`default_nettype none\n`define W 8\n`define SELECT\nmodule c(); endmodule\nmodule top(input logic [`W-1:0] a);\n`ifdef SELECT\nc chosen();\n`else\nc inactive();\n`endif\n`undef SELECT\n`ifndef SELECT\nc after_undef();\n`endif\nendmodule';
 const d=run(text);assert.ok(node(d,'chosen')&&node(d,'after_undef'));assert.ok(!node(d,'inactive'));assert.equal(net(d,'a').width,8);assert.equal(text.slice(node(d,'chosen').location.start,node(d,'chosen').location.end),'c chosen()');assert.equal(d.incomplete,false);
});
test('externally configured flags can select known conditional branches; unknown flags never choose a branch',()=>{
 const text='module c(); endmodule\nmodule top;\n`ifdef ENABLE\nc yes();\n`elsif UNKNOWN\nc unknown();\n`else\nc no();\n`endif\nendmodule';
 const d=analyze(parseProject([{uri,text}],{ENABLE:'1'}),uri,'top');assert.ok(node(d,'yes'));assert.ok(!node(d,'unknown')&&!node(d,'no'));assert.equal(d.incomplete,false);
 assert.equal(modulesIn(parseProject([{uri,text}]),uri).length,0);
});
test('integer constant evaluation supports clog2 and ternary selection, including nested branches',()=>{
 const v=text=>integer(lex({uri,text}).tokens,new Map());assert.equal(v('$clog2(9)'),4);assert.equal(v('$clog2(1)'),0);assert.equal(v('$clog2(-1)'),undefined);assert.equal(v('1 ? (0 ? 2 : 3) : 4'),3);assert.equal(v('0 ? 2 : 1 ? 3 : 4'),3);assert.equal(v('1 ? 2'),undefined);
 const d=run('module c(); endmodule module top #(parameter N=9,parameter W=(N>1)?$clog2(N):1); for(genvar i=0;i<W;i++) begin:g c u(); end endmodule');assert.equal(d.nodes.filter(n=>n.kind==='instance').length,4);
});
test('simple input concatenations and ternaries are PL boundaries, never fabricated direct nets',()=>{
 const d=run('module c(input logic [1:0] a); endmodule module top(input logic s,a,b,c0,d0); c u(.a(s ? {a,b} : {c0,d0})); endmodule');assert.equal(d.incomplete,false);assert.ok(node(d,'PL'));for(const n of ['s','a','b','c0','d0'])assert.ok(net(d,n).endpoints.some(e=>e.node===node(d,'PL').id));assert.ok(d.nets.some(n=>n.name==='expression:u:a'&&n.endpoints.length===2));
});
test('supported generated procedures contribute their scoped PL boundary signals',()=>{
 const d=run('module sink(input logic a); endmodule module top(input logic clk); for(genvar i=0;i<2;i++) begin:g wire x; always_comb x=clk; sink u(.a(x)); end endmodule');assert.ok(node(d,'PL'));assert.equal(d.incomplete,false);for(let i=0;i<2;i++)assert.ok(net(d,`g[${i}].x`).endpoints.some(e=>e.role==='driver'&&e.node===node(d,'PL').id));
});
