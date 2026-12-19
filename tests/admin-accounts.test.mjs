import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,campusTestUser} from '../src/identity.ts';
import {makeAdminCredential,verifyAdminCredential,saveAdminAccount} from '../src/admin-accounts.ts';

test('full administrators can provision and reset accounts with salted credentials',async()=>{
 const store=seedStore(),full=activeUser(store,'A001'),limited=activeUser(store,'A002');
 const account={...limited,id:'A-TEST',name:'新管理员',phone:'19900009998'};
 const credential=await makeAdminCredential('StrongPassword123');
 assert.equal(saveAdminAccount(store,limited,account,credential,true),store);
 assert.equal(saveAdminAccount(store,full,account,undefined,true),store);
 assert.equal(saveAdminAccount(store,full,{...account,id:full.id},credential,true),store);
 const next=saveAdminAccount(store,full,account,credential,true);
 assert.equal((await verifyAdminCredential(next,account.id,'StrongPassword123')).id,account.id);
 assert.equal(await verifyAdminCredential(next,account.id,'wrong'),undefined);
 assert.ok(!JSON.stringify(next.adminCredentials).includes('StrongPassword123'));
 const reset=saveAdminAccount(next,full,full,await makeAdminCredential('NewAdminPassword123'));
 assert.equal(campusTestUser(reset,'管理端',full.id,'Admin@2026'),undefined);
 assert.equal((await verifyAdminCredential(reset,full.id,'NewAdminPassword123')).id,full.id);
 assert.equal(saveAdminAccount(reset,full,{...full,status:'停用'}),reset);
 const disabled=saveAdminAccount(next,full,{...account,status:'停用'});
 assert.equal(await verifyAdminCredential(disabled,account.id,'StrongPassword123'),undefined);
});
