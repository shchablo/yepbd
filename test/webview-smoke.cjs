// Optional real-renderer regression: npm run build; node test/webview-smoke.cjs
// Requires Chromium on PATH (or CHROMIUM executable in the environment).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {spawnSync}=require('node:child_process');
const {analyze,parseProject}=require('../dist/host/analyzer');
const {diagramDesign,visiblePairs,visibleNodes,automaticMaskKeys,applyMaskDefaults,isMasked,maskKey}=require('../dist/host/display');
const {emptyLayout}=require('../dist/host/layout');
const root=path.resolve(__dirname,'..');
const uri='file:///smoke.sv';
const prefix='interface bus; logic a; modport p(input a); endinterface\n';
const texts=[
 fs.readFileSync(path.join(root,'examples/design.sv'),'utf8'),
 prefix+'module c(bus.p first_interface,bus.p second_interface,inout wire x,input logic sig); endmodule module top(bus.p ext,input logic sig); bus b(); wire z; c a(ext,b,z,sig); c v(b,ext,z,sig); endmodule',
 prefix+'module c(bus.p p); endmodule module top; for(genvar i=0;i<3;i++) begin:g bus b(); c u(b); c v(b); end endmodule',
 'module top; missing b(); missing u(.vif(b)); missing v(.p(b)); missing s(.clk(b.clk)); endmodule',
 prefix+'module c(bus.p p); endmodule module top; bus b(); c u(b), v(b), w(b), x(b); endmodule'
];
const tb=fs.readFileSync(path.join(__dirname,'fixtures/yep_sig_bfm_tb_top.sv'),'utf8'),defs=fs.readFileSync(path.join(__dirname,'fixtures/yep_sig_stub_defs.sv'),'utf8');
const specs=[...texts.map(text=>({text,defs:'',module:'top'})),...['',defs,defs.replace('  yep_bfm_vif bfm();',''),defs.replace(/module yep_sig_txt_data_source[\s\S]*?endmodule/,'')].map(defs=>({text:tb,defs,module:'yep_sig_bfm_tb_top'}))];
const fixtures=specs.map(({text,defs,module})=>{
 const design=diagramDesign(analyze(parseProject([{uri,text},{uri:'file:///stub.sv',text:defs}]),uri,module)),layout=emptyLayout(),effective=applyMaskDefaults(layout,automaticMaskKeys(design)),ids=new Set(visibleNodes(design,effective).map(n=>n.id));
 const branches=design.nets.filter(n=>!isMasked(effective,maskKey('net',n.id))).reduce((sum,n)=>sum+visiblePairs(n,ids).length,0);
 return {design,layout,branches};
});
const rows=160;
const largeRTL='module src(output logic a); endmodule module dst(input logic a); endmodule module top; '+Array.from({length:rows},(_,i)=>'wire w'+i+'; src a'+i+'(w'+i+'); dst b'+i+'(w'+i+');').join(' ')+' endmodule';
const large=diagramDesign(analyze(parseProject([{uri,text:largeRTL}]),uri,'top'));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yepbd-render-'));
const html=fs.readFileSync(path.join(root,'media/index.html'),'utf8').replace('{{ROUTER}}',fs.readFileSync(path.join(root,'dist/web/router.bundle.js')).toString('base64')).replace('{{CSP}}','').replace('{{CSS}}',pathToFileURL(path.join(root,'media/style.css')).href).replace('{{JS}}',pathToFileURL(path.join(root,'dist/web/webview/main.js')).href);
const script=`<script>
const fixtures=${JSON.stringify(fixtures).replace(/</g,'\\u003c')};
let current,revision=0,exported,checks=0,branches=0;
const emit=data=>window.dispatchEvent(new MessageEvent('message',{data}));
const verify=(ok,msg)=>{if(!ok)throw Error(msg);checks++;};
window.acquireVsCodeApi=()=>({postMessage(m){
 if(m.type==='collapse'){if(m.collapsed)current.layout.collapsed[m.key]=true;else delete current.layout.collapsed[m.key];emit({type:'layout',revision,module:current.design.module,layout:current.layout});}
 if(m.type==='export')exported=m;
}});
const q=(s)=>Array.from(document.querySelectorAll(s));
const snapshot=()=>JSON.stringify({
 blocks:q('.node').map(n=>[n.dataset.node,n.getAttribute('transform'),n.querySelector('rect').getAttribute('width'),n.querySelector('rect').getAttribute('height')]),
 pins:q('.port-line').map(p=>[p.dataset.port,...['x1','y1','x2','y2'].map(a=>p.getAttribute(a))]),
 paths:q('.net-hit').map(p=>[p.parentElement.dataset.net,p.getAttribute('d')])
});
const exportAs=name=>{exported=undefined;document.querySelector('#diagram').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:100}));const action=q('#context button').find(b=>b.textContent===name);verify(!!action,name+' missing');action.click();verify(!!exported,name+' failed');return new DOMParser().parseFromString(exported.content,'application/xml');};
const RealWorker=window.Worker;let jobs=0,finished=0;
window.Worker=class extends RealWorker {constructor(...args){super(...args);jobs++;this.addEventListener('message',()=>finished++);}};
window.addEventListener('load',async()=>{
 const result=document.createElement('pre');result.id='smoke-result';document.body.append(result);
 try{
 const settled=async()=>{for(let i=0;i<1000;i++){if(!document.querySelector('#status').textContent.includes('Routing connections'))return;await new Promise(r=>setTimeout(r,10));}throw Error('routing timeout');};
 for(const f of fixtures){
  current=structuredClone(f);revision++;console.log("fixture",revision);emit({type:'design',revision,design:current.design,layout:current.layout,modules:[current.design.module],stale:false});
  await settled();verify(q('.net-hit').length===f.branches,'initial routes fixture '+revision+': '+q('.net-hit').length+'/'+f.branches);branches+=f.branches;
  const before=snapshot(),bottom=()=>q('.section-label').filter(t=>t.firstChild.textContent.includes('Interfaces'));
  const count=bottom().length;verify(count>0,'no bottom section');
  // Each individual section, all sections together, then restore.
  for(let i=0;i<count;i++){bottom()[i].dispatchEvent(new MouseEvent('click',{bubbles:true}));await settled();verify(snapshot()===before,'collapse changed routes/geometry');}
  verify(bottom().every(t=>t.firstChild.textContent.startsWith('▸')),'not collapsed');
  verify(q('.port-line.route-unavailable').length===0,'unavailable route');
  const xml=exportAs('Export draw.io');verify(!xml.querySelector('parsererror')&&xml.querySelectorAll('mxCell[edge="1"]').length>0,'draw.io');
  const svg=exportAs('Export SVG');verify(!svg.querySelector('parsererror')&&svg.querySelectorAll('.net').length>0,'SVG');
  for(let i=count-1;i>=0;i--){bottom()[i].dispatchEvent(new MouseEvent('click',{bubbles:true}));await settled();verify(snapshot()===before,'expand changed routes/geometry');}
  // Side/parameter sections may move anchors, but every branch must still render.
  const sides=()=>q('.section-label').filter(t=>/^[▾▸] (Inputs|Outputs|Signals|Parameters)$/.test(t.firstChild.textContent));
  for(let i=0;i<sides().length;i++){sides()[i].dispatchEvent(new MouseEvent('click',{bubbles:true}));await settled();verify(q('.net-hit').length===f.branches,'side collapse lost a route, fixture '+revision+' section '+i);sides()[i].dispatchEvent(new MouseEvent('click',{bubbles:true}));await settled();verify(q('.net-hit').length===f.branches,'side expand lost a route, fixture '+revision+' section '+i);}
 }
 const large=${JSON.stringify(large).replace(/</g,'\\u003c')},layout={positions:{},collapsed:{},masks:{}};
 const wait=async()=>{for(let i=0;i<500;i++){if(q('.net-hit').length===${rows})return;await new Promise(r=>setTimeout(r,20));}throw Error('large routes '+q('.net-hit').length);};
 console.log("large");jobs=0;finished=0;const start=performance.now();
 emit({type:'design',revision:++revision,design:large,layout,modules:['top'],stale:false});await wait();
 const built=performance.now(),lines=q('.net-hit'),count=jobs,svg=document.querySelector('#diagram');
 verify(count===1&&finished===1,'expected one background routing run');
 for(let i=0;i<200;i++){
  svg.dispatchEvent(new WheelEvent('wheel',{deltaY:i%2?10:-10,clientX:240,clientY:120,cancelable:true}));
  emit({type:'reveal',node:large.nodes[1+i%300].id});
 }
 verify(jobs===count&&q('.net-hit').every((line,i)=>line===lines[i]),'navigation rebuilt graph');
 const elapsed=performance.now()-built;
 layout.positions[large.nodes[1].id]={x:-8,y:0};
 emit({type:'layout',module:'top',revision,layout});await wait();verify(jobs===count+1,'edit did not trigger exactly one rebuild');
 result.textContent='PASS large 320 blocks, build '+Math.round(built-start)+'ms, 200 wheel + reveal events '+Math.round(elapsed)+'ms, '+jobs+' jobs including edit. '+fixtures.length+' diagrams, '+branches+' branches, '+checks+' assertions';
 }catch(e){result.textContent='FAIL '+e.stack;}
});
</script>`;
async function main(){
 try{
  const file=path.join(tmp,'smoke.html');fs.writeFileSync(file,html.replace('<script type="module"',script+'<script type="module"'));
  const args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--allow-file-access-from-files','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+path.join(tmp,'profile')];
  let report;
  if(process.env.PUPPETEER_CORE){
   // Optional CDP path also supports the standalone Chromium headless shell.
   const browser=await require(process.env.PUPPETEER_CORE).launch({executablePath:process.env.CHROMIUM||'chromium',headless:true,pipe:true,args:[...args,'--single-process','--no-zygote']});
   try{const page=await browser.newPage();page.on('console',m=>console.log(m.text()));page.on('pageerror',e=>console.error(e));await page.goto(pathToFileURL(file).href,{timeout:120000});await page.waitForFunction(()=>document.querySelector('#smoke-result')?.textContent,{timeout:120000});report=await page.$eval('#smoke-result',e=>e.textContent);}finally{await browser.close();}
  }else{
   const run=spawnSync(process.env.CHROMIUM||'chromium',['--headless',...args,'--virtual-time-budget=90000','--dump-dom',pathToFileURL(file).href],{encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024});
   if(run.error)throw run.error;
   report=run.stdout?.match(/<pre id="smoke-result">([\s\S]*?)<\/pre>/)?.[1];
   assert.ok(report,run.stderr?.slice(-2000)||'No renderer result');
  }
  console.log(report);assert.match(report,/^PASS/);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
