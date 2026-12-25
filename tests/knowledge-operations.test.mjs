import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveKnowledge,addKnowledgeEntry} from '../src/personal-knowledge.ts';
import {saveOfficialKnowledge,changeOfficialEntry} from '../src/official-knowledge.ts';
import {knowledgeOperationsRows} from '../src/knowledge-operations-data.ts';

test('operations includes only official libraries and reports local index state',()=>{
 let s=seedStore(),teacher=activeUser(s,'T001'),admin=activeUser(s,'A001');
 s=saveKnowledge(s,teacher,{name:'个人资料',intro:''});
 s=addKnowledgeEntry(s,teacher,s.personal.T001.knowledgeBases[0].id,{sourceType:'手工文本',title:'私有标题',content:'私有正文'});
 s=saveOfficialKnowledge(s,admin,{name:'官方资料',intro:'',visibility:'公开使用',enabled:true});
 const id=s.officialKnowledge[0].id,row=store=>knowledgeOperationsRows(store).find(r=>r.k.id===id);
 assert.equal(knowledgeOperationsRows(s).length,1);
 assert.equal(row(s).status,'无资料');
 s=changeOfficialEntry(s,admin,id,{type:'add',title:'资料',sections:[{label:'正文',text:'教学内容'}]});
 assert.equal(row(s).status,'可检索');
 const broken={...s,officialKnowledge:s.officialKnowledge.map(k=>({...k,entries:k.entries.map(e=>({...e,sections:[]}))}))};
 assert.equal(row(broken).status,'需处理');
 assert.ok(row(broken).reasons.includes('缺少本地文本分段'));
 const repaired=changeOfficialEntry(broken,admin,id,{type:'repair'});
 assert.equal(row(repaired).status,'可检索');
 assert.ok(row(repaired).k.indexRebuiltAt);
 assert.equal(changeOfficialEntry(broken,teacher,id,{type:'repair'}),broken);
 const disabled=changeOfficialEntry(s,admin,id,{type:'toggle',id:s.officialKnowledge[0].entries[0].id});
 assert.equal(row(disabled).status,'已停用');
});
