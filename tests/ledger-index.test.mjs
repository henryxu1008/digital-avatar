import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,grantPoints,nextLedgerId,scopedLedgerTotals,scopedState,updateScoped} from '../src/identity.ts';
import {avatarTestRecorded,buildLedgerIndex,extendLedgerIndex,ledgerIndex,ledgerTotals,ledgerView,prependLedger} from '../src/ledger-index.ts';
import {walletAllocation,debitParts,spendablePoints} from '../src/wallet-allocation.ts';
import {studentWallet,redeemWalletCode} from '../src/student-wallet.ts';
import {createCreditCode,codeUses,reconciliationRows,reviewReconciliation} from '../src/credit-governance.ts';
import {courseGrantUsage} from '../src/course-grant-budget.ts';
import {teacherGrantRecords} from '../src/teacher-course-credit-records.ts';
import {reconcileAccountBalance} from '../src/account-credits-client.ts';
import {allocateCreditBatch} from '../src/credit-allocation.ts';
import {allocateTeacherPoints} from '../src/teacher-credit-allocation.ts';
import {recordLocalVoiceCharge} from '../src/local-voice-credit.ts';
import {courseReferenceLabels,deleteCourse} from '../src/course-deletion.ts';
import {accountChanges,accountRoot,accountView} from '../src/account-records.ts';
import {patchFor,previewJournal,StoreConflict} from '../src/learning-database.ts';
import {materialReferenceCount} from '../src/course-materials.ts';
import {buildCatalogReferences,attachCatalogReferences,withoutCatalogReferences,mergeCatalogReferences} from '../src/catalog-references.ts';

test('course deletion still respects compact ledger charges and hidden Studio catalogs',()=>{
 const s=legacySeedStore(),teacher=activeUser(s,'T001'),name='private-material.pdf';
 const ids=[8101,8102,8103,8104,8105],label=['个人学习、商品或积分记录'];
 const source=s.courses.find(c=>c.id===1);
 s.courses.push(...ids.map(id=>({...source,id,materials:[name]})));
 for(const id of ids)assert.deepEqual(courseReferenceLabels(s,id),[]);
 const catalog={
  studioTasks:[{id:'private-task',courseId:8103,materials:[name],goal:'private-goal'}],
  learningArtifacts:[{id:'private-artifact',courseId:8104,materials:[name],content:'private-body'},
   {id:'same-course',courseId:8103},{id:'standalone'}]
 };
 const ledger=[{id:2,amount:-1,reason:'charge',courseId:8101},{id:1,amount:-3,reason:'grant',grantCourseId:8102}];
 const full={...s,personal:{...s.personal,S001:{...s.personal.S001,ledger,...catalog}}};
 const view=compact({...s,personal:{...s.personal,S001:{...s.personal.S001,ledger}}});
 assert.equal(view.personal.S001.ledger.length,0);
 assert.deepEqual(buildCatalogReferences({studioTasks:catalog.studioTasks}),{courses:[8103],counts:{8103:1}});
 assert.deepEqual(buildCatalogReferences(catalog),{courses:[8103,8104],counts:{8103:2,8104:1}});
 const prior=JSON.stringify(view);
 attachCatalogReferences(view,buildCatalogReferences({studioTasks:catalog.studioTasks}));
 attachCatalogReferences(view,buildCatalogReferences({learningArtifacts:catalog.learningArtifacts}));
 assert.equal(JSON.stringify(view),prior);
 for(const id of ids.slice(0,4)){
  assert.deepEqual(courseReferenceLabels(full,id),label);
  assert.deepEqual(courseReferenceLabels(view,id),label);
  assert.equal(deleteCourse(view,teacher,id),view);
  assert.equal(materialReferenceCount(view,id,name),0);
  assert.equal(materialReferenceCount(full,id,name),0);
 }
 assert.notEqual(deleteCourse(view,teacher,8105),view);
 const pending={...view,personal:{...view.personal,S001:{...view.personal.S001,
  ledger:prependLedger(view.personal.S001.ledger,{id:3,amount:-1,reason:'pending',courseId:8105})}}};
 assert.deepEqual(courseReferenceLabels(pending,8105),label);
 assert.deepEqual(courseReferenceLabels(view,8105),[]);
 const next={...view};
 attachCatalogReferences(next,buildCatalogReferences({}));
 assert.deepEqual(courseReferenceLabels(next,8103),[]);
 assert.deepEqual(courseReferenceLabels(view,8103),label);
 assert.deepEqual(courseReferenceLabels(withoutCatalogReferences(view),8103),[]);
});

