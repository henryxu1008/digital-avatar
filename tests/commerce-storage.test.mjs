import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {commerceChanges,commerceOwners,commerceRestore,commerceRoot,commerceView,serviceTotals,
 serviceBuckets,visitorTotals,serviceProductUsed,commerceCourseReferenced,mediaTotal} from '../src/commerce-index.ts';
import {settlementSource,settlementSummary} from '../src/settlement-source.ts';
import {settlementReport,settlementBounds} from '../src/settlement-records.ts';
import {visitorRegistrationTime} from '../src/visitor-registration.ts';
import {reconciliationRows} from '../src/credit-governance.ts';
import {studyEvidence} from '../src/study-evidence.ts';
import {readHistoryPage} from '../src/history-page.ts';
import {visitCommerce,visitAdminEntries,buyerService,visitVisitorAllocations} from '../src/commerce-history.ts';

const time='2025-07-10T08:30:00.000Z';
const usage=(id,buyerId='S001')=>({id,sessionId:'session-'+id,buyerId,ownerId:'T001',productId:'service',productName:'复习助手',points:1.5,authorShare:0.5,platformRetained:1,time});
function apply(cells,changes){
 for(const item of changes){
  if(item.value===undefined)cells.delete(item.key);
  else cells.set(item.key,{key:item.key,value:item.value,tag:'test'});
 }
 return changes.flatMap(c=>c.history?[c.history]:[]);
}
function entries(history){
 return history.flatMap(h=>h.rows.map((data,i)=>({kind:h.kind,owner:h.owner,data,position:h.positions?.[i]??i,sequence:0})));
}
function sample(){
 const s=legacySeedStore();
 s.visitorAccounts=[{id:'V1',name:'访客',points:4,ledger:[
  {orderId:'charge',amount:-1, time},{orderId:'allocation:old',amount:2,time},{orderId:'opening:V1',amount:3,time}
 ]}];
 s.mediaUsage=[{id:'a',userId:'S001',time,points:3,courseId:1,task:'image-generation',attachment:{name:'私有图片'}},
  {id:'b',userId:'S002',time,points:8,productId:'test'}];
 s.serviceUsage=[usage('first'),usage('charge','visitor:V1'),{...usage('third'),courseId:1},{...usage('fourth'),courseId:1,authorShare:undefined}];
 return s;
}

test('100k commerce records keep only incremental counters, products and daily aggregates',()=>{
 const s=sample(),cells=new Map();
 s.serviceUsage=Array.from({length:55000},(_,i)=>({...usage('service-'+i,i%2?'S002':'S001'),courseId:1}));
 s.mediaUsage=Array.from({length:25000},(_,i)=>({...s.mediaUsage[i%2],id:'media-'+i}));
 s.visitorAccounts[0].ledger=Array.from({length:20000},(_,i)=>({orderId:'allocation:'+i,amount:0.001,time}));
 const history=apply(cells,commerceChanges(null,s,cells)),cold=commerceRoot(s),v=commerceView(cold,cells);
 assert.equal(history.reduce((sum,h)=>sum+h.rows.length,0),100000);
 assert.equal(JSON.stringify([...cells.values()]).length<7000,true);
 assert.deepEqual([cold.serviceUsage,cold.mediaUsage,cold.visitorAccounts[0].points,cold.visitorAccounts[0].ledger],
  [undefined,undefined,undefined,undefined]);
 assert.deepEqual([v.serviceUsage.length,v.mediaUsage.length,v.visitorAccounts[0].ledger.length],[0,0,0]);
 assert.equal(serviceTotals(v,'S001').count,27500);
 assert.equal(serviceTotals(v,'T001','seller').share,27500*10000);
 assert.equal(mediaTotal(v,'S001',1),12500);
 assert.equal(mediaTotal(v,'S002',undefined,new Set([1])),0);
 assert.equal(visitorTotals(v,v.visitorAccounts[0]).units,200000);
 assert.equal(commerceCourseReferenced(v,1,'media'),true);
 assert.equal(serviceProductUsed(v,'T001','service','S001'),true);
 assert.equal(serviceProductUsed(v,'T001','service','T001'),false);
 assert.deepEqual(commerceOwners(cells,'service'),['S001','S002']);
 const evidence=studyEvidence(v,v.users.find(u=>u.id==='T001'),'S001',1);
 assert.equal(evidence.questions,27500);
 assert.deepEqual(evidence.events.filter(e=>e.kind==='提问').map(e=>e.count),[27500]);
 const next={...v,serviceUsage:[usage('new')]};
 const changes=commerceChanges(v,next,cells);
 assert.deepEqual(changes.map(c=>[c.history.owner,c.history.rows.length,c.value.count]),[['S001',1,27501]]);
 assert.equal(serviceTotals(v,'S001').count,27500);
 assert.equal(serviceTotals(next,'S001').count,27501);
 assert.throws(()=>commerceChanges(next,v,cells));
});

