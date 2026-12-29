import test from 'node:test';
import assert from 'node:assert/strict';
import {studioSystem} from '../shared/studio-format.mjs';
import {readOutlineResult,outlineInputIssue,outlinePrompt} from '../shared/studio-outline.mjs';
import {outlineText,studioReviewText} from '../src/studio-outline.ts';
import {publicationContentForArtifact,studioOutputFromPublication} from '../src/learning-artifacts.ts';

const sources=[{id:'D1',material:'教学大纲',section:'第一节',text:'本课程共计 64 学时，含实践。课堂涵盖统计分析、模型训练与结果评价。'}];
const outline=['课程概览','统计分析','模型训练','结果评价'].map((heading,i)=>({
 id:'K'+(i+1),heading,text:'按教学计划安排课堂和实践。',source:'D1',evidence:sources[0].text,parent:[null,'K1','K1','K2'][i]
}));
const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
const slides=nodes.map(({topic,heading,text},i)=>({topic,heading,bullets:[text],type:['objective','concept','example','summary'][i]}));
const map={outlineVersion:2,question:'生成思维导图',kind:'思维导图',sources,goal:'掌握实践内容',difficulty:'基础',mode:'课前预习'};
const ppt={...map,kind:'课件PPT',question:'生成课件PPT'};
const parse=(input,data)=>readOutlineResult(input,JSON.stringify(data));

test('map prompt and saved text include parent links even for interleaved siblings',()=>{
 assert.match(studioSystem(map.kind),/"parent":null/);
 assert.match(outlinePrompt(map),/"parent":"K1"/);
 assert.match(outlinePrompt(ppt),/"bullets"/);
 assert.match(outlinePrompt(ppt),/同一段引文.*同单位数据.*不补造数据/);
 assert.doesNotMatch(outlinePrompt(map),/同单位数据/);
 const result=parse(map,{outline,nodes});
 assert.equal(result.issue,null);
 assert.deepEqual(result.output.cards.map(c=>c.parent),[null,0,0,1]);
 const text=outlineText(result.output);
 assert.match(text,/^- 课程概览/m);
 assert.match(text,/^  - 统计分析/m);
 assert.match(text,/^    - 结果评价/m);
 assert.ok(text.indexOf('结果评价')<text.indexOf('模型训练'));
 assert.match(text,/来源：教学大纲 · 第一节/);
});

test('an existing outline is revalidated and cannot be replaced in a new response',()=>{
 const input={...ppt,outline};
 assert.equal(outlineInputIssue(input),null);
 assert.ok(outlineInputIssue({...input,outlineVersion:3}));
 assert.ok(outlineInputIssue({...input,sources:[{...sources[0],text:'新教材内容'}]}));
 assert.ok(outlineInputIssue({...input,kind:'记忆闪卡'}));
 assert.ok(outlineInputIssue({...map,sources:[{...sources[0],text:'甲 乙 丙'}]}));
 assert.ok(parse(input,{outline,slides}).issue);
 const result=parse(input,{slides});
 assert.equal(result.issue,null);
 assert.equal(result.output.cards[0].source,'教学大纲');
 assert.deepEqual(result.output.outline,outline);
 assert.deepEqual(result.output.slides,slides);
 assert.match(outlineText(result.output),/课程概览/);
 assert.equal(parse({...map,outline},{nodes}).issue,null);
});

test('reject broken trees, missing evidence, invalid or duplicated topic mappings and cross-kind payloads',()=>{
 for(const change of [{parent:'K2'},{parent:undefined},{id:'K4'},{source:'D2'},{evidence:'编造原文依据'},{text:'本课程共计 640 学时'}]){
  assert.ok(parse(map,{outline:[{...outline[0],...change},...outline.slice(1)],nodes}).issue);
 }
 for(const change of [{parent:null},{parent:'K4'},{heading:outline[0].heading}]){
  assert.ok(parse(map,{outline:[outline[0],{...outline[1],...change},...outline.slice(2)],nodes}).issue);
 }
 assert.ok(parse(map,{outline,nodes:nodes.slice(1)}).issue);
 assert.ok(parse(map,{outline,nodes:[nodes[1],...nodes.slice(1)]}).issue);
 assert.ok(parse(map,{outline,slides}).issue);
 assert.ok(parse(ppt,{outline,nodes}).issue);
 assert.ok(parse(map,{cards:nodes}).issue);
 assert.ok(parse(map,{outline,nodes:[{...nodes[0],text:'本课程共计 640 学时'},...nodes.slice(1)]}).issue);
});

test('PPT requires objective, summary, known topics and short supported bullet points',()=>{
 assert.equal(parse(ppt,{outline,slides}).issue,null);
 for(const change of [{type:'summary'},{topic:'K9'},{bullets:[]},{bullets:['a'.repeat(1800)]},{bullets:['本课程共计 640 学时']},{bullets:['没有','没有']}]){
  assert.ok(parse(ppt,{outline,slides:[{...slides[0],...change},...slides.slice(1)]}).issue);
 }
 assert.ok(parse(ppt,{outline,slides:[...slides.slice(0,-1),{...slides.at(-1),type:'concept'}]}).issue);
});

test('legacy artifacts keep their heading order and hierarchy in bounded follow-up prompts',()=>{
 const flat={kind:'思维导图',cards:nodes.map(n=>({...n,source:'教材',label:'第一章'}))};
 assert.equal(outlineText(flat).split('\n').filter(s=>s.startsWith('- ')).length,4);
 const saved={kind:flat.kind,cards:flat.cards.map((c,i)=>({...c,parent:[null,0,0,1][i],text:'内容'.repeat(600)}))};
 const review=studioReviewText({studio:saved,content:'历史扁平文本'}).slice(0,1800);
 assert.match(review,/^    - 结果评价/m);
 assert.ok(review.includes('模型训练'));
 assert.match(studioReviewText({studio:{...saved,kind:ppt.kind}}).slice(0,1800),/第 4 页 · 结果评价/);
 assert.equal(studioReviewText({content:'普通笔记'}),'普通笔记');
});

for(const [input,rendering] of [[map,{nodes}],[ppt,{slides}]])test(input.kind+' publishes only the visible topics and references',()=>{
 const output=parse(input,{outline,...rendering}).output;
 const content=publicationContentForArtifact({studio:{...output,sourceDigest:'private',coverage:{files:[{material:'unselected'}]}}});
 assert.doesNotMatch(content,/outline|nodes|slides|private|unselected|evidence|64 学时/);
 const cards=output.cards.map(({evidence,...card})=>card);
 assert.deepEqual(studioOutputFromPublication(content),{kind:input.kind,cards});
 assert.equal(publicationContentForArtifact({studio:{kind:input.kind,cards:output.cards}}),content);
 assert.equal(output.cards[0].evidence,sources[0].text);
});