test('catalog reference merge accepts concurrent additions and rejects missing or removed course keys',()=>{
 const refs=(...courses)=>buildCatalogReferences({studioTasks:courses.map(courseId=>({courseId}))});
 const previous=refs(2),first=refs(2,3),second=refs(1,2);
 assert.deepEqual(mergeCatalogReferences(previous,first,second),refs(1,2,3));
 assert.deepEqual(mergeCatalogReferences(previous,second,second),refs(1,1,2));
 assert.deepEqual(mergeCatalogReferences(refs(),first,second),refs(1,2,2,3));
 assert.deepEqual(first,refs(2,3));
 for(const invalid of [undefined,null,[],{},previous,refs(),refs(1,3),{courses:[2,3,3],counts:{2:1,3:1}},
  {courses:[2,'4'],counts:{2:1,4:1}},{courses:[2,3],counts:{2:2}},{courses:[2],counts:{2:2.5}},
  {courses:[2],counts:{2:Number.MAX_SAFE_INTEGER+1}},{courses:[2],counts:{2:3,4:1}}]){
  assert.equal(mergeCatalogReferences(previous,first,invalid),undefined);
  assert.equal(mergeCatalogReferences(previous,invalid,second),undefined);
 }
 assert.equal(mergeCatalogReferences(undefined,first,second),undefined);
 const plusArtifact=buildCatalogReferences({studioTasks:[{courseId:2}],learningArtifacts:[{courseId:2}]});
 assert.notDeepEqual(plusArtifact,previous);
 assert.deepEqual(mergeCatalogReferences(previous,plusArtifact,refs(2,2,2)),refs(2,2,2,2));
 // One tab removes the last task while the other creates a same-course
 // artifact. Reject either ordering, including a partial count decrease.
 assert.equal(mergeCatalogReferences(previous,refs(),plusArtifact),undefined);
 assert.equal(mergeCatalogReferences(previous,plusArtifact,refs()),undefined);
 assert.equal(mergeCatalogReferences(plusArtifact,refs(1,2,3),refs(2,2,4)),undefined);
 assert.equal(mergeCatalogReferences(previous,plusArtifact,{courses:[2],counts:{2:Number.MAX_SAFE_INTEGER}}),undefined);
});

test('catalog reference conflicts cover task removal and simultaneous same-course artifact insert in separate tabs',()=>{
 const task={id:'task',courseId:81},artifact={id:'artifact',courseId:81};
 const owner={points:0,ledger:[],studioTasks:[task],learningArtifacts:[]};
 const before={personal:{S001:owner}},cells=new Map(),head={last:'',sequence:0};
 previewJournal(cells,head,[patchFor(accountChanges(null,before,cells),cells)]);
 const change=fields=>patchFor(accountChanges(before,{personal:{S001:{...owner,...fields}}},cells),cells);
 const add=change({learningArtifacts:[artifact]}),remove=change({studioTasks:[]});
 for(const pair of [[add,remove],[remove,add]]){
  assert.throws(()=>previewJournal(new Map(cells),head,pair),StoreConflict);
 }
 const concurrent=change({studioTasks:[{id:'new',courseId:82},task]});
 previewJournal(cells,head,[add,concurrent]);
 assert.deepEqual(cells.get('catalog:["S001"]').value,{courses:[81,82],counts:{81:2,82:1}});
 const scope={actor:'T001',owners:new Set(['T001']),links:new Set()};
 const hidden=accountView(accountRoot(before),cells,scope,'test',2);
 assert.equal(hidden.personal.S001.studioTasks,undefined);
 assert.equal(hidden.personal.S001.learningArtifacts,undefined);
 for(const id of [81,82])assert.deepEqual(courseReferenceLabels(hidden,id),['个人学习、商品或积分记录']);
});

function compact(s){
 const personal={};
 for(const [id,p] of Object.entries(s.personal)){
  const index=JSON.parse(JSON.stringify(ledgerIndex(p.ledger)));
  personal[id]={...p,ledger:ledgerView(index)};
 }
 return {...s,personal};
}

