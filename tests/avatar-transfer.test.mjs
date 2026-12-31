import assert from 'node:assert/strict';
import test from 'node:test';
import {legacySeedStore} from './legacy-demo-store.ts';
import {
 avatarSourceSpace,avatarTransferMaxBytes,makeAvatarTransfer,parseAvatarTransfer,
} from '../src/avatar-transfer.ts';
import {inventoryPersonal,privateText,readAvatarOriginal} from '../src/local-inventory.ts';
import {makeSkillPackage,importSkillPackage} from '../src/skill-package.ts';
import {StoreConflict} from '../src/history-storage.ts';

const source={space:'a'.repeat(64),legacyId:101};
const fields={name:'学习伙伴',intro:'',identity:'',style:'',values:'',boundaries:''};
const item={source,fields,omitted:['技能包','记忆']};
const wire=makeAvatarTransfer([item]);

test('portable avatar text admits only the declared fields, bounded identifiers and category labels',()=>{
 assert.deepEqual(parseAvatarTransfer(JSON.stringify(wire)),wire);
 const second={...item,source:{...source,legacyId:102}};
 assert.equal(parseAvatarTransfer(JSON.stringify(makeAvatarTransfer([item,second]))).items.length,2);
 const invalid=[
  {...wire,format:'old'}, {...wire,owner:'S001'}, {...wire,items:[]},
  {...wire,items:[item,item]}, {...wire,items:[item,{...second,source:{space:'b'.repeat(64),legacyId:102}}]},
  ...[
   {...item,visibility:'公开'}, {...item,omitted:['untrusted text']}, {...item,omitted:['头像','头像']},
   ...[{...source,role:'教师端'},{...source,space:'A'.repeat(64)},{...source,legacyId:0},
    {...source,legacyId:1.2},{...source,legacyId:Number.MAX_SAFE_INTEGER+1}].map(source=>({...item,source})),
   ...[{role:'管理端'},{name:''},{name:'    '},{name:'a'.repeat(61)},{intro:'a'.repeat(301)},
    {identity:'a'.repeat(1001)},{style:'\u0000'},{values:'\udfff'},{boundaries:undefined}]
     .map(patch=>({...item,fields:{...fields,...patch}})),
  ].map(row=>({...wire,items:[row]})),
 ];
 for(const data of invalid)assert.throws(()=>parseAvatarTransfer(JSON.stringify(data)),/格式无效/);
 assert.throws(()=>parseAvatarTransfer('{'),/格式无效/);
 assert.throws(()=>parseAvatarTransfer('甲'.repeat(avatarTransferMaxBytes/2)),/过大/);
});

test('source alias is stable across repeat exports but unique to site, project, installation, owner and role',()=>{
 const input=['https://workspace.test','project-a','device-a','S001','学生端'];
 const first=avatarSourceSpace(...input);
 assert.match(first,/^[0-9a-f]{64}$/);
 assert.equal(avatarSourceSpace(...input),first);
 const variants=input.map((_,index)=>avatarSourceSpace(...input.map((v,i)=>i===index?v+'-2':v)));
 assert.equal(new Set([first,...variants]).size,6);
});

