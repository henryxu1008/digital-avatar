import assert from 'node:assert/strict';
import test from 'node:test';
import {directedLayout} from '../src/directed-layout.ts';
import {arrangeTopics,branchCurve,mapAncestors,mapBounds,mapTopics} from '../src/studio-map-layout.ts';

const directions=['LR','TB','center'];
const cards=parents=>parents.map((parent,i)=>({
 heading:'主题'+i,text:'说明'+i,source:'教材',label:'第一章',parent
}));
// Siblings and descendants are intentionally interleaved in model order.
const tree=()=>cards([null,0,0,1,2,3,0,1]);
const indices=rows=>rows.map(row=>row.index);

test('reviewed textbook siblings follow teaching order in each orientation and after folding a module',()=>{
 const topics=mapTopics(cards([null,0,1,1,1,1,1,0,7,7,7,7,7,0,13,13]));
 for(const direction of directions)for(const closed of [new Set(),new Set([7])]){
  const rows=arrangeTopics(topics,direction,closed);
  checkBoxes(rows);
  for(const parent of [0,1,7,13]){
   const siblings=rows.filter(r=>r.parent===parent);
   for(const peers of [siblings.filter(r=>r.x>=0||direction!=='center'),siblings.filter(r=>r.x<0&&direction==='center')]){
    const axis=direction==='TB'?'x':'y';
    assert.deepEqual(indices(peers.toSorted((a,b)=>a[axis]-b[axis])),indices(peers),direction+' parent '+parent);
   }
  }
 }
});

function checkBoxes(rows){
 const {left,right,top,bottom}=mapBounds(rows);
 assert.ok([left,right,top,bottom].every(Number.isFinite));
 for(const [i,a] of rows.entries()){
  assert.ok(left<=a.x-a.width/2&&a.x+a.width/2<=right);
  assert.ok(top<=a.y-a.height/2&&a.y+a.height/2<=bottom);
  for(const b of rows.slice(i+1)){
   assert.ok(Math.abs(a.x-b.x)>=(a.width+b.width)/2||Math.abs(a.y-b.y)>=(a.height+b.height)/2,
    'Overlapping topics '+a.index+' and '+b.index);
  }
 }
}

test('map preserves adjacency, ancestors and branch identity without editing the source cards',()=>{
 const input=tree(),before=structuredClone(input);
 const topics=mapTopics(input);
 assert.deepEqual(topics.map(t=>t.children),[[1,2,6],[3,7],[4],[5],[],[],[],[]]);
 assert.deepEqual(topics.map(t=>t.depth),[0,1,1,2,2,3,1,2]);
 assert.deepEqual(topics.map(t=>t.branch),[0,0,1,0,1,0,2,0]);
 assert.deepEqual(mapAncestors(topics,5),[0,1,3]);
 assert.deepEqual(mapAncestors(topics,4),[0,2]);
 assert.deepEqual(mapAncestors(topics,0),[]);
 assert.deepEqual(input,before);
});

test('titles wrap at grapheme boundaries and retain a full legacy 100-character heading',()=>{
 const name='甲'.repeat(12)+'👩‍💻'+'乙'.repeat(12)+'e\u0301'+'丙'.repeat(12);
 const legacy='概念'.repeat(50);
 const [root,child,huge]=mapTopics([name,legacy,'长'.repeat(119)+'🚀尾'].map((heading,i)=>({heading,parent:i?0:null})));
 assert.deepEqual(root.lines,['甲'.repeat(12)+'👩‍💻','乙'.repeat(12)+'e\u0301','丙'.repeat(12)]);
 assert.equal(child.lines.join(''),legacy);
 assert.ok(child.lines.length>1&&child.height>root.height);
 assert.ok(huge.lines.at(-1).endsWith('…'));
 assert.doesNotMatch(huge.lines.join(''),/[\ud800-\udfff]/u);
});

