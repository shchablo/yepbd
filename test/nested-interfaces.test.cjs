const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,visiblePairs,visibleNodes,automaticMaskKeys,applyMaskDefaults,maskKey,signalEntries,hiddenPorts,portSide,revealTarget}=require('../dist/host/display');
const {emptyLayout,sectionKey,setCollapsed}=require('../dist/host/layout');
const {blockGeometry}=require('../dist/host/block');
const uri='file:///tb.sv',defsUri='file:///defs.sv';
const fixture=name=>fs.readFileSync(path.join(__dirname,'fixtures',name),'utf8');
const rtl=fixture('yep_sig_bfm_tb_top.sv'),defs=fixture('yep_sig_stub_defs.sv');
const run=(text,definition='',module='top')=>diagramDesign(analyze(parseProject([{uri,text},{uri:defsUri,text:definition}]),uri,module));
const byName=(d,name)=>d.nodes.find(n=>n.name===name);
const net=(d,name)=>d.nets.find(n=>n.name===name&&n.endpoints.length>=2);
const endpoints=(d,n)=>n.endpoints.map(e=>d.nodes.find(x=>x.id===e.node).name).sort();
const expected=[
 ['vif','vif','yep'],
 ['vif.clk_vifs[0].clk','vif','sig_cnv_in','sig_cnv_out','dut','PL'],
 ['vif.rst_ref.rst','vif','sig_cnv_in','sig_cnv_out','dut'],
 ['vif.sig_vifs[0]','vif','sig_cnv_in'],
 ['vif.sig_vifs[1]','vif','sig_cnv_out'],
 ['vif.sig_vifs[0].bfm','vif','sig0_data_source'],
 ['sig_vif_in','sig_vif_in','sig_cnv_in'],
 ['sig_vif_out','sig_vif_out','sig_cnv_out'],
 ['sig_vif_in.tvalid','sig_vif_in','dut'],
 ['sig_vif_in.tsignal','sig_vif_in','dut'],
 ['sig_vif_out.tsignal','sig_vif_out','dut'],
 ['sig_vif_in.mon_enable','sig_vif_in','PL'],
 ['sig_vif_out.mon_enable','sig_vif_out','PL']
];
function verifyFixture(d){
 const defaults=automaticMaskKeys(d),layout=applyMaskDefaults(emptyLayout(),defaults),ids=new Set(visibleNodes(d,layout).map(n=>n.id));
 for(const [name,...peers] of expected){
  const n=net(d,name);assert.ok(n,'Missing '+name);assert.deepEqual(endpoints(d,n),peers.sort(),name);
  assert.equal(visiblePairs(n,ids).length,peers.length-1,name+' branches');
  assert.ok(!defaults.has(maskKey('net',n.id)),name+' automatically masked');
 }
 const source=byName(d,'sig0_data_source'),p=source.ports.find(p=>p.name==='source_vif'),n=net(d,'vif.sig_vifs[0].bfm');
 assert.ok(p&&n.endpoints.some(e=>e.port===p.id));assert.equal(p.reference,'vif.sig_vifs[0].bfm');
 assert.ok(!defaults.has(maskKey('instance',source.id)));
 assert.deepEqual(revealTarget(d,uri,rtl.indexOf('.source_vif')+5),{signal:maskKey('net',n.id)});
}
test('supplied testbench retains every explicit binding with no dependency definitions',()=>{
 const d=run(rtl,'','yep_sig_bfm_tb_top');verifyFixture(d);assert.equal(net(d,'vif.sig_vifs[0].bfm').kind,'reference');
});
test('supplied testbench resolves nested interface object paths with structural definitions',()=>{
 const d=run(rtl,defs,'yep_sig_bfm_tb_top');verifyFixture(d);
 for(const name of ['vif.sig_vifs[0]','vif.sig_vifs[1]','vif.sig_vifs[0].bfm']){
  const n=net(d,name);assert.equal(n.kind,'interface');assert.ok(n.uncertain);assert.ok(n.endpoints.every(e=>e.role==='unknown'));
  assert.ok(n.endpoints.every(e=>portSide(d.nodes.find(x=>x.id===e.node).ports.find(p=>p.id===e.port))==='bottom'));
 }
 const source=byName(d,'sig0_data_source');assert.equal(source.ports.length,1);
 const root=byName(d,'vif'),l=emptyLayout(),hidden=hiddenPorts(signalEntries(d),l),before=blockGeometry(root,l,hidden);
 setCollapsed(l,sectionKey(root.id,'signals:bottom'),true);
 const after=blockGeometry(root,l,hidden);
 assert.deepEqual([after.w,after.h,after.bottomWidth,after.below],[before.w,before.h,before.bottomWidth,before.below]);
 assert.deepEqual(after.bottomPins.map(p=>p.row.ports[0].id),before.bottomPins.map(p=>p.row.ports[0].id));
});
test('partially understood interface hierarchy preserves exact typed reference even without the BFM declaration',()=>{
 const d=run(rtl,defs.replace('  yep_bfm_vif bfm();',''),'yep_sig_bfm_tb_top');verifyFixture(d);
 const n=net(d,'vif.sig_vifs[0].bfm');assert.equal(n.kind,'reference');assert.ok(n.uncertain);assert.ok(n.endpoints.every(e=>e.role==='unknown'));
 assert.equal(portSide(byName(d,'sig0_data_source').ports[0]),'bottom');
 assert.ok(!d.nets.some(n=>n.kind==='interface'&&n.name==='vif.sig_vifs[0].bfm'));
});
test('known nested object identity also identifies a binding with missing consumer definition',()=>{
 const d=run(rtl,defs.replace(/module yep_sig_txt_data_source[\s\S]*?endmodule/,''),'yep_sig_bfm_tb_top');verifyFixture(d);
 assert.equal(net(d,'vif.sig_vifs[0].bfm').kind,'interface');assert.equal(portSide(byName(d,'sig0_data_source').ports[0]),'bottom');
});
const nested='interface leaf; logic [3:0] data; modport rx(input data); endinterface interface mid; leaf bfm(); endinterface interface root #(parameter N=2); mid arr[N](); endinterface module r(leaf.rx p); endmodule module m(mid p); endmodule ';
test('hierarchical paths canonicalize constant indices and declared leaf modports, never merge parent or sibling',()=>{
 const d=run(nested+'module top; root #(.N(3)) v(); r a(.p(v.arr[1-1].bfm.rx)), b(.p(v.arr[0].bfm)), c(.p(v.arr[1].bfm)), e(.p(v.arr[2].bfm)); m parent(.p(v.arr[0])); endmodule');
 assert.deepEqual(endpoints(d,net(d,'v.arr[0].bfm')),['a','b','v']);
 assert.deepEqual(endpoints(d,net(d,'v.arr[1].bfm')),['c','v']);
 assert.deepEqual(endpoints(d,net(d,'v.arr[2].bfm')),['e','v']);
 assert.deepEqual(endpoints(d,net(d,'v.arr[0]')),['parent','v']);
 assert.ok(!d.nets.some(n=>n.kind==='interface'&&n.name.endsWith('.rx')));
});
test('known invalid indices and scalar members remain visibly unverified, dynamic indices never create a false static edge',()=>{
 const d=run(nested+'module top(input logic sel); root v(); r a(.p(v.arr[3].bfm)), b(.p(v.arr[0].bfm.data[0])), c(.p(v.arr[sel].bfm)), e(.p(v.arr.bfm)); endmodule');
 for(const [name,actual] of [['a','v.arr[3].bfm'],['b','v.arr[0].bfm.data[0]'],['e','v.arr.bfm']]){
  const n=net(d,actual);assert.ok(n);assert.equal(n.kind,'reference');assert.ok(n.uncertain);assert.deepEqual(endpoints(d,n),[name,'v']);
 }
 const c=byName(d,'c');assert.ok(!d.nets.some(n=>n.endpoints.some(e=>e.node===c.id)));assert.match(c.ports[0].reference,/sel/);
});
test('nested generated scopes and multiple array dimensions resolve exact elements',()=>{
 const d=run('interface leaf; logic data; endinterface interface root; for(genvar i=0;i<2;i++) begin:g leaf b[1:0][3:4](); end endinterface module r(leaf p); endmodule module top; root v(); r a(.p(v.g[0].b[1][4])),b(.p(v.g[1].b[0][3])),c(.p(v.g[0].b[1][5])); endmodule');
 for(const [p,child] of [['v.g[0].b[1][4]','a'],['v.g[1].b[0][3]','b']]){const n=net(d,p);assert.equal(n.kind,'interface');assert.deepEqual(endpoints(d,n),[child,'v']);}
 assert.equal(net(d,'v.g[0].b[1][5]').kind,'reference');
});
test('nested external interface port and partial unresolved leaf preserve independent references',()=>{
 const d=run(nested+'module top(root ext); r a(.p(ext.arr[0].bfm)), b(.p(ext.arr[1].missing)); endmodule');
 assert.deepEqual(endpoints(d,net(d,'ext.arr[0].bfm')),['a','top']);assert.equal(net(d,'ext.arr[0].bfm').kind,'interface');
 assert.deepEqual(endpoints(d,net(d,'ext.arr[1].missing')),['b','top']);assert.equal(net(d,'ext.arr[1].missing').kind,'reference');
});
test('masking a parent interface leaves nested child and member connections intact',()=>{
 const d=run(rtl,defs,'yep_sig_bfm_tb_top'),l=emptyLayout(),parent=net(d,'vif.sig_vifs[0]'),child=net(d,'vif.sig_vifs[0].bfm');
 l.masks[maskKey('net',parent.id)]=true;const hidden=hiddenPorts(signalEntries(d),l);
 assert.ok(parent.endpoints.every(e=>hidden.has(e.port)));assert.ok(child.endpoints.every(e=>!hidden.has(e.port)));
});
