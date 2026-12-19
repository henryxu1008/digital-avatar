import test from 'node:test';
import assert from 'node:assert/strict';
import {sidebarFor,navigation,teacherWorkspace} from '../src/navigation.ts';
test('role sidebars retain all groups without duplicates',()=>{
 for(const role of ['学生端','教师端','管理端']){
  const actual=sidebarFor(role).map(g=>g.title);
  const expected=[...navigation[role],...(role==='教师端'?teacherWorkspace():[])].map(g=>g.title).filter(t=>role!=='教师端'||t!=='AI助教管理');
  assert.equal(new Set(actual).size,actual.length);
  assert.deepEqual([...actual].sort(),[...expected].sort());
 }
});