for(const direction of directions)test('map '+direction+' positions complete branches, clips curves at cards and collapses descendants',()=>{
 const input=tree();
 input[2].heading='长分支标题'.repeat(10);
 const topics=mapTopics(input),original=structuredClone(topics);
 const rows=arrangeTopics(topics,direction,new Set());
 assert.deepEqual(indices(rows),indices(topics));
 assert.deepEqual([rows[0].x,rows[0].y],[0,0]);
 checkBoxes(rows);
 for(const b of rows.slice(1)){
  const a=rows[b.parent],vertical=direction==='TB';
  const sign=direction==='center'&&b.branch%2===1?-1:1;
  if(vertical)assert.ok(a.y+a.height/2<b.y-b.height/2);
  else assert.ok(sign*(b.x-a.x)>(a.width+b.width)/2);
  const points=branchCurve(a,b,vertical).match(/-?\d+(?:\.\d+)?/gu).map(Number);
  assert.equal(points.length,8);
  assert.deepEqual(points.slice(0,2),vertical?[a.x,a.y+a.height/2]:[a.x+sign*a.width/2,a.y]);
  assert.deepEqual(points.slice(-2),vertical?[b.x,b.y-b.height/2]:[b.x-sign*b.width/2,b.y]);
 }
 const closed=new Set([1,3]);
 const collapsed=arrangeTopics(topics,direction,closed);
 assert.deepEqual(indices(collapsed),[0,1,2,4,6]);
 checkBoxes(collapsed);
 if(direction==='center')for(const t of collapsed)assert.equal(Math.sign(t.x),Math.sign(rows[t.index].x));
 assert.deepEqual([...closed],[1,3]);
 assert.deepEqual(indices(arrangeTopics(topics,direction,new Set([3]))),[0,1,2,3,4,6,7]);
 assert.deepEqual(indices(arrangeTopics(topics,direction,new Set([0]))),[0]);
 assert.deepEqual(arrangeTopics(topics,direction,new Set()),rows);
 assert.deepEqual(topics,original);
});

test('legacy flat cards and malformed parents remain visible as unconnected peers',()=>{
 for(const parents of [
  [undefined,undefined,undefined],[0,0,0],[null,0,undefined],[null,0,null],
  [null,2,1],[null,0,2],[null,0,-1],[null,0,0.5],[null,0,'0'],[null,0,99]
 ]){
  const input=cards(parents),before=structuredClone(input),topics=mapTopics(input);
  assert.ok(topics.every(t=>!t.root&&t.parent===null&&!t.children.length&&t.depth===0));
  assert.deepEqual(mapAncestors(topics,2),[]);
  for(const direction of directions){
   const rows=arrangeTopics(topics,direction,new Set([0,1]));
   assert.deepEqual(indices(rows),[0,1,2]);
   checkBoxes(rows);
  }
  assert.deepEqual(input,before);
 }
 assert.deepEqual(arrangeTopics([], 'center',new Set()),[]);
});

test('knowledge graph routes preserve opaque IDs, link order and translated label sizes',()=>{
 // The first two pairs would share an edge key if passed through with a raw
 // graphlib delimiter instead of the internal numeric IDs.
 const pairs=[['a\u0001b','c'],['a','b\u0001c'],['__proto__','constructor'],['toString','讲义 / #1 · 🌏']];
 const nodes=pairs.flat().map(id=>({id,width:188,height:62}));
 const edges=pairs.map(([source,target],i)=>({source,target,label:{width:44+i*12,height:22,labelpos:'c'}}));
 for(const rankdir of ['LR','TB']){
  const options={rankdir,ranksep:60,nodesep:34,edgesep:20,marginx:16,marginy:16};
  const before=structuredClone({nodes,edges,options});
  const {points,width,height,routes}=directedLayout(nodes,edges,options);
  assert.deepEqual({nodes,edges,options},before);
  assert.equal(points.size,nodes.length);
  assert.equal(routes.length,edges.length);
  const axis=rankdir==='LR'?'x':'y';
  for(const [i,{source,target,label}] of edges.entries()){
   const start=points.get(source),end=points.get(target),route=routes[i];
   assert.deepEqual([start.id,end.id],[source,target]);
   assert.deepEqual([route.width,route.height],[label.width,label.height]);
   assert.ok(route.points.length>=2);
   assert.ok(route.points.every(p=>p.x>=0&&p.x<=width&&p.y>=0&&p.y<=height));
   assert.ok(start[axis]<route[axis]&&route[axis]<end[axis]);
   const cross=axis==='x'?'y':'x';
   assert.equal(route.points[0][cross],start[cross]);
   assert.equal(route.points.at(-1)[cross],end[cross]);
  }
 }
});
