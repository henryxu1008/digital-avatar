import test from 'node:test';
import assert from 'node:assert/strict';
import {sidebarFor,navigation,teacherWorkspace,parseRoute,isLegacyLocalModelRoute,routeHash} from '../src/navigation.ts';
import {migrateAdminRolePages} from '../src/admin-roles.ts';
test('retired service assurance has no menu, route or custom role grant',()=>{
 assert.equal(navigation['管理端'].flatMap(g=>g.pages).some(p=>p.title==='服务保障'),false);
 assert.equal(parseRoute(routeHash('管理端','服务保障')),null);
 const store={adminRoles:[{id:'r',name:'旧角色',enabled:true,groups:['平台设置'],pages:['服务保障']}]};
 const migrated=migrateAdminRolePages(store);
 assert.deepEqual(migrated.adminRoles[0].pages,[]);
 assert.deepEqual(migrated.adminRoles[0].groups,[]);
});

test('本地模型菜单合并到模型目录并兼容旧地址',()=>{
 const old='#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('本地模型');
 assert.deepEqual(sidebarFor('管理端').find(g=>g.title==='模型管理').pages.map(p=>p.title),['模型管理','场景路由']);
 assert.equal(isLegacyLocalModelRoute(old),true);
 assert.deepEqual(parseRoute(old),{role:'管理端',page:'模型管理'});
 assert.equal(routeHash('管理端','本地模型'),routeHash('管理端','模型管理'));
 assert.equal(isLegacyLocalModelRoute('#/%ZZ'),false);
});
test('role sidebars retain all groups without duplicates',()=>{
 for(const role of ['学生端','教师端','管理端']){
  const actual=sidebarFor(role).map(g=>g.title);
  const expected=[...navigation[role],...(role==='教师端'?teacherWorkspace():[])].map(g=>g.title).filter(t=>role!=='教师端'||t!=='AI助教管理');
  assert.equal(new Set(actual).size,actual.length);
  assert.deepEqual([...actual].sort(),[...expected].sort());
 }
});
test('administrator user and permissions group is last',()=>{
 const groups=sidebarFor('管理端');
 assert.equal(groups.at(-1).title,'用户与权限');
 assert.ok(groups.at(-1).pages.some(p=>p.title==='用户管理'));
});

test('运营周报合并到经营看板并兼容旧地址',()=>{
 for(const role of ['学生端','教师端']){
  const pages=sidebarFor(role).find(g=>g.title==='运营实训').pages.map(p=>p.title);
  assert.equal(pages.includes('经营周报'),false);
  assert.ok(pages.includes('经营看板'));
  assert.deepEqual(parseRoute('#/'+encodeURIComponent(role)+'/'+encodeURIComponent('经营周报')),{role,page:'经营看板'});
 }
});

