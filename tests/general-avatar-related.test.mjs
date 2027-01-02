import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {readLocalAvatarRelated} from '../src/knowledge-reader.ts';

test('local avatar related hints use only body evidence mounted and still authorized for this avatar; campus never exports browser records',async()=>{
 const s=seedStore(),user=s.users.find(u=>u.id==='T001'),id=1023;
 const entry=(key,text,props={})=>({id:key,title:'演示',content:text,enabled:true,sourceMaterials:[],sourceType:'手工文本',...props});
 const set=(id,entries)=>({id,name:id,avatarId:1234,entries});
 s.personal[user.id].avatars=[{id,knowledgeIds:['mounted']}];
 s.personal[user.id].knowledgeBases=[set('mounted',[
  entry('ok','校园图书馆在教学楼东侧。'),
  entry('wrong-avatar','校园图书馆不应该包含这条。',{targetAvatarId:id+1}),
  entry('withdrawn','校园图书馆已撤回。',{enabled:false}),
  entry('unknown-source','校园图书馆来自失效来源。',{courseId:599999}),
  entry('title-only','无关内容',{title:'校园图书馆'}),
 ]),set('other',[entry('unmounted','校园图书馆没有挂载。')])];
 const question='请问校园图书馆的位置在哪里';
 const rows=await readLocalAvatarRelated(s,user,id,question);
 assert.equal(rows.length,1);assert.equal(rows[0].content,'校园图书馆在教学楼东侧。');
 assert.equal(rows[0].label,'本地相关片段');
 assert.deepEqual(await readLocalAvatarRelated({...s,school:{userId:user.id}},user,id,question),[]);
 assert.deepEqual(await readLocalAvatarRelated(s,{...user,id:'S999999'},id,question),[]);
 assert.deepEqual(await readLocalAvatarRelated(s,user,id,'proxima centauri'),[]);
});