test('restore preserves mixed-owner order with tied timestamps and rejects missing rows',()=>{
 const s=sample(),cells=new Map();
 const records=entries(apply(cells,commerceChanges(null,s,cells))).reverse();
 const view=commerceView(commerceRoot(s),cells);
 assert.deepEqual(commerceRestore(view,cells,records),s);
 assert.throws(()=>commerceRestore(view,cells,records.slice(1)));
 assert.equal(visitorRegistrationTime(view.visitorAccounts[0]),time);
 const row=reconciliationRows(view,s.users.find(u=>u.id==='A001')).find(r=>r.ownerId==='visitor:V1');
 assert.equal(row,undefined);
 const drift={...view,visitorAccounts:[{...view.visitorAccounts[0],points:4.5}]};
 const previous=JSON.stringify([4.5,s.visitorAccounts[0].ledger.map(r=>[r.orderId,r.amount,r.time])]);
 drift.reconciliationReviews=[{ownerId:'visitor:V1',fingerprint:previous,reason:'历史核查'}];
 const issue=reconciliationRows(drift,s.users.find(u=>u.id==='A001')).find(r=>r.ownerId==='visitor:V1');
 assert.equal(issue.difference,0.5);assert.equal(issue.review.reason,'历史核查');
 const updated={...view,serviceUsage:[usage('1'),usage('2','S002'),usage('3')],visitorAccounts:[{...view.visitorAccounts[0],points:6,ledger:[{orderId:'extra',amount:2,time}]}]};
 const pending=apply(cells,commerceChanges(view,updated,cells));
 const restored=commerceRestore(commerceView(commerceRoot(updated),cells),cells,records,pending);
 assert.deepEqual(restored.serviceUsage.map(x=>x.id),['1','2','3','first','charge','third','fourth']);
 assert.deepEqual(restored.visitorAccounts[0].ledger.map(r=>r.orderId),['extra','charge','allocation:old','opening:V1']);
 assert.deepEqual(restored.mediaUsage,s.mediaUsage);
});

test('buyer, visitor, seller and accounting scopes stay distinct, including service joins',async()=>{
 const s=sample(),signal=new AbortController().signal;
 const selected=[];
 await visitCommerce(s,'V1','visitor',(r,_,label)=>{selected.push([r.orderId,label])},signal,{visitorLabels:true});
 assert.deepEqual(selected,[['charge','复习助手'],['allocation:old',undefined],['opening:V1',undefined]]);
 assert.equal(await buyerService(s,'S001','charge'),undefined);
 await assert.rejects(visitCommerce(s,'S002','service',()=>{},signal,{mode:'admin'}));
 await assert.rejects(visitCommerce(s,'V1','media',()=>{},signal,{mode:'seller'}));
 await assert.rejects(visitAdminEntries(s,'T001','wallet',()=>{},signal,0));
 await assert.rejects(visitVisitorAllocations(s,'S001',()=>{},signal));
 const old=[];
 await visitVisitorAllocations(s,'A001',r=>{old.push(r.orderId)},signal,true);
 assert.deepEqual(old,['allocation:old']);
 const cells=new Map();apply(cells,commerceChanges(null,s,cells));
 const view=commerceView(commerceRoot(s),cells);
 const summary=settlementSummary(serviceBuckets(view),'T001',false);
 assert.deepEqual(summary,settlementReport(s,'T001',false,'全部时间').summary);
 const history=settlementSource(s,'T001',false,settlementBounds('全部时间'),undefined,true,'');
 const page=await readHistoryPage(history,1,undefined,signal);
 assert.deepEqual(page.rows.map(r=>r.id),['service:fourth']);
});

test('rolling-period boundaries never round a partial day to the whole day',()=>{
 const s=sample(),cells=new Map();
 s.serviceUsage=[usage('early'),{...usage('late'),time:'2025-07-10T09:30:00.000Z'}];
 apply(cells,commerceChanges(null,s,cells));
 const view=commerceView(commerceRoot(s),cells);
 assert.equal(serviceBuckets(view,Date.parse(time)+1),undefined);
 assert.equal(serviceBuckets(view,Date.parse(time))[0].count,2);
 assert.deepEqual(serviceBuckets(view,-Infinity,Date.parse(time)),[]);
});
