import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,seedStore} from '../src/identity.ts';
import {groupForAdminPage} from '../src/admin-roles.ts';
import {graphNeighborhood,knowledgeBaseGraph} from '../src/knowledge-graph.ts';
import {addKnowledgeDocument,addKnowledgeEntry,knowledgeCourseSources,knowledgeFor,saveKnowledge,setKnowledgeEntryEnabled} from '../src/personal-knowledge.ts';
import {changeOfficialEntry,saveOfficialKnowledge} from '../src/official-knowledge.ts';

const empty={nodes:[],edges:[]};
function read(store,scope){
 const before=structuredClone(store);
 const graph=knowledgeBaseGraph(store,scope);
 assert.deepEqual(store,before,'viewing a graph must not update hits, audit logs or stored documents');
 return graph;
}

function personalFixture(){
 let store=seedStore();
 const user=activeUser(store,'S001');
 store=saveKnowledge(store,user,{name:'光学笔记',intro:'个人归档'});
 const baseId=knowledgeFor(store,user)[0].id;
 store=addKnowledgeEntry(store,user,baseId,{sourceType:'手工文本',title:'Prisms',content:'Spectroscopy spectroscopy.'});
 store=addKnowledgeEntry(store,user,baseId,{sourceType:'手工文本',title:'Mirrors',content:'SPECTROSCOPY'});
 return {store,scope:{scope:'personal',user,baseId}};
}

test('the owner sees one shared keyword and one mention per source, despite repetition and casing',()=>{
 const {store,scope}=personalFixture();
 const {nodes,edges}=read(store,scope);
 const root=nodes.find(n=>n.kind==='知识库'),files=nodes.filter(n=>n.kind==='资料');
 assert.equal(root.label,'光学笔记');
 assert.deepEqual(files.map(n=>n.sourceId).sort(),knowledgeFor(store,scope.user)[0].entries.map(e=>e.id).sort());
 const topics=nodes.filter(n=>n.kind==='关键词'&&n.label.toLowerCase()==='spectroscopy');
 assert.equal(topics.length,1);
 const mentions=edges.filter(e=>e.relation==='提及'&&e.target===topics[0].id);
 assert.deepEqual(mentions.map(e=>e.source).sort(),files.map(n=>n.id).sort());
 assert.deepEqual(edges.filter(e=>e.source===root.id&&e.relation==='包含').map(e=>e.target).sort(),files.map(n=>n.id).sort());
 for(const id of ['T001','A001'])assert.deepEqual(read(store,{...scope,user:activeUser(store,id)}),empty);
 assert.deepEqual(read(store,{...scope,scope:'management',user:activeUser(store,'A001')}),empty);
 assert.deepEqual(read(store,{scope:'public',baseId:scope.baseId}),empty);
 const disabled={...store,users:store.users.map(u=>u.id===scope.user.id?{...u,status:'停用'}:u)};
 assert.deepEqual(read(disabled,scope),empty);
});

test('disabled, stale, unverified and revoked sources cannot influence graph labels, excerpts or keyword ranking',()=>{
 let {store,scope}=personalFixture();
 const {user,baseId}=scope,baseline=read(store,scope);
 store=addKnowledgeEntry(store,user,baseId,{sourceType:'手工文本',title:'Suspended',content:'Prisms Confidential'});
 const paused=knowledgeFor(store,user)[0].entries[0];
 store=setKnowledgeEntryEnabled(store,user,baseId,paused.id,false);
 assert.deepEqual(read(store,scope),baseline);
 const source=knowledgeCourseSources(store,user)[0];
 store=addKnowledgeDocument(store,user,baseId,{
  title:'Snapshot',sections:[{label:'正文',text:'Mirrors Confidential'}],size:20,
  asset:source.asset,fileType:source.asset.kind,courseId:source.courseId,material:source.name
 });
 const current=read(store,scope);
 assert.ok(current.nodes.some(n=>n.label==='Snapshot'&&n.description==='Mirrors Confidential'));
 assert.doesNotMatch(JSON.stringify(current),/Suspended/);
 const stale=structuredClone(store);
 stale.courses.find(c=>c.id===source.courseId).materialAssets[source.name].id='replacement';
 assert.deepEqual(read(stale,scope),baseline);
 const unverified=structuredClone(store);
 delete knowledgeFor(unverified,user)[0].entries[0].sourceVersions;
 assert.deepEqual(read(unverified,scope),baseline);
 const revoked={...store,classes:store.classes.map(c=>({...c,studentIds:[]}))};
 assert.deepEqual(read(revoked,scope),baseline);
});

