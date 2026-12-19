import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {organizationPath,organizationTreeRows,organizationDisplayRows} from '../src/organization-tree.ts';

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

test('collapsed branches, search and status retain the correct ancestors',()=>{
 const s=seedStore();s.orgs=[{id:'O00',name:'学校'},{id:'O01',name:'学院',parentId:'O00'},{id:'O02',name:'年级',parentId:'O01',status:'停用'},{id:'O03',name:'其他',parentId:'O00'}];
 const ids=(expanded,q='',status='全部')=>organizationDisplayRows(s,new Set(expanded),q,status).rows.map(r=>r.org.id);
 assert.deepEqual(ids([]),['O00']);
 assert.deepEqual(ids(['O00']),['O00','O01','O03']);
 assert.deepEqual(ids([],'年级'),['O00','O01','O02']);
 assert.deepEqual(ids([],'','停用'),['O00','O01','O02']);
 assert.deepEqual(organizationDisplayRows(s,new Set(),'','停用').rows.map(r=>r.isMatch),[false,false,true]);
 assert.deepEqual(ids([],'不存在'),[]);
 assert.equal(organizationDisplayRows(s,new Set(),'年级','全部').matchCount,1);
});
