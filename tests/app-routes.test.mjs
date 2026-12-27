import test from 'node:test';
import assert from 'node:assert/strict';
import {pagesFor,roles,routeHash,firstPage} from '../src/navigation.ts';
import {appHref,relativePath} from '../src/app-paths.ts';
import {pagePaths} from '../src/semantic-paths.ts';
import {workspaceHref,loginHref,avatarHref,serviceHref,resolveAddress,visitorHref} from '../src/app-routes.ts';

const read=path=>resolveAddress(new URL(path,'https://example.test/'));

test('Every menu and hidden page has a unique bookmark with stable legacy and reload targets',()=>{
 const paths=new Set();
 for(const role of roles){
  const login=loginHref(role);
  assert.deepEqual(read('/#/login/'+role),{login:role,href:login});
  assert.deepEqual(read(login),{login:role,href:login});
  const home=login.slice(6);
  assert.deepEqual(read(home),read(workspaceHref(role,firstPage(role))));
  for(const {title:page} of pagesFor(role)){
   const href=workspaceHref(role,page);
   assert.match(href,/^\/(student|teacher|admin)\/[a-z0-9-]+$/);
   assert.ok(!paths.has(href),href);
   paths.add(href);
   const expected={workspace:{role,page},href};
   for(const input of [href,href+'/', '/'+routeHash(role,page),'/index.html'+routeHash(role,page)]){
    assert.deepEqual(read(input),expected,input);
   }
  }
 }
 assert.deepEqual([...paths],pagePaths);
});

test('Legacy aliases replace the active path, keeping query parameters and the expected role',()=>{
 for(const [hash,expected] of [
  ['学生端/AI学习工作台','/student/studio'],['教师端/课程管理','/teacher/courses'],
  ['教师端/媒体生成','/teacher/studio'],['管理端/本地模型','/admin/models'],['学生端/学习首页','/student/dashboard']
 ]){
  const target=read('/admin/users?lang=en#/'+hash);
  assert.equal(target.href,expected+'?lang=en');
  assert.deepEqual(target,read(target.href));
 }
 assert.equal(read('/index.html').href,'/');
 assert.equal(read('/login').href,'/login/student');
 assert.equal(read('/#/visitor').href,'/visitor');
 for(const page of ['资源广场','公开作品','我的会话','服务记录','我的账户']){
  assert.equal(read(visitorHref(page)).visitor,page);
 }
});

test('Public links round trip and avatar grants are confined to the URL fragment',()=>{
 const ticket='grant-123',owner='T 01',key='service:platform:101';
 const href=avatarHref(owner,6,ticket);
 assert.equal(href,'/avatar/T%2001/6#ticket=grant-123');
 const parsed=read('/index.html#/avatar/T%2001/6/'+ticket);
 assert.deepEqual(parsed,{avatar:{ownerId:owner,avatarId:6,ticket},href});
 assert.deepEqual(read(href),parsed);
 assert.equal(read('/#/service/'+encodeURIComponent(key)).href,serviceHref(key));
 assert.equal(read(serviceHref(key)).service,key);
 assert.equal(read('/avatar/T001/1/grant-123').avatar,undefined);
});

test('Unknown and malformed addresses never select an authorized workspace',()=>{
 for(const path of ['/student/users','/teacher/bad','/admin/studio','/student/%FF','/index.html#/学生端/%80','/#/login/%ZZ','/#/service/%FF','/#/avatar/%ZZ/10','/student/studio#/unknown/unknown']){
  assert.deepEqual(Object.keys(read(path)),['href'],path);
 }
 assert.throws(()=>appHref('//example.test'));
 assert.throws(()=>appHref('/\\example.test'));
 assert.equal(relativePath('/student/studio'),'/student/studio');
});
