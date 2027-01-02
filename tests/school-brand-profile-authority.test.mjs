import test from 'node:test';
import assert from 'node:assert/strict';
import {meSchema,schoolPermissionSchema} from '../shared/teaching-api.ts';
import {preferenceInput} from '../shared/school-preferences.ts';
import {directorySchema} from '../server/teaching/roster.ts';
import {administration} from '../src/school-permissions.ts';
import {seedStore} from '../src/identity.ts';
import {canManageAdminPage} from '../src/admin-roles.ts';
import {defaultPlatformBrand,getPlatformBrand,platformBrandIssue,savePlatformBrand} from '../src/platform-brand.ts';
import {saveStudentProfile} from '../src/student-profile.ts';
import {saveTeacherProfile} from '../src/teacher-profile.ts';

const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const brand={nameZh:'演示校徽',nameEn:'Demo brand',defaultLanguage:'en',logo};

test('school brands cannot originate in a local Store, even if it contains a full demo administrator',()=>{
 const demo=seedStore(),admin=demo.users.find(u=>u.role==='管理端');
 const saved=savePlatformBrand(demo,admin,brand);
 assert.deepEqual(getPlatformBrand(saved),brand);
 const school={...saved,school:{school:'test-school',userId:admin.id,name:admin.name,role:admin.role,courses:[],
  permissions:schoolPermissionSchema.options}};
 assert.equal(canManageAdminPage(school,admin,'品牌与语言'),false);
 assert.deepEqual(getPlatformBrand(school),defaultPlatformBrand);
 assert.equal(savePlatformBrand(school,admin,{...brand,nameZh:'新名称'}),school);
 assert.ok(schoolPermissionSchema.options.every(p=>!administration[p]?.includes('品牌与语言')));
});

test('older demo brands cannot turn image URLs into external image or favicon requests',()=>{
 for(const value of ['https://example.invalid/logo.png','//example.invalid/logo.png','data:image/svg+xml;base64,PHN2Zy8+']){
  const unsafe={...brand,logo:value};
  assert.equal(platformBrandIssue(unsafe),'invalid-logo');
  assert.equal(getPlatformBrand({platformBrand:unsafe}).logo,undefined);
 }
 assert.equal(getPlatformBrand({platformBrand:brand}).logo,logo);
});

test('school account identity and photo cannot be changed by demo profile commands or the language preference',()=>{
 const demo=seedStore();
 for(const [role,save] of [['学生端',saveStudentProfile],['教师端',saveTeacherProfile]]){
  const actor=demo.users.find(u=>u.role===role);
  const me={school:'test-school',userId:actor.id,name:actor.name,role,courses:[]},store={...demo,school:me};
  assert.equal(save(store,actor,{...actor,name:'不同姓名',profilePhoto:logo}),store);
  assert.equal(save(store,actor,{...actor,profilePhoto:logo}),store);
  assert.ok(meSchema.safeParse(me).success);
  assert.equal(meSchema.safeParse({...me,profilePhoto:logo}).success,false);
  const account={id:actor.id,name:actor.name,role,enabled:true};
  assert.ok(directorySchema.shape.accounts.safeParse([account]).success);
  assert.equal(directorySchema.shape.accounts.safeParse([{...account,profilePhoto:logo}]).success,false);
 }
 assert.equal(preferenceInput.safeParse({language:'en',expectedRevision:0,profilePhoto:logo}).success,false);
 assert.equal(preferenceInput.safeParse({language:'en',expectedRevision:0,platformBrand:brand}).success,false);
});
