import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {organizationPath,organizationTreeRows} from '../src/organization-tree.ts';

test('organization paths and tree rows preserve configured hierarchy',()=>{
 const s=seedStore();s.orgs=[{id:'O00',name:'学校'},{id:'O01',name:'学院',parentId:'O00'},{id:'O02',name:'年级',parentId:'O01'},{id:'O03',name:'专业',parentId:'O02'}];
 assert.equal(organizationPath(s,'O03'),'学校 / 学院 / 年级 / 专业');
 assert.deepEqual(organizationTreeRows(s).map(r=>[r.org.id,r.depth]),[['O00',0],['O01',1],['O02',2],['O03',3]]);
});
test('legacy and cyclic organization records do not hang the picker',()=>{
 const s=seedStore();s.orgs=[{id:'O00',name:'学校'},{id:'O01',name:'旧组织'},{id:'O02',name:'甲',parentId:'O03'},{id:'O03',name:'乙',parentId:'O02'}];
 assert.equal(organizationPath(s,'O01'),'学校 / 旧组织');
 assert.equal(organizationTreeRows(s).length,4);
 assert.equal(new Set(organizationTreeRows(s).map(r=>r.org.id)).size,4);
});
