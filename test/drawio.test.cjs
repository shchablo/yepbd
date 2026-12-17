const {test}=require('node:test');const assert=require('node:assert/strict');
const {drawioDocument}=require('../dist/host/drawio');
const block=(id,x,y,side=1)=>({id,name:id,type:'type',x,y,w:8,h:6,dashed:false,labels:[{text:id,x:10,y:19,align:'start',kind:'name'}],pins:[{id:id+'.pin',name:'pin',anchor:{x:side===1?9:side===-1?-1:4,y:side===2?7:2,side}}]});
const branch=(a,b,points)=>({source:a+'.pin',target:b+'.pin',points:points.map(([x,y])=>({x,y}))});
const net=(branches,extra={})=>({id:'n',name:'bus<&"',range:'[null,null]',uncertain:false,bus:true,branches,...extra});
test('editable draw.io layers, grouped port terminals and escaped labels; fanout emits one shared trunk',()=>{
 const blocks=[block('a',0,0),block('b',20,0,-1),block('c',20,10,-1)];
 const xml=drawioDocument('top<&',blocks,[net([branch('a','b',[[9,2],[19,2]]),branch('a','c',[[9,2],[14,2],[14,12],[19,12]])])]);
 assert.match(xml,/value="Connections" parent="0"/);assert.match(xml,/value="Blocks" parent="0"/);assert.match(xml,/name="top&lt;&amp;"/);
 assert.equal([...xml.matchAll(/edge="1" parent="1" source="(\d+)" target="(\d+)"/g)].length,3);
 assert.equal([...xml.matchAll(/shape=ellipse;html=0;strokeColor=none;fillColor=#237a91/g)].length,1);
 assert.match(xml,/net="bus&lt;&amp;&quot;"/);assert.match(xml,/<Array as="points">/);assert.match(xml,/strokeWidth=2.5/);assert.doesNotMatch(xml,/html=1;|<script/);
});
test('independent crossing nets and disjoint range buckets never get a false junction',()=>{
 const blocks=[block('a',0,0),block('b',20,0,-1),block('c',10,-12,2),block('d',10,10,2)];
 const n1=net([branch('a','b',[[9,2],[19,2]])]);const n2=net([branch('c','d',[[14,-5],[14,18],[14,17]])],{id:'m',name:'unknown',range:'[[0,3],[0,3]]',uncertain:true,bus:false});
 // Deliberate crossing of another net; no common vertex is created between buckets.
 n2.branches[0].points=[{x:14,y:-5},{x:14,y:17}];
 const xml=drawioDocument('top',blocks,[n1,n2],'partial RTL analysis');assert.equal((xml.match(/edge="1"/g)||[]).length,2);assert.doesNotMatch(xml,/shape=ellipse/);assert.match(xml,/dashed=1;dashPattern=4 3;/);assert.match(xml,/partial RTL analysis/);assert.match(xml,/ranges="\[\[0,3\],\[0,3\]\]"/);
});
test('negative positions and literal text are safely exported without raw markup',()=>{
 const b=block('a<script>',-20,-10,2);b.labels.push({text:'W = "<x>&\n\u0000',x:10,y:50,align:'start',kind:'param'});
 const xml=drawioDocument('top', [b], []);assert.doesNotMatch(xml,/x="-\d|y="-\d|<script>|\u0000/);assert.match(xml,/W = &quot;&lt;x&gt;&amp;&#10;/);assert.match(xml,/container=1/);assert.match(xml,/width="2" height="16"/);
});
