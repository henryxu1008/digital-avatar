import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {changeOwnPhone,maskAccountPhone,validAccountPhone} from '../src/account-phone.ts';

test('phone changes validate ownership, format, uniqueness and prior number',()=>{
 const s=seedStore(),u=activeUser(s,'S001'),other=activeUser(s,'T001');
 assert.equal(maskAccountPhone(u.phone),'199****0001');
 assert.equal(validAccountPhone('13812345678'),false);
 assert.equal(changeOwnPhone(s,u,u.phone,other.phone),s);
 assert.equal(changeOwnPhone(s,u,'19900001111','19900009999'),s);
 assert.equal(changeOwnPhone(s,u,u.phone,'13812345678'),s);
 const next=changeOwnPhone(s,u,u.phone,'19900009999');
 assert.equal(activeUser(next,u.id).phone,'19900009999');
 assert.equal(activeUser(next,other.id).phone,other.phone);
 assert.equal(next.audits[0].actorId,u.id);
 const disabled={...s,users:s.users.map(x=>x.id===u.id?{...x,status:'停用'}:x)};
 assert.equal(changeOwnPhone(disabled,u,u.phone,'19900009999'),disabled);
});