test('100,000 ordinary charges, voice receipts and batch credits need only account and class aggregates',()=>{
 const n=100000,rows=Array.from({length:n},(_,i)=>({
  id:n-i,classId:i%2?'__proto__':'C01',courseId:i%8,reason:'row-'+i,
  ...(i%2?{amount:1,allocationId:'batch:'+i+':S001'}:{amount:-0.0001,voiceRequestId:'voice-'+i})
 }));
 const index=buildLedgerIndex(rows),summary=JSON.stringify(index);
 assert.equal(index.count,n);
 assert.equal(index.maxId,n);
 assert.equal(index.controls.length,0);
 assert.ok(summary.length<3000);
 assert.ok(!summary.includes('row-'));
 const loaded=JSON.parse(summary),view=ledgerView(loaded);
 assert.equal(ledgerView(loaded),view);
 assert.equal(view.length,0);
 assert.equal(spendablePoints(view),49995);
 assert.deepEqual(ledgerTotals(view,new Set(['__proto__'])),{count:50000,incomeUnits:500000000,expenseUnits:0,courseIds:[1,3,5,7]});
 const original=JSON.stringify(loaded);
 const extended=extendLedgerIndex(loaded,[{id:n+1,amount:-1.001,courseId:3,classId:'C01',reason:'new'}]);
 assert.equal(JSON.stringify(loaded),original);
 assert.equal(extended.count,n+1);
 assert.equal(spendablePoints(ledgerView(extended)),49993.999);
 assert.equal(ledgerTotals(ledgerView(extended),new Set(['C01'])).expenseUnits,60010);
 assert.equal(extended.courses[3].usedUnits,10010);
});

test('stable duplicate timestamps and split debits survive incremental appends and JSON round trips',()=>{
 const history=[
  {id:30,amount:-3,reason:'debit',courseId:8,walletParts:{'充值':1,'订阅':2}},
  {id:10,amount:2,reason:'gift'},
  {id:20,amount:5,reason:'paid',walletKind:'充值'},
  {id:10,amount:-1,reason:'same timestamp'},
  {id:11,amount:4,reason:'subscription',walletKind:'订阅'}
 ];
 const index=buildLedgerIndex(history),view=ledgerView(index);
 assert.deepEqual(walletAllocation(view).balances,{'赠送':1,'订阅':2,'充值':4});
 const parts=debitParts(view,4);
 assert.deepEqual(parts,{'赠送':1,'订阅':2,'充值':1});
 const debit={id:31,amount:-4,reason:'debit',walletParts:parts},refund={id:32,amount:4,reason:'refund',walletParts:parts};
 const debited=prependLedger(view,debit),restored=prependLedger(debited,refund);
 assert.equal(spendablePoints(debited),3);
 assert.equal(debitParts(debited,3.001),undefined);
 assert.equal(spendablePoints(restored),7);
 assert.equal(restored[1],debit);
 assert.deepEqual(ledgerIndex(restored),buildLedgerIndex([refund,debit,...history]));
 assert.deepEqual(ledgerIndex(restored),extendLedgerIndex(index,[refund,debit]));
 assert.equal(walletAllocation(restored).courseUsed.get(8),3);
 assert.equal(spendablePoints(ledgerView(extendLedgerIndex(index,[{id:9,amount:2,reason:'calibration'}]))),9);
});

test('class totals follow active student membership, class attribution and role without reading other class records',()=>{
 const full=legacySeedStore(),teacher=activeUser(full,'T001'),student=activeUser(full,'S001');
 full.classes=full.classes.filter(c=>c.id==='C01');
 full.classes[0].studentIds=[student.id];
 full.personal.S001.ledger=[
  {id:4,amount:9,reason:'different class',classId:'C02',courseId:12},
  {id:3,amount:2,reason:'unassigned'},
  {id:2,amount:-0.003,reason:'study',classId:'C01',courseId:1},
  {id:1,amount:10,reason:'gift',classId:'C01',courseId:1}
 ];
 full.personal.S001.points=20.997;
 const s=compact(full);
 assert.equal(scopedState(s,teacher).points,9.997);
 assert.deepEqual(scopedLedgerTotals(s,teacher),{count:2,incomeUnits:100000,expenseUnits:30,courseIds:[1]});
 assert.equal(scopedLedgerTotals(s,student).count,4);
 assert.equal(scopedLedgerTotals(s,activeUser(s,'A001')).count,scopedLedgerTotals(full,activeUser(full,'A001')).count);
 assert.equal(scopedLedgerTotals({...s,classes:[]},teacher).count,0);
 const disabled={...s,users:s.users.map(u=>u.id===student.id?{...u,status:'停用'}:u)};
 assert.equal(scopedLedgerTotals(disabled,teacher).count,0);
 assert.equal(scopedLedgerTotals(disabled,student).count,0);
 const edited=updateScoped(s,student,d=>({...d,points:d.points-1,ledger:[{id:5,amount:-1,reason:'study'},...d.ledger]}));
 assert.equal(spendablePoints(edited.personal.S001.ledger),19.997);
});

