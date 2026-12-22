import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {deleteServiceCategory,enabledServiceCategories,moveServiceCategory,reparentServiceCategory,renameServiceCategory,serviceCategoryPath,serviceCategoryReferences,serviceCategorySettings,updateServiceCategory,validServicePolicy} from '../src/service-policy.ts';

test('administrators configure shared service categories',()=>{
 let store=seedStore();
 const admin=activeUser(store,'A001'),limited=activeUser(store,'A002');
 const teacher=activeUser(store,'T001'),student=activeUser(store,'S001');
 const policy={category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]};
 assert.deepEqual(enabledServiceCategories(store),['经济学与管理学']);
 const legacy={...store,serviceCategorySettings:[{name:'课程教学',enabled:true},{name:'经济学与管理学',enabled:true}]};
 assert.deepEqual(enabledServiceCategories(legacy),['经济学与管理学']);
 assert.equal(validServicePolicy(legacy,teacher,{...policy,category:'课程教学'}),false);
 assert.equal(validServicePolicy(legacy,teacher,{...policy,category:'课程教学'},true),true);
 assert.ok(enabledServiceCategories(store).includes(policy.category));
 assert.ok(validServicePolicy(store,teacher,policy));
 assert.ok(validServicePolicy(store,student,policy));
 assert.equal(updateServiceCategory(store,limited,'金融分析',true,true),store);
 assert.equal(updateServiceCategory(store,teacher,'金融分析',true,true),store);
 store=updateServiceCategory(store,admin,'金融分析',true,true);
 assert.ok(enabledServiceCategories(store).includes('金融分析'));
 assert.equal(updateServiceCategory(store,admin,'金融分析',true,true),store);
 store=updateServiceCategory(store,admin,policy.category,false);
 assert.ok(!enabledServiceCategories(store).includes(policy.category));
 assert.ok(serviceCategorySettings(store).some(c=>c.name===policy.category&&!c.enabled));
 assert.equal(validServicePolicy(store,teacher,policy),false);
 assert.equal(validServicePolicy(store,teacher,policy,true),true);
});

test('all categories may be disabled and new publishing requires an enabled category',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 const stopped=updateServiceCategory(s,admin,'经济学与管理学',false);
 assert.deepEqual(enabledServiceCategories(stopped),[]);
 assert.equal(validServicePolicy(stopped,teacher,{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}),false);
 assert.equal(validServicePolicy(stopped,teacher,{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]},true),true);
 assert.deepEqual(enabledServiceCategories(updateServiceCategory(stopped,admin,'经济学与管理学',true)),['经济学与管理学']);
});

test('category deletion preserves references and permits removing the last unused category',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 assert.deepEqual(serviceCategorySettings(deleteServiceCategory(s,admin,'经济学与管理学')),[]);
 s=updateServiceCategory(s,admin,'临时分类',true,true);
 assert.equal(deleteServiceCategory(s,teacher,'临时分类'),s);
 const referenced={...s,platformServices:[{id:'p1',category:'临时分类',published:false}]};
 assert.equal(serviceCategoryReferences(referenced,'临时分类'),1);
 assert.equal(deleteServiceCategory(referenced,admin,'临时分类'),referenced);
 const deleted=deleteServiceCategory(s,admin,'临时分类');
 assert.ok(!serviceCategorySettings(deleted).some(c=>c.name==='临时分类'));
});

test('optional second-level categories respect parent status, references and ordering',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 const root='经济学与管理学';
 assert.equal(updateServiceCategory(s,teacher,'公共经济学',true,true,root),s);
 assert.equal(updateServiceCategory(s,admin,'公共经济学',true,true,'不存在'),s);
 s=updateServiceCategory(s,admin,'公共经济学',true,true,root);
 s=updateServiceCategory(s,admin,'金融学',true,true,root);
 const deeper=updateServiceCategory(s,admin,'税收学',true,true,'公共经济学');
 assert.notEqual(deeper,s);
 const deepest=updateServiceCategory(deeper,admin,'税制研究',true,true,'税收学');
 assert.deepEqual(serviceCategoryPath(deepest,'税制研究'),[root,'公共经济学','税收学','税制研究']);
 assert.ok(enabledServiceCategories(deepest).includes('税制研究'));
 assert.equal(reparentServiceCategory(deepest,admin,root,'税制研究'),deepest);
 const moved=reparentServiceCategory(deepest,admin,'税收学','金融学');
 assert.deepEqual(serviceCategoryPath(moved,'税制研究'),[root,'金融学','税收学','税制研究']);
 const disabled=updateServiceCategory(deepest,admin,'公共经济学',false);
 assert.ok(!enabledServiceCategories(disabled).includes('税制研究'));
 assert.equal(updateServiceCategory(disabled,admin,'新分类',true,true,'税制研究'),disabled);
 assert.equal(updateServiceCategory(s,admin,'公共经济学',true,true),s);
 assert.deepEqual(serviceCategoryPath(s,'公共经济学'),[root,'公共经济学']);
 assert.equal(deleteServiceCategory(s,admin,root),s);
 const policy={category:'公共经济学',inputRate:'1',outputRate:'2',freeCourseIds:[]};
 assert.equal(validServicePolicy(s,teacher,policy),true);
 s=moveServiceCategory(s,admin,'金融学',-1);
 assert.deepEqual(serviceCategorySettings(s).filter(c=>c.parent===root).map(c=>c.name),['金融学','公共经济学']);
 const stopped=updateServiceCategory(s,admin,root,false);
 assert.deepEqual(enabledServiceCategories(stopped),[]);
 assert.equal(validServicePolicy(stopped,teacher,policy),false);
 assert.equal(updateServiceCategory(stopped,admin,'新分类',true,true,root),stopped);
 assert.equal(validServicePolicy(stopped,teacher,policy,true),true);
 const referenced={...s,platformServices:[{id:'p',category:'公共经济学',published:true}]};
 assert.equal(renameServiceCategory(referenced,admin,'公共经济学','新名称'),referenced);
 assert.equal(deleteServiceCategory(referenced,admin,'公共经济学'),referenced);
 const renamed=renameServiceCategory(referenced,admin,root,'经管');
 assert.deepEqual(serviceCategoryPath(renamed,'公共经济学'),['经管','公共经济学']);
});
