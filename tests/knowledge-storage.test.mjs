import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveAvatarCapabilities} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry,updateKnowledgeText,segmentCount,setKnowledgeEntryEnabled} from '../src/personal-knowledge.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {marketEntries,serviceTurnEstimate} from '../src/market-conversations.ts';
import {knowledgePolicy,knowledgeBlocked} from '../src/knowledge-policy.ts';
import {scopedKnowledgeBases,scopedOfficialKnowledge,knowledgeLinks} from '../src/knowledge-scope.ts';
import {documentSummary,recordKey} from '../src/resource-body.ts';
import {rankDocuments} from '../src/knowledge-rank.ts';
import {officialTerms} from '../src/official-knowledge.ts';
import {readServiceRetrieval} from '../src/service-retrieval.ts';
import {productKnowledgeMatches} from '../src/product-knowledge.ts';
import {resourceAccess,resourceAllowed} from '../src/resource-records.ts';
import {readMarketMatch} from '../src/knowledge-reader.ts';

function fixture(){
 let s=legacySeedStore();
 const owner=activeUser(s,'T001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,owner,{name:'知识测试',intro:'教学',visibility:'仅自己'});
 const avatarId=s.personal[owner.id].avatars.at(-1).id;
 s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 s=saveKnowledge(s,owner,{name:'资料库',intro:'仅本人可见的说明'});
 const base=knowledgeFor(s,owner)[0];
 for(const title of ['未授权','授权测试'])s=addKnowledgeEntry(s,owner,base.id,{sourceType:'手工文本',title,content:title+'正文：公平原则。'});
 const entry=knowledgeFor(s,owner)[0].entries[0];
 s=saveAvatarCapabilities(s,owner,avatarId,[base.id],[]);
 const grant={baseId:base.id,entryId:entry.id,updatedAt:entry.updatedAt};
 s=saveTrainingProduct(s,owner,{name:'税收辅导',description:'税收原则',avatarId,skillId:'builtin-outline',price:'1',
  policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]},knowledgeGrants:[grant]});
 const id=productsFor(s,owner)[0].id;
 const pending=changeTrainingProduct(s,owner,id,'submit');
 const published=reviewTrainingProduct(pending,admin,owner.id,id,true,'通过');
 return {owner,admin,base,entry,id,pending,published};
}

test('cold grant links admit only the current version and the correct audience',()=>{
 const {owner,admin,base,entry,pending,published}=fixture();
 const link={owner:owner.id,baseId:base.id,entryId:entry.id};
 assert.deepEqual(knowledgeLinks(pending,'S001'),[]);
 assert.deepEqual(knowledgeLinks(pending,admin.id),[link]);
 assert.deepEqual(knowledgeLinks(published,undefined),[link]);
 assert.equal(scopedKnowledgeBases(published,owner.id,owner.id)[0].entries.length,2);
 const [scoped]=scopedKnowledgeBases(published,'S001',owner.id);
 assert.deepEqual(scoped.entries.map(e=>e.id),[entry.id]);
 assert.equal(scoped.intro,'');
 const changed=updateKnowledgeText(published,owner,base.id,entry.id,{...entry,content:'版本变化'});
 assert.deepEqual(scopedKnowledgeBases(changed,'S001',owner.id),[]);
 assert.deepEqual(scopedKnowledgeBases(changed,admin.id,owner.id),[]);
});

test('a live library grant follows ordinary entries only and exact titles win across both readers',async()=>{
 const {owner,base,entry,published}=fixture();
 let s=updateKnowledgeText(published,owner,base.id,entry.id,{...entry,content:'更新的正文'});
 s=addKnowledgeEntry(s,owner,base.id,{sourceType:'手工文本',title:'授权测试附录',content:'授权测试'});
 const p=s.personal[owner.id],product={...p.trainingProducts[0],knowledgeGrants:[{baseId:base.id,entryId:'*',updatedAt:'live'}]};
 p.trainingProducts=[product];
 const links=new Set(),resources=resourceAccess(s,'S001',links);
 assert.equal(resourceAllowed({links,resources},recordKey('entry',owner.id,base.id,entry.id)),true);
 assert.equal(resourceAllowed({links,resources},recordKey('entry',owner.id,base.id+'-private',entry.id)),false);
 const scoped=scopedKnowledgeBases(s,'S001',owner.id);
 assert.equal(scoped[0].entries.length,3);
 const hits=productKnowledgeMatches(s,owner.id,product,'授权测试');
 assert.equal(hits.length,1);
 assert.equal(hits[0].exactTitle,true);
 assert.equal(hits[0].text,'更新的正文');
 assert.deepEqual(await readMarketMatch(s,{ownerId:owner.id,products:[product]},'授权测试'),hits[0]);
 const current=p.knowledgeBases[0].entries.find(e=>e.id===entry.id);
 current.sourceType='课程资料';
 assert.equal(productKnowledgeMatches(s,owner.id,product,'授权测试').some(h=>h.entryId===entry.id),false);
 assert.equal(scopedKnowledgeBases(s,'S001',owner.id)[0].entries.some(e=>e.id===entry.id),false);
});