test('older teacher grants, recipients, code and batch receipts survive new transactions and reopen',()=>{
 let s=compact(legacySeedStore());
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=grantPoints(s,teacher,'C01',5,1,'shared',['S001','S003']);
 s=createCreditCode(s,admin,{code:'CAMPUS-ARCHIVE',amount:50,kind:'订阅',limit:2,expiresAt:new Date(Date.now()+86400000).toISOString()});
 s=redeemWalletCode(s,student,'CAMPUS-ARCHIVE');
 s=allocateTeacherPoints(s,admin,teacher.id,5,'prior');
 const batch={role:'学生端',id:'distribution',amount:3,recipientIds:[student.id]};
 s=compact(allocateCreditBatch(s,admin,batch));
 assert.equal(allocateCreditBatch(s,admin,batch),s);
 assert.equal(allocateTeacherPoints(s,admin,teacher.id,5,'prior'),s);
 assert.equal(redeemWalletCode(s,student,'CAMPUS-ARCHIVE'),s);
 assert.equal(codeUses(s,'CAMPUS-ARCHIVE'),1);
 assert.equal(grantPoints(s,teacher,'C01',5,1,'shared'),s);
 assert.equal(courseGrantUsage(s,1).used,10);
 assert.deepEqual(teacherGrantRecords(s,teacher).find(r=>r.id==='shared').recipients.map(r=>r.id).sort(),['S001','S003']);
 assert.equal(studentWallet(s,student).available,158);
 assert.equal(studentWallet(s,student).courses.find(c=>c.id===1).granted,5);
 assert.equal(studentWallet(s,teacher).available,995);
 const before=s.personal.S001.ledger,updated=grantPoints(s,teacher,'C01',1,1,'next',['S001']);
 assert.equal(updated.personal.S001.ledger.at(-1),before.at(-1));
 assert.equal(ledgerIndex(updated.personal.S001.ledger).count,ledgerIndex(before).count+1);
 assert.equal(courseGrantUsage(updated,1).used,11);
});

test('remote reconciliation and chained local charges use all history even after the receipt page is evicted',()=>{
 let s=legacySeedStore();
 const p=s.personal.S001,max=Date.now()+100000;
 p.ledger=[{id:max,amount:-1,reason:'分身对话测试 · old · model · 输入 1 / 输出 2 Token'},{id:1,amount:101,reason:'opening'}];
 s=compact(s);
 assert.equal(avatarTestRecorded(s.personal.S001.ledger,'old'),true);
 assert.equal(avatarTestRecorded(s.personal.S001.ledger,'o'),false);
 assert.equal(nextLedgerId(s.personal.S001.ledger),max+1);
 assert.equal(reconcileAccountBalance(s,'S001',100),s);
 const req='11111111-2222-3333-4444-555555555555';
 const charged=recordLocalVoiceCharge(s,'S001',req,1.001);
 assert.equal(recordLocalVoiceCharge(charged,'S001',req,1.001),charged);
 assert.equal(spendablePoints(charged.personal.S001.ledger),98.999);
 const settled=reconcileAccountBalance(charged,'S001',105);
 assert.equal(settled.personal.S001.ledger[0].amount,6.001);
 assert.equal(settled.personal.S001.ledger[0].id,max+2);
 const reloaded=compact(settled);
 assert.equal(reconcileAccountBalance(reloaded,'S001',105),reloaded);
 assert.equal(spendablePoints(reloaded.personal.S001.ledger),105);
});

test('manual reconciliation recognizes a legacy review, but not a same-total replacement ledger',()=>{
 const full=legacySeedStore(),admin=activeUser(full,'A001');
 full.personal.S001.ledger=[{id:2,amount:-1,reason:'old debit'},{id:1,amount:100,reason:'gift'}];
 full.reconciliationReviews=[{ownerId:'S001',fingerprint:JSON.stringify([100,[[2,-1],[1,100]]]),reason:'historical review'}];
 const view=s=>reconciliationRows(s,admin).find(r=>r.ownerId==='S001');
 const s=compact(full);
 assert.equal(view(s).review.reason,'historical review');
 full.personal.S001.ledger[1].id=0;
 const replacement=compact(full);
 assert.equal(view(replacement).review,undefined);
 const reviewed=compact(reviewReconciliation(replacement,admin,'S001','second review'));
 assert.equal(view(reviewed).review.reason,'second review');
 assert.equal(view(reviewed).difference,1);
});
