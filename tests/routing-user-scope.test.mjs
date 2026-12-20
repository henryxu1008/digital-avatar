import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {routingScopeUsers,updateRoutingUsers} from '../src/routing-user-scope.ts';

test('白名单范围按角色、班级教师和组织下级筛选启用账号',()=>{
 const s=seedStore();
 s.orgs=[{id:'root',name:'根'},{id:'child',name:'子',parentId:'root'},{id:'other',name:'其他'}];
 s.users=[
  {id:'s1',role:'学生端',status:'启用',orgId:'child'},
  {id:'s2',role:'学生端',status:'停用',orgId:'child'},
  {id:'t1',role:'教师端',status:'启用',orgId:'root'},
  {id:'t2',role:'教师端',status:'启用',orgId:'other'},
  {id:'a1',role:'管理端',status:'启用',orgId:'root'}
 ];
 s.classes=[{id:'c1',name:'班',orgId:'child',teacherId:'t1',teacherIds:['t1','t2'],studentIds:['s1','s2']}];
 const ids=(scope,target)=>routingScopeUsers(s,scope,target).map(u=>u.id);
 assert.deepEqual(ids('students',''),['s1']);
 assert.deepEqual(ids('teachers',''),['t1','t2']);
 assert.deepEqual(ids('class','c1'),['s1','t1','t2']);
 assert.deepEqual(ids('org','root'),['s1','t1']);
 assert.deepEqual(ids('class','missing'),[]);
 assert.deepEqual(updateRoutingUsers(['s1'],['s1','t1','t1'],true),['s1','t1']);
 assert.deepEqual(updateRoutingUsers(['s1','t1'],['s1'],false),['t1']);
});
