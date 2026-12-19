import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {directoryRows,sortDirectory,setVisitorDirectoryStatus,maskContact} from '../src/user-directory.ts';
import {principalKey,openVisitorAccount} from '../src/market-conversations.ts';

test('directory follows account sources and uses administrator, teacher, student, visitor order',()=>{
 const s=seedStore(),rows=sortDirectory(directoryRows(s),'默认排序');
 assert.deepEqual([...new Set(rows.map(r=>r.type))],['管理员','教师','学生','访客']);
 assert.deepEqual(rows.filter(r=>r.type==='管理员').map(r=>r.id),['A001']);
 assert.equal(rows.filter(r=>r.type==='访客').length,1);
 const withVisitor={...s,visitorAccounts:[...s.visitorAccounts,{id:'V-NEW',name:'新访客',points:3,ledger:[],credential:{email:'example@example.com',salt:'x',hash:'y'}}]};
 assert.equal(directoryRows(withVisitor).filter(r=>r.type==='访客').length,2);
 assert.equal(maskContact('example@example.com'),'ex***@example.com');
});
test('visitor status is shared with authorization and restricted admins cannot change it',()=>{
 const s=seedStore(),full=activeUser(s,'A001'),limited={...full,id:'A-TEST',access:'受限管理'};
 assert.equal(setVisitorDirectoryStatus(s,limited,'V001','停用'),s);
 const disabled=setVisitorDirectoryStatus(s,full,'V001','停用');
 assert.equal(directoryRows(disabled).find(r=>r.id==='V001').status,'停用');
 assert.equal(principalKey(disabled,{visitorId:'V001'}),undefined);
 assert.equal(openVisitorAccount(disabled,'V001'),disabled);
 const enabled=setVisitorDirectoryStatus(disabled,full,'V001','启用');
 assert.equal(principalKey(enabled,{visitorId:'V001'}),'visitor:V001');
});
