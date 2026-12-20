import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {publishRuntimeConfig,recoverRuntimeConfig} from '../src/runtime-config.ts';
import {defaultRuntimeValues,runtimeIssues,runtimeConfigFor,runtimeValues,applyRuntimeSettings,liveRuntimeValues} from '../src/runtime-settings.ts';

test('runtime parameter bounds and malformed saved versions',()=>{
 const defaults=defaultRuntimeValues();
 assert.deepEqual(runtimeIssues(defaults),[]);
 assert.deepEqual(runtimeIssues({...defaults,modelTimeoutSeconds:15,attachmentLimitMB:1,directoryPageSize:48}),[]);
 for(const value of [0,121,1.5,NaN,Infinity])assert.ok(runtimeIssues({...defaults,modelTimeoutSeconds:value}).includes('modelTimeoutSeconds'));
 const broken={activeVersion:2,versions:[{version:2,values:null,reason:'broken'}]};
 assert.equal(runtimeConfigFor(broken).activeVersion,1);
 assert.deepEqual(runtimeValues(broken),defaults);
});

test('publication is authorized, version checked, audited and reversible',()=>{
 const store=legacySeedStore(),admin=store.users.find(u=>u.id==='A001'),student=store.users.find(u=>u.id==='S001');
 assert.ok(admin&&student);
 const defaults=defaultRuntimeValues(),values={...defaults,attachmentLimitMB:3};
 assert.equal(publishRuntimeConfig(store,student,values,'test',1),store);
 assert.equal(publishRuntimeConfig(store,admin,values,'',1),store);
 assert.equal(publishRuntimeConfig(store,admin,values,'test',2),store);
 assert.equal(publishRuntimeConfig(store,admin,defaults,'无变更',1),store);
 assert.equal(publishRuntimeConfig(store,admin,{...values,attachmentLimitMB:0},'test',1),store);
 const published=publishRuntimeConfig(store,admin,values,'调整附件限制',1);
 assert.equal(published.runtimeConfig.activeVersion,2);
 assert.equal(runtimeValues(published.runtimeConfig).attachmentLimitMB,3);
 assert.equal(store.runtimeConfig,undefined);
 assert.equal(published.audits.length,store.audits.length+1);
 assert.match(published.audits[0].action,/发布运行配置 v2/);
 assert.equal(publishRuntimeConfig(published,admin,defaults,'错误回滚',2,99),published);
 const restored=publishRuntimeConfig(published,admin,defaults,'恢复初始配置',2,1);
 assert.equal(restored.runtimeConfig.activeVersion,3);
 assert.equal(restored.runtimeConfig.versions[0].rollbackFrom,1);
 assert.equal(restored.runtimeConfig.versions[1].values.attachmentLimitMB,3);
 applyRuntimeSettings(published.runtimeConfig);
 assert.equal(liveRuntimeValues().attachmentLimitMB,3);
 applyRuntimeSettings(restored.runtimeConfig);
 assert.deepEqual(liveRuntimeValues(),defaults);
 applyRuntimeSettings();
});

test('invalid history cannot be overwritten and recovery preserves the original',()=>{
 const store=legacySeedStore(),admin=store.users.find(u=>u.id==='A001'),student=store.users.find(u=>u.id==='S001');
 const broken={...store,runtimeConfig:{activeVersion:8,versions:[{version:8,values:{},reason:'bad'}]}};
 assert.equal(publishRuntimeConfig(broken,admin,defaultRuntimeValues(),'发布',1),broken);
 assert.equal(recoverRuntimeConfig(broken,student,'恢复'),broken);
 assert.equal(recoverRuntimeConfig(broken,admin,''),broken);
 const repaired=recoverRuntimeConfig(broken,admin,'修复');
 assert.deepEqual(repaired.runtimeConfigRecovery[0].config,broken.runtimeConfig);
 assert.equal(repaired.runtimeConfig.activeVersion,1);
 assert.match(repaired.audits[0].action,/恢复损坏/);
 assert.equal(recoverRuntimeConfig(repaired,admin,'重复'),repaired);
});