test('indexed headers prevent duplicates, preserve metadata references and detach on replacement',()=>{
 const {owner,base,entry,published:s}=fixture();
 const actual=knowledgeFor(s,owner)[0];
 const summary=documentSummary('partition',{key:recordKey('entry',owner.id,base.id,entry.id),tag:'old',value:entry},knowledgePolicy(s,entry));
 const store={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:[{...actual,entries:[summary]}]}}};
 assert.equal(segmentCount(summary),entry.sections.length);
 assert.equal(addKnowledgeEntry(store,owner,base.id,entry),store);
 assert.equal(updateKnowledgeText(store,owner,base.id,entry.id,entry),store);
 const disabled=setKnowledgeEntryEnabled(store,owner,base.id,entry.id,false);
 assert.equal(knowledgeFor(disabled,owner)[0].entries[0].__learningRef,summary.__learningRef);
 const updated=updateKnowledgeText(store,owner,base.id,entry.id,{...entry,content:'修改内容'});
 assert.equal(knowledgeFor(updated,owner)[0].entries[0].__learningRef,undefined);
 assert.equal(knowledgeFor(updated,owner)[0].entries[0].sections[0].text,'修改内容');
});

test('public policy changes cannot expose cold text or a blocked title',()=>{
 const {published:s,entry}=fixture();
 const row={...entry,title:'标题需屏蔽'};
 const summarized=store=>documentSummary('partition',{key:recordKey('official','@official','base',row.id),tag:'old',value:row},knowledgePolicy(store,row));
 const changed={...s,safetyRules:[{id:'r',scope:'公开发布',term:'需屏蔽',enabled:true,updatedAt:''}]};
 assert.equal(knowledgeBlocked(changed,summarized(s)),true);
 assert.equal(knowledgeBlocked(changed,summarized(changed)),false);
 assert.equal(knowledgeBlocked(changed,summarized(changed),true),true);
 const store={...changed,officialKnowledge:[{id:'base',name:'课程',intro:'',visibility:'公开使用',enabled:true,entries:[summarized(changed)]}]};
 assert.deepEqual(scopedOfficialKnowledge(store,'S001')[0].entries,[]);
 assert.equal(scopedOfficialKnowledge(store,'A001')[0].entries.length,1);
});

test('retrieved excerpts are bound to the buyer, prompt and current publication',async()=>{
 const {published:s,owner,base,id,entry}=fixture();
 const service=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 const input='公平原则',buyer='S001';
 const retrieval=await readServiceRetrieval(s,service,buyer,input);
 assert.equal(retrieval.knowledge.entryId,entry.id);
 const quote=(store,who=buyer,query=input)=>serviceTurnEstimate(store,service,who,query,undefined,'课堂答疑',undefined,undefined,undefined,false,retrieval);
 assert.match(quote(s).answer,/授权测试正文/);
 assert.equal(quote(s,'S002'),undefined);
 assert.equal(quote(s,buyer,'不同问题'),undefined);
 assert.equal(quote(setKnowledgeEntryEnabled(s,owner,base.id,entry.id,false)),undefined);
});

test('streaming ranking keeps only the three best segments in stable title and section order',()=>{
 const terms=officialTerms('课程数据');
 const docs=Array.from({length:1000},(_,i)=>({baseId:'library',entry:{id:String(i),title:i===999?'课程数据':'内容',
  updatedAt:'v1',content:'课程数据',sections:[{label:'正文',text:'课程数据'}]}}));
 assert.deepEqual(rankDocuments(docs,terms).map(m=>m.entryId),['999','0','1']);
});
