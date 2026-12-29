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

export {deck,locations,publish,topics};
