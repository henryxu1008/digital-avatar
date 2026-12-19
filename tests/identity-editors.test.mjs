import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveOrganization,saveClass,saveUser} from '../src/identity.ts';

test('organization and class creation enforce permissions, uniqueness and linked identities',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 const org={id:'O-TEST1234',name:'测试院系'};
 assert.equal(saveOrganization(s,teacher,org),s);
 assert.equal(saveOrganization(s,admin,{...org,name:s.orgs[0].name}),s);
 s=saveOrganization(s,admin,org);assert.ok(s.orgs.some(o=>o.id===org.id));
 const cls={id:'C-TEST1234',name:'测试班级',orgId:org.id,teacherId:teacher.id,studentIds:['S001','S001']};
 assert.equal(saveClass(s,teacher,cls),s);
 assert.equal(saveClass(s,admin,{...cls,studentIds:['missing']}),s);
 s=saveClass(s,admin,cls);assert.deepEqual(s.classes.find(c=>c.id===cls.id).studentIds,['S001']);
 assert.equal(saveClass(s,admin,{...cls,id:'C-OTHER123'}),s);
 const disabled=saveUser(s,admin,{...activeUser(s,'S001'),status:'停用'});
 const renamed=saveClass(disabled,admin,{...cls,name:'测试班级更新',studentIds:['S001']});
 assert.equal(renamed.classes.find(c=>c.id===cls.id).name,'测试班级更新');
 assert.equal(saveClass(disabled,admin,{...cls,id:'C-OTHER123',name:'其他班级'}),disabled);
});
