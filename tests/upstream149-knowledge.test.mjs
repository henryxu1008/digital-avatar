import test from 'node:test';
import {pdfFile} from './valid-pdf-fixture.mjs';
import {knowledgeFileHash,knowledgeFileKey,mergeKnowledgeFiles} from '../src/knowledge-file-dedupe.ts';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveKnowledge,addKnowledgeDocument,addKnowledgeEntry,knowledgeFor,duplicateKnowledgeUpload} from '../src/personal-knowledge.ts';
import {captureOfficialInteractionMemory,officialInteractionMemoriesFor} from '../src/official-interaction-memory.ts';
import {generateAvatarKnowledgeGraph} from '../src/avatar-knowledge-graph.ts';
import {visibleLibraryResult,rankedLibraryEntries} from '../src/school-knowledge-results.ts';
import {memoryModels} from '../server/memory-models.mjs';

test('an authenticated owner can add their own original scan, without creating text, segments or course provenance',()=>{
 let store=legacySeedStore();const user=activeUser(store,'S001');
 store=saveKnowledge(store,user,{name:'扫描资料',intro:''});const library=knowledgeFor(store,user)[0].id;
 const school={...store,school:{userId:user.id,school:'test'}};
 const pdf={originalSha256:'a'.repeat(64),title:'scan.pdf',sections:[{label:'第 1 页',text:'  '}],size:32,fileType:'pdf',
  asset:{kind:'pdf',originalName:'scan.pdf',size:32,id:'local-origin',publishedAt:'2026-01-01T00:00:00Z'}};
 const added=addKnowledgeDocument(school,user,library,pdf);
 assert.notEqual(added,school);const entry=knowledgeFor(added,user)[0].entries[0];
 assert.equal(entry.sourceType,'上传文件');assert.equal(entry.content,'');assert.deepEqual(entry.sections,[]);assert.equal(entry.courseId,undefined);
 const authoritative={...added,schoolAssets:{libraries:[{libraryId:library,revision:1,enabled:true,scope:'personal',canEdit:true}],resources:[{kind:'knowledge',resourceId:entry.id,canEdit:true,library:{libraryId:library,revision:1},file:{purpose:'knowledge',sha256:pdf.originalSha256},privateMeta:{kind:'knowledge',source:'上传文件'}}]}};
 assert.equal(addKnowledgeDocument(authoritative,user,library,pdf),authoritative);
 assert.notEqual(addKnowledgeDocument(authoritative,user,library,{...pdf,originalSha256:'b'.repeat(64)}),authoritative);
 assert.equal(duplicateKnowledgeUpload({...authoritative,school:{userId:'S002'}},user,library,pdf.originalSha256),false);
 const unrelated=saveKnowledge(authoritative,user,{name:'其他库',intro:''});
 const otherId=knowledgeFor(unrelated,user).find(k=>k.id!==library).id;
 assert.notEqual(addKnowledgeDocument(unrelated,user,otherId,pdf),unrelated);
 const unverified={...authoritative,schoolAssets:{...authoritative.schoolAssets,resources:[{...authoritative.schoolAssets.resources[0],canEdit:false}]}};
 assert.equal(duplicateKnowledgeUpload(unverified,user,library,pdf.originalSha256),false);
 assert.equal(addKnowledgeDocument(store,user,library,pdf),store);
 const wrong={...school,school:{userId:'different',school:'test'}};
 assert.equal(addKnowledgeDocument(wrong,user,library,pdf),wrong);
 assert.equal(addKnowledgeDocument(school,user,library,{...pdf,courseId:77777,material:pdf.title}),school);
 assert.equal(addKnowledgeDocument(school,user,library,{...pdf,asset:{...pdf.asset,kind:'docx'}}),school);
});
test('selection distinguishes same names, lengths, timestamps and types, and reselects identical bytes only once',async()=>{
 const first=pdfFile(''),second=Buffer.from(first);
 second[second.indexOf(Buffer.from('/MediaBox [0 0 300 300]'))+17]='1'.charCodeAt(0);
 const file=bytes=>new File([bytes],'scan.pdf',{type:'application/pdf',lastModified:10});
 const a=file(first),b=file(second),again=file(first);
 assert.equal(a.size,b.size);assert.equal(a.name,b.name);assert.equal(a.lastModified,b.lastModified);
 assert.notEqual(await knowledgeFileHash(a),await knowledgeFileHash(b));assert.equal(await knowledgeFileHash(a),await knowledgeFileHash(again));
 assert.notEqual(knowledgeFileKey(a),knowledgeFileKey(b));
 assert.deepEqual(await mergeKnowledgeFiles([a],[b,again],()=>''),{files:[a,b],duplicates:1});
 const store=legacySeedStore(),user=activeUser(store,'S001'),lib=saveKnowledge(store,user,{name:'plain',intro:''}),id=knowledgeFor(lib,user)[0].id;
 const input={sourceType:'手工文本',title:'same',content:'same'};
 const added=addKnowledgeEntry(lib,user,id,input);assert.equal(addKnowledgeEntry(added,user,id,input),added);
});
test('retrieval keeps the actual ranked quotes and ignores withdrawn or changed records',()=>{
 const candidates=[['a',4,'reference'],['b',2,'other words'],['c',1,'old'],['d',1,'elsewhere'],['e',1,'gone'],['f',1,'pending'],['b',2,'second citation']];
 const items=candidates.map(([resourceId,revision,text],i)=>({resourceId,revision,text,title:resourceId,location:'p.'+i,score:9-i}));
 const resources=candidates.slice(0,6).map(([resourceId,revision])=>({resourceId,revision:resourceId==='c'?2:revision,library:{libraryId:resourceId==='d'?'other':'mine'},available:resourceId!=='e',indexed:resourceId!=='f'}));
 const result=visibleLibraryResult({mode:'hybrid',degraded:[],items},'mine',resources);
 assert.deepEqual(result.items,[items[0],items[1],items[6]]);assert.deepEqual(rankedLibraryEntries([{id:'b'},{id:'c'},{id:'a'}],result),[{id:'a'},{id:'b'}]);
});
test('publishing a managed avatar does not save private visitor replies or reinstate old browser summaries',()=>{
 const store={platformAgents:[{id:'agent',interactionMemoryEnabled:true}],platformServices:[{id:'s',agentId:'agent',published:true}],
  officialInteractionMemories:[{serviceId:'s',participantId:'p',enabled:true,content:'old'}]};
 for(const s of [store,{...store,school:{userId:'p'}}]){
  assert.equal(captureOfficialInteractionMemory(s,'s','p','p','unverified','private','reply'),s);
  assert.deepEqual(officialInteractionMemoriesFor(s,'s','p'),[]);
 }
});
test('multi-root graph and six-level layouts keep visible headings separate; relationships must point to their actual source labels',()=>{
 const sources=[{id:'library',name:'Library',entries:[
  {id:'a',title:'Alpha',content:'# A heading\n# B heading',enabled:true},
  {id:'b',title:'Beta',content:'B body',enabled:true}]}];
 const first=generateAvatarKnowledgeGraph(sources),topic=first.nodes.find(n=>n.label==='Alpha');
 assert.equal(first.edges.filter(e=>e.from===topic.id&&e.label==='包含').length,2);
 const chain=['first','second','third','fourth','fifth','sixth'],point=(label,source='S1')=>({source,label});
 const concepts=[...chain.map(label=>({...point(label),summary:label})),{...point('onlySecond','S2'),summary:'second document'},point('onlySecond')];
 const relations=chain.slice(1).map((label,i)=>({from:point(chain[i]),to:point(label),label:'next'}));
 relations.push({from:point('onlySecond'),to:point('first'),label:'wrong source'},{from:point('third','S001'),to:point('sixth'),label:'bad alias'},{from:point('sixth'),to:point('onlySecond','S2'),label:'valid'});
 const graph=generateAvatarKnowledgeGraph(sources,{concepts,relations});
 assert.equal(graph.status,'待审核');assert.equal(graph.edges.some(e=>['wrong source','bad alias'].includes(e.label)),false);
 assert.deepEqual(graph.edges.find(e=>e.label==='valid').sources.map(s=>s.entryId),['a','b']);
 const points=graph.nodes.filter(n=>chain.includes(n.label)).map(n=>JSON.stringify(n.position));
 assert.equal(new Set(points).size,chain.length);
});
test('vector batch results are ordered by input index, normalized and require exact complete dimensions; school unmetered endpoint is never called',async()=>{
 let rows,calls=0,keyReads=0;
 const make=env=>memoryModels({credential:async()=>{keyReads++;return {token:'test-local-token'}},callModel:assert.fail,timeoutMs:n=>n,env,fetcher:async()=>{calls++;return Response.json({data:rows})}});
 const route={vector:{provider:'OpenAI',model:'fixture'}},run=make({});
 rows=[{index:1,embedding:[3,4]},{index:0,embedding:[0,2]}];
 assert.deepEqual(await run(route,'vector',['one','two']),[[0,1],[0.6,0.8]]);
 for(const invalid of [[rows[0]], [rows[0],rows[0]], [{embedding:[0,2]},rows[0]], [rows[1],{index:1,embedding:[1]}],[rows[1],{index:1,embedding:[null,0]}]]){
  const prior=rows;rows=invalid;await assert.rejects(run(route,'vector',['one','two']),e=>e.status===502);rows=prior;
 }
 rows=[{embedding:[0,2]}];assert.deepEqual(await run(route,'vector','one'),[0,1]);
 const count=calls,keys=keyReads;await assert.rejects(make({PILOT_ISOLATION:'true'})(route,'vector','one'),e=>e.status===503);assert.equal(calls,count);assert.equal(keyReads,keys);
});
