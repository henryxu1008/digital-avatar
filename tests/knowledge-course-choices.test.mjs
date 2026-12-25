import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {knowledgeCourseChoices} from '../src/personal-knowledge.ts';

test('shared course files are listed once while distinct versions remain separate',()=>{
 let s=seedStore();
 const teacher=activeUser(s,'T001'),course=s.courses.find(c=>c.id===1),cls=s.classes.find(c=>c.id===course.classId);
 const name='公共经济学.pdf',asset={id:'shared-file',kind:'pdf',originalName:name,size:10,publishedAt:'2026-01-01'};
 const first={...course,courseGroupId:'group',materials:[name],materialAssets:{[name]:asset},sharedMaterialNames:[name]};
 const second={...first,id:998,classId:'C998'};
 const third={...first,id:999,classId:'C999',materialAssets:{[name]:{...asset,id:'different-file'}}};
 s={...s,classes:[...s.classes,{...cls,id:'C998',name:'第二班'},{...cls,id:'C999',name:'第三班'}],
  courses:[...s.courses.map(c=>c.id===1?first:c),second,third]};
 const choices=knowledgeCourseChoices(s,teacher).filter(c=>c.name===name);
 assert.equal(choices.length,2);
 assert.deepEqual(choices.find(c=>c.asset.id==='shared-file').courseIds,[1,998]);
 assert.deepEqual(choices.find(c=>c.asset.id==='different-file').classNames,['第三班']);
});
