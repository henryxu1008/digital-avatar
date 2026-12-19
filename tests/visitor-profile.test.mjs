import test from 'node:test';
import assert from 'node:assert/strict';
import {updateVisitorProfile} from '../src/visitor-profile.ts';

const credential={email:'a@example.com',salt:'salt',hash:'hash'};
const visitor={id:'V1',name:'访客',credential,status:'启用',points:12,ledger:[]};
const other={...visitor,id:'V2',credential:{...credential,email:'b@example.com'}};
test('profile updates preserve balances and reject conflicting or disabled accounts',()=>{
 const store={visitorAccounts:[visitor,other]};
 const next=updateVisitorProfile(store,'V1',visitor,{name:' 新称呼 '});
 assert.equal(next.visitorAccounts[0].name,'新称呼');
 assert.equal(next.visitorAccounts[0].points,12);
 assert.equal(updateVisitorProfile(next,'V1',visitor,{name:'覆盖'}),next);
 assert.equal(updateVisitorProfile(store,'V1',visitor,{credential:{...credential,email:'B@example.com'}}),store);
 const disabled={visitorAccounts:[{...visitor,status:'停用'}]};
 assert.equal(updateVisitorProfile(disabled,'V1',visitor,{name:'修改'}),disabled);
 assert.equal(updateVisitorProfile(store,'V1',visitor,{profilePhoto:'javascript:bad'}),store);
});
