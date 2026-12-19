import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {directoryRows,sortDirectory,setVisitorDirectoryStatus,directoryContact,directoryInformation,directoryClasses,directoryDate,directoryDateTime,visitorRegistrationTime} from '../src/user-directory.ts';
import {principalKey,openVisitorAccount} from '../src/market-conversations.ts';
import {restoreVisitorRegistrationTimes} from '../src/visitor-registration.ts';

test('directory follows account sources and uses administrator, teacher, student, visitor order',()=>{
 const s=seedStore(),rows=sortDirectory(directoryRows(s),'默认排序');
 assert.deepEqual([...new Set(rows.map(r=>r.type))],['管理员','教师','学生','访客']);
 assert.deepEqual(rows.filter(r=>r.type==='管理员').map(r=>r.id),['A001']);
 assert.equal(rows.filter(r=>r.type==='访客').length,1);
 const withVisitor={...s,visitorAccounts:[...s.visitorAccounts,{id:'V-NEW',name:'新访客',points:3,ledger:[],credential:{email:'example@example.com',salt:'x',hash:'y'}}]};
 assert.equal(directoryRows(withVisitor).filter(r=>r.type==='访客').length,2);
 assert.equal(directoryContact('example@example.com'),'example@example.com');
 assert.equal(directoryContact('19900000001'),'19900000001');
 assert.equal(directoryContact(), '—');
});

test('visitor registration uses the saved time or the original opening entry only',()=>{
 const visitor={id:'V1',name:'访客',points:0,ledger:[{orderId:'allocation:1',amount:2,time:'2026-12-01T00:00:00Z'},{orderId:'opening:V1',amount:0,time:'2026-01-02T03:04:00Z'}]};
 assert.equal(visitorRegistrationTime(visitor),'2026-01-02T03:04:00Z');
 assert.equal(visitorRegistrationTime({...visitor,createdAt:'2026-02-03T04:05:00Z'}),'2026-02-03T04:05:00Z');
 assert.equal(visitorRegistrationTime({...visitor,ledger:visitor.ledger.slice(0,1)}),undefined);
 assert.match(directoryDateTime(visitorRegistrationTime(visitor)),/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
 assert.equal(directoryDateTime('invalid'),'');
});

test('historical visitor migration preserves evidence and never invents a registration time',()=>{
 const base={id:'V1',name:'访客',points:5,ledger:[{orderId:'opening:V1',amount:5,time:'2026-01-02T03:04:00Z'}]};
 const unknown={...base,id:'V2',ledger:[{orderId:'allocation:1',amount:5,time:'2026-02-01T00:00:00Z'}]};
 const invalid={...base,id:'V3',createdAt:'invalid',ledger:[{orderId:'opening:V3',amount:5,time:'invalid'}]};
 const restored=restoreVisitorRegistrationTimes([base,unknown,invalid]);
 assert.equal(restored[0].createdAt,base.ledger[0].time);
 assert.equal(visitorRegistrationTime(restored[1]),undefined);
 assert.equal(visitorRegistrationTime(restored[2]),undefined);
 assert.deepEqual(restoreVisitorRegistrationTimes(restored),restored);
});

test('registration sorting keeps missing and invalid dates last in both directions',()=>{
 const rows=[{id:'a',createdAt:'invalid'},{id:'b',createdAt:'2026-02-01T00:00:00Z'},{id:'c',createdAt:'2025-01-01T00:00:00Z'}]
  .map(r=>({...r,type:'访客'}));
 assert.deepEqual(sortDirectory(rows,'注册时间').map(r=>r.id),['b','c','a']);
 assert.deepEqual(sortDirectory(rows,'注册时间升序').map(r=>r.id),['c','b','a']);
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

test('role information follows actual account, class and visitor data',()=>{
 const s=seedStore(),rows=directoryRows(s),row=id=>rows.find(r=>r.id===id);
 assert.equal(directoryInformation(s,row('A001'),true).primary,'系统管理员');
 assert.equal(directoryClasses(s,row('T001'))[0].teacherId,'T001');
 assert.match(directoryInformation(s,row('T001'),true).secondary,/授课班级/);
 assert.equal(directoryClasses(s,row('S001'))[0].studentIds.includes('S001'),true);
 assert.equal(directoryInformation(s,row('V001'),false).primary,'访客账号');
 assert.match(directoryInformation(s,row('V001'),true).primary,/积分/);
 assert.equal(directoryDate('invalid'), '');
});
