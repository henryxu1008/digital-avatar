import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {summarize} from '../src/learning-summary.ts';
import {saveCommunityWork} from '../src/community.ts';
import {addKnowledgeEntry,knowledgeFor,knowledgeRefreshSource,knowledgeSourceChoices,refreshKnowledgeEntry,saveKnowledge} from '../src/personal-knowledge.ts';

const card={id:'shared',sourceId:'lesson',title:'小测',materials:[],createdAt:'2026-01-05T00:00:00Z',
 kind:'自测题',content:'  原文摘要  ',studio:{kind:'自测题',cards:[],quiz:[{question:'测试题',options:['甲','乙'],answer:'甲',source:'来源',label:'第1页',explanation:'完整解析'}]}};
const summary=(row,tag='v1')=>summarize('space','artifact:["S001","shared"]',tag,row);
function replace(s,row){
 return {...s,personal:{...s.personal,S001:{...s.personal.S001,learningArtifacts:[row]}}};
}

test('community publication refuses an indexed quiz without its full explanation',()=>{
 const s=replace(legacySeedStore(),summary(card)),user=activeUser(s,'S001');
 const input={sourceType:'学习产物',sourceId:card.id,title:'小测',description:'学习作品'};
 assert.equal(saveCommunityWork(s,user,{...input,sourceContent:'伪造内容'}),s);
 const loaded=replace(s,card);
 const next=saveCommunityWork(loaded,user,input);
 assert.match(next.communityWorks[0].content,/解析：完整解析/);
 assert.doesNotMatch(next.communityWorks[0].content,/原文摘要/);
});

test('knowledge snapshots compare trimmed artifact text without importing empty or stale bodies',()=>{
 let s=replace(legacySeedStore(),summary(card));
 const user=activeUser(s,'S001'),other=activeUser(s,'S002');
 s=saveKnowledge(s,user,{name:'学习资料',intro:''});
 const base=knowledgeFor(s,user)[0],input={sourceType:'学习产物',sourceId:card.id};
 assert.equal(addKnowledgeEntry(s,user,base.id,input),s);
 s=addKnowledgeEntry(replace(s,card),user,base.id,input);
 const saved=knowledgeFor(s,user)[0].entries[0];
 assert.equal(saved.content,'原文摘要');
 assert.equal(JSON.stringify(saved).includes('__learningRef'),false);
 const entryState=state=>knowledgeRefreshSource(state,user,base.id,saved.id);
 const refresh=state=>refreshKnowledgeEntry(state,user,base.id,saved.id,saved.updatedAt);
 s=replace(s,summary(card));
 const {sources,matches}=knowledgeSourceChoices(s,user);
 const source=sources.find(x=>x.sourceType==='学习产物'&&x.sourceId===card.id);
 assert.ok(matches(source,saved.content));
 assert.equal(entryState(s),undefined);
 const edited={...card,content:'  新的内容  '};
 s=replace(s,summary(edited,'v2'));
 assert.equal(entryState(s)?.kind,'personal');
 assert.equal(knowledgeRefreshSource(s,other,base.id,saved.id),undefined);
 assert.equal(refresh(s),s);
 const updated=refresh(replace(s,edited));
 assert.equal(knowledgeFor(updated,user)[0].entries[0].content,'新的内容');
 assert.equal(entryState(replace(updated,summary(edited,'v2'))),undefined);
 assert.equal(knowledgeSourceChoices(replace(updated,{...edited,courseId:99999}),user).sources.some(x=>x.sourceId===card.id),false);
});

test('the evidence picker renders one page without reading bodies and honors selections on other pages',async()=>{
 const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 try{
  const {ExperimentSubmissionFields}=await server.ssrLoadModule('/src/experiment-submission-fields.tsx');
  const {MANAGEMENT_PAGE_SIZE}=await server.ssrLoadModule('/src/management-pagination.tsx');
  const options=Array.from({length:1800},(_,i)=>({id:String(i),title:'条目 '+i,kind:'自测题',
   get content(){throw Error('content must be read only at submission')}}));
  const render=artifactIds=>renderToStaticMarkup(createElement(ExperimentSubmissionFields,{
   value:{artifactIds,result:'',retained:[],files:[]},options,acceptance:'验收',onChange(){} }));
  const picker=render(['0','1796','1797','1798','1799']);
  assert.equal((picker.match(/type="checkbox"/g)||[]).length,MANAGEMENT_PAGE_SIZE);
  assert.equal((picker.match(/<input[^>]+type="checkbox"[^>]+disabled/g)||[]).length,MANAGEMENT_PAGE_SIZE-1);
  assert.match(picker,/条目 0 /);
  assert.doesNotMatch(picker,/条目 1799/);
  assert.match(picker,/下一页/);
  assert.doesNotMatch(render(['1796','1797','1798','1799']),/<input[^>]+type="checkbox"[^>]+disabled/);
 }finally{await server.close()}
});
