import assert from 'node:assert/strict';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {publicationContentForArtifact} from '../src/learning-artifacts.ts';

const topics=['左连接','多列排序','分组过滤','窗口统计','事务保存点'];
const locations=[
 {source:'查询讲义.pdf',label:'连接'},{source:'查询讲义.pdf',label:'排序'},
 {source:'统计讲义.pdf',label:'统计'},{source:'统计讲义.pdf',label:'统计'},
 {source:'事务讲义.pdf',label:'回滚'}
];
function deck(refs=locations){
 const sources=refs.map(({source:material,label:section},i)=>({
  id:'D'+(i+1),material,section,text:'教师核对原文：'+topics[i]+'的使用条件。'
 }));
 const outline=topics.map((heading,i)=>({id:'K'+(i+1),parent:i?'K1':null,heading,
  text:heading+'的使用条件',source:sources[i].id,evidence:sources[i].text}));
 const body=outline.map(({id:topic,heading,text})=>({topic,heading,type:'concept',bullets:[text]}));
 if(refs!==locations)body[0].bullets=topics.map(s=>s+'与左连接的使用条件如何区别？请结合讲义中的案例，逐一解释判断依据及注意事项。');
 const slides=[
  {topic:'K1',type:'objective',heading:'学习目标',bulletTopics:outline.map(t=>t.id),bullets:topics.map(s=>'理解'+s)},
  ...body,
  {topic:'K5',type:'summary',heading:'要点回顾',bulletTopics:['K5','K2','K5'],bullets:['使用保存点','排序条件','回滚操作']}
 ];
 const result=readOutlineResult({kind:'课件PPT',sources},JSON.stringify({outline,slides}));
 assert.equal(result.issue,null);
 return result.output;
}
const publish=studio=>publicationContentForArtifact({kind:studio.kind,studio});

// Two five-lesson modules put the two comparisons on pages 3 and 9, just
// like the textbook replay, without requiring any downloaded textbooks.
export function comparisonDeck(){
 const names=['线性回归预测值','岭回归惩罚项','最小二乘拟合','岭回归','稀疏估计',
  '多分类概率','分类评估工具','逻辑回归分类','精确率与召回率','准确率计算'];
 const sources=names.map((name,i)=>({id:'D'+(i+1),material:i<4?'教材甲.pdf':'教材乙.pdf',
  section:name+'练习',text:'教师核对原文：本节介绍'+name+'的使用条件。'}));
 const outline=[];
 function add(heading,parent,i,text=sources[i].text){
  const id='K'+(outline.length+1);
  outline.push({id,parent,heading,text,source:sources[i].id,evidence:sources[i].text});
  return id;
 }
 const root=add('建模与评估',null,0,'“'+names[0]+'”和“'+names.at(-1)+'”分别属于哪个模块？');
 for(const at of [0,5]){
  const parent=add(at?'分类模型与指标':'回归目标与正则化',root,at,
   '“'+names[at]+'”与“'+names[at+4]+'”分别说明什么？两者有什么联系？');
  for(let i=at;i<at+5;i++)add(names[i],parent,i);
 }
 const slides=[
  {topic:'K3',type:'objective',heading:'学习目标',bulletTopics:['K3','K9'],bullets:['理解预测值','解释分类概率']},
  ...outline.map(({id:topic,heading,text})=>({topic,heading,type:'concept',bullets:[text]})),
  {topic:'K7',type:'summary',heading:'要点回顾',bulletTopics:['K7','K13'],bullets:['稀疏估计','准确率计算']}
 ];
 const result=readOutlineResult({kind:'课件PPT',sources},JSON.stringify({outline,slides}));
 assert.equal(result.issue,null);
 return result.output;
}

export {deck,locations,publish,topics};