function officialFixture(visibility){
 let store=seedStore();
 const user=activeUser(store,'A001');
 store=saveOfficialKnowledge(store,user,{name:'官方教材',intro:'教学参考',enabled:true,visibility});
 const baseId=store.officialKnowledge[0].id;
 store=changeOfficialEntry(store,user,baseId,{type:'add',title:'Optics',sections:[{label:'正文',text:'Visible notes'}]});
 return {store,management:{scope:'management',user,baseId},catalog:{scope:'public',baseId}};
}

test('public and management graphs exclude disabled entries and bases, and catalog visibility follows publication rules',()=>{
 let {store,management,catalog}=officialFixture('公开使用');
 const {user,baseId}=management,baseline=read(store,catalog);
 assert.ok(baseline.nodes.some(n=>n.label==='Optics'&&n.description==='Visible notes'));
 store=changeOfficialEntry(store,user,baseId,{type:'add',title:'Restricted',sections:[{label:'正文',text:'Sensitive extract'}]});
 const id=store.officialKnowledge[0].entries[0].id;
 const hidden=changeOfficialEntry(store,user,baseId,{type:'toggle',id});
 assert.deepEqual(read(hidden,catalog),baseline);
 assert.deepEqual(read(hidden,management),baseline);
 const disabled=saveOfficialKnowledge(store,user,{id:baseId,name:'官方教材',intro:'教学参考',visibility:'公开使用',enabled:false});
 assert.deepEqual(read(disabled,catalog),empty);
 assert.deepEqual(read(disabled,management),empty);
 const filtered={...store,safetyRules:[{id:'rule',term:'Restricted',scope:'公开发布',enabled:true,updatedAt:''}]};
 assert.deepEqual(read(filtered,catalog),baseline);
 assert.ok(read(filtered,management).nodes.some(n=>n.label==='Restricted'&&n.description==='Sensitive extract'));
});

test('internal official libraries require the current knowledge governance page grant',()=>{
 const {store,management,catalog}=officialFixture('内部使用');
 const expected=read(store,management);
 assert.ok(expected.nodes.some(n=>n.label==='Optics'));
 assert.deepEqual(read(store,catalog),empty);
 assert.deepEqual(read(store,{...management,user:activeUser(store,'T001')}),empty);
 const page='知识库治理',role={id:'custom',name:'资料管理员',groups:[groupForAdminPage(page)],pages:[page],enabled:true};
 const scoped={...store,adminRoles:[role],users:store.users.map(u=>u.id===management.user.id?{...u,access:'受限管理',adminRoleId:role.id}:u)};
 assert.deepEqual(read(scoped,management),expected);
 assert.deepEqual(read({...scoped,adminRoles:[{...role,pages:[]}]},management),empty);
 assert.deepEqual(read({...scoped,adminRoles:[{...role,enabled:false}]},management),empty);
});

test('large libraries retain all sources while local views include topics and follow a selected document',()=>{
 let {store,scope}=personalFixture();
 for(let i=1;i<=40;i++){
  store=addKnowledgeEntry(store,scope.user,scope.baseId,{sourceType:'手工文本',title:'Experiment '+i,content:'Spectroscopy optics'});
 }
 const graph=read(store,scope),root=graph.nodes[0];
 assert.equal(graph.nodes.filter(n=>n.kind==='资料').length,42);
 const initial=graphNeighborhood(graph,root.id,6);
 assert.equal(initial.nodes.length,6);
 assert.ok(initial.nodes.some(n=>n.kind==='关键词'));
 const exactFit=graphNeighborhood(graph,root.id,43);
 assert.ok(exactFit.nodes.some(n=>n.kind==='关键词'));
 const last=graph.nodes.find(n=>n.label==='Prisms');
 assert.ok(!initial.nodes.includes(last));
 const selected=graphNeighborhood(graph,last.id,6);
 assert.equal(selected.nodes[0],last);
 assert.ok(selected.nodes.includes(root));
 assert.ok(selected.nodes.some(n=>n.label.toLowerCase()==='spectroscopy'));
 const ids=new Set(selected.nodes.map(n=>n.id));
 assert.equal(ids.size,6);
 assert.ok(selected.edges.every(e=>ids.has(e.source)&&ids.has(e.target)));
 assert.equal(graph.nodes[0],root);
});
