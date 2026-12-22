import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {saveOfficialKnowledge,changeOfficialEntry} from '../src/official-knowledge.ts';
import {publicOfficialKnowledge} from '../src/official-knowledge-browse.ts';

test('public catalog exposes only enabled public knowledge and enabled entries',()=>{
 let store=legacySeedStore();const admin=store.users.find(u=>u.id==='A001');
 store=saveOfficialKnowledge(store,admin,{name:'公开课程',intro:'教学参考',visibility:'公开使用',enabled:true});
 const id=store.officialKnowledge[0].id;
 store=changeOfficialEntry(store,admin,id,{type:'add',title:'公开正文',sections:[{label:'正文',text:'税收原则包括公平。'}]});
 store=changeOfficialEntry(store,admin,id,{type:'add',title:'停用正文',sections:[{label:'正文',text:'已停用资料。'}]});
 store=changeOfficialEntry(store,admin,id,{type:'toggle',id:store.officialKnowledge[0].entries[0].id});
 store=saveOfficialKnowledge(store,admin,{name:'内部课程',intro:'内部',visibility:'内部使用',enabled:true});
 store=saveOfficialKnowledge(store,admin,{name:'停用课程',intro:'',visibility:'公开使用',enabled:false});
 const result=publicOfficialKnowledge(store);
 assert.deepEqual(result.map(k=>k.name),['公开课程']);
 assert.deepEqual(result[0].entries.map(e=>e.title),['公开正文']);
 assert.equal('updatedBy' in result[0],false);
 assert.equal('asset' in result[0].entries[0],false);
});

test('catalog hides blocked titles and metadata even when the body is permitted',()=>{
 let store=legacySeedStore();const admin=store.users.find(u=>u.id==='A001');
 store=saveOfficialKnowledge(store,admin,{name:'公开知识',intro:'教学参考',visibility:'公开使用',enabled:true});
 const id=store.officialKnowledge[0].id;
 store=changeOfficialEntry(store,admin,id,{type:'add',title:'敏感标题',sections:[{label:'正文',text:'普通正文'}]});
 store={...store,safetyRules:[{id:'rule',term:'敏感',scope:'公开发布',enabled:true,updatedAt:''}]};
 assert.deepEqual(publicOfficialKnowledge(store)[0].entries,[]);
 store={...store,officialKnowledge:store.officialKnowledge.map(k=>({...k,intro:'敏感简介'}))};
 assert.deepEqual(publicOfficialKnowledge(store),[]);
});