test('local inventory distinguishes missing originals, sample records and unresolved grants without disclosing content',async()=>{
 const store=legacySeedStore(),u=store.users[0],p=store.personal[u.id],a=p.avatars[0];
 Object.assign(a,{knowledgeIds:['k'],officialKnowledgeIds:['unavailable'],image:'secret-image',mcpTools:[{secret:'token'}],
  knowledgeGraph:{private:'secret-graph'},childAgentIds:[999],visibility:'公开'});
 p.avatars.push({...a,name:'x'.repeat(61),id:102});
 p.trainingProducts=[{avatarId:101}];
 p.trainingOrders=[{buyerId:'S001',price:'secret-price'}];
 p.studioTasks=[{batchId:'demo-artifact-v1-123'}];
 const file=(id,size)=>({id,sourceType:'上传文件',sourceMaterials:[],createdBy:u.id,asset:{id,size}});
 p.knowledgeBases=[{id:'k',entries:[
  file('exists',4),file('empty',0),file('missing',4),file('truncated',12),file('error',7),
  {...file('example',10),asset:{demo:true}}, {id:'demo-kb-v1-row',sourceType:'上传文件',sourceMaterials:[],createdBy:u.id},
  {id:'unavailable',sourceType:'课程资料',sourceMaterials:['file'],courseId:99999,content:'secret-body',asset:{id:'revoked',size:10}},
  {id:'other',createdBy:'T001',sourceType:'手工文本',sourceMaterials:[]},
 ]}];
 p.skills=[{id:'demo-skill-unavailable',avatarIds:[101],skillPackage:{files:[
  {content:'skill-asset:v1:'+'0'.repeat(64)},{content:'secret-skill'},
 ]}}];
 const before=structuredClone(store),reads=[];
 const {counts,avatars}=await inventoryPersonal(store,u,()=>{},async id=>{
  reads.push(id);
  if(id==='error')throw Error('read failed');
  return {exists:4,empty:0,truncated:2}[id];
 },async()=>{throw Error('unavailable')});
 assert.deepEqual(store,before);
 assert.deepEqual(reads,['exists','empty','missing','truncated','error']);
 assert.deepEqual(counts,{avatars:2,unresolved:1,entries:9,unknownCreator:1,otherCreator:1,examples:2,pending:1,
  files:8,unavailable:6,skills:1,demoSkills:1,notes:1,artifacts:0,tasks:1,demoTasks:1,orders:1});
 assert.equal(avatars[1].fields,undefined);
 const {fields,omitted}=avatars[0];
 assert.deepEqual(fields,privateText(a));
 assert.deepEqual(new Set(omitted),new Set([
  '知识库','官方知识库','知识图谱','技能包','子分身','头像','音色绑定','记忆','MCP 工具','分享授权','公开服务','缺失的关联','授权待核实',
 ]));
 assert.doesNotMatch(JSON.stringify(makeAvatarTransfer([{source,fields,omitted}])),/S001|secret|token|公开"|教师端|乙的实训伙伴/);
});

test('ambiguous identities, disabled actors, wrong roles and changes during reads stop the inventory',async()=>{
 const s=legacySeedStore(),u=s.users[0],p=s.personal[u.id];
 const scan=()=>inventoryPersonal(s,u,()=>{});
 await assert.rejects(inventoryPersonal(s,{...u,role:'教师端'},()=>{}),StoreConflict);
 await assert.rejects(inventoryPersonal(s,s.users.find(a=>a.id==='A001'),()=>{}),StoreConflict);
 u.status='停用';
 await assert.rejects(scan(),StoreConflict);
 u.status='启用';
 s.users.push({...u});
 await assert.rejects(scan(),StoreConflict);
 s.users.pop();
 p.avatars.push({...p.avatars[0]});
 await assert.rejects(scan(),StoreConflict);
 p.avatars.pop();
 p.knowledgeBases=[{id:'k',entries:[{id:'f',asset:{id:'f',size:1},sourceMaterials:[]}]}];
 let current=true;
 await assert.rejects(inventoryPersonal(s,u,()=>{if(!current)throw new StoreConflict()},async()=>{current=false;return 1}),StoreConflict);
});

test('separate file exports preserve only current, owned originals and complete skill packages',async()=>{
 const store=legacySeedStore(),u=store.users[0],p=store.personal[u.id],a=p.avatars[0];
 const file=(id,patch={})=>({id,sourceId:id,sourceType:'上传文件',sourceMaterials:[],enabled:true,createdBy:u.id,
  asset:{id,kind:'docx',originalName:id+'.docx',size:4},...patch});
 a.knowledgeIds=['k'];
 p.knowledgeBases=[{id:'k',entries:[file('own'),file('other',{createdBy:'S002'}),file('unknown',{createdBy:undefined}),
  file('revoked',{courseId:9999}),file('course',{sourceType:'课程资料'}),file('disabled',{enabled:false}),
  file('empty'),file('demo-kb-v1-entry'),file('wrong-target',{targetAvatarId:202})]}];
 const pkg=makeSkillPackage('guide','示例','摘录要点。',[{path:'references/part.txt',encoding:'utf8',content:'skill-asset:v1:'+'a'.repeat(64)}]);
 const skill={kind:'prompt',name:'完整技能',avatarIds:[a.id],enabled:true,skillPackage:pkg};
 p.skills=[{...skill,id:'guide'},{...skill,id:'instructions',config:'仅保留指令',skillPackage:undefined},
  {...skill,id:'demo-skill-one'},{...skill,id:'hidden',enabled:false},{...skill,id:'another',avatarIds:[a.id+1]}];
 const check=()=>{};
 const read=()=>inventoryPersonal(store,u,check,async id=>id==='empty'?0:4,async()=>'正文');
 const [entry,full]=(await read()).avatars[0].attachments;
 assert.deepEqual((await read()).avatars[0].attachments.map(row=>row.name),['own.docx','完整技能']);
 const download=(key,load=async()=>new Blob(['abcd']),asset=async()=>'正文')=>readAvatarOriginal(store,u,a.id,key,check,load,asset);
 assert.equal(await (await download(entry.key)).blob.text(),'abcd');
 const zip=await download(full.key);
 assert.equal(zip.name,'guide.zip');
 const unpacked=importSkillPackage(new Uint8Array(await zip.blob.arrayBuffer()));
 assert.equal(unpacked.files.find(f=>f.path==='references/part.txt').content,'正文');
 await assert.rejects(download(entry.key,async()=>new Blob()),StoreConflict);
 await assert.rejects(download(full.key,undefined,async()=>undefined),StoreConflict);
 await assert.rejects(download(entry.key,async()=>{a.knowledgeIds=[];return new Blob(['abcd'])}),StoreConflict);
 await assert.rejects(download(full.key,undefined,async()=>{p.skills[0].enabled=false;return '正文'}),StoreConflict);
});
