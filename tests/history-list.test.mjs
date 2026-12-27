import assert from 'node:assert/strict';
import test from 'node:test';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readHistoryPage,filterHistory,mergeHistory,localHistoryPage} from '../src/history-page.ts';
import {settlementReport,settlementRows} from '../src/settlement-records.ts';

const signal=new AbortController().signal;
const stream=rows=>async(visit,signal,offset)=>{
 for(let i=offset;i<rows.length;i++){
  signal.throwIfAborted();
  if(visit(rows[i])===false)break;
 }
};

test('a known count seeks to a page of 100,000 entries and filtering counts the complete owner range',async()=>{
 const visits=[],total=100000;
 const source=async(visit,signal,offset)=>{
  let count=0;
  for(let i=offset;i<total;i++){
   count++;
   if(visit(i)===false)break;
  }
  visits.push({count,offset});
 };
 const last=await readHistoryPage(source,7000,total,signal);
 assert.deepEqual(last,{total,pages:6667,current:6667,rows:Array.from({length:10},(_,i)=>99990+i)});
 const first=await readHistoryPage(source,1,total,signal);
 assert.deepEqual(visits,[{count:10,offset:99990},{count:15,offset:0}]);
 assert.equal(first.rows.length,15);
 const filtered=filterHistory(source,n=>n%1000===0);
 const page=await readHistoryPage(filtered,6,undefined,signal);
 assert.equal(page.total,100);assert.equal(page.rows[0],75000);assert.equal(page.rows.at(-1),89000);
 assert.deepEqual(visits.at(-1),{count:total,offset:0});
 const second=await readHistoryPage(filtered,2,page.total,signal);
 assert.deepEqual(visits.at(-1),{count:29001,offset:0});
 assert.equal(second.rows[0],15000);
 const removed=await readHistoryPage(filtered,200,undefined,signal);
 assert.equal(removed.current,7);
 assert.equal(removed.rows.at(-1),99000);
 assert.equal(removed.rows.length,10);
 assert.equal((await readHistoryPage(filterHistory(source,()=>false),3,undefined,signal)).total,0);
});

test('a switched account never receives a delayed response even when the underlying read completes',async()=>{
 const controller=new AbortController();
 let release;
 const request=readHistoryPage(async visit=>{
  await new Promise(resolve=>{release=resolve});
  visit({owner:'S001'});
 },1,1,controller.signal);
 controller.abort();
 release();
 await assert.rejects(request,e=>e.name==='AbortError');
});

test('same-time rows, large offsets and interleaved visitor credits retain exact order on every page',async()=>{
 const ledger=Array.from({length:650},(_,n)=>({id:'l'+n,time:1000-Math.floor(n/2)}));
 const extra=Array.from({length:150},(_,n)=>({id:'v'+n,time:1010-4*n}));
 const expected=[...ledger,...extra].sort((a,b)=>b.time-a.time);
 const source=mergeHistory(stream(ledger),extra,r=>r.time);
 for(let page=1;page<57;page++)assert.deepEqual(await readHistoryPage(source,page,expected.length,signal),localHistoryPage(expected,page));
});

test('model pages and full exports use identical filters across account tokens and unordered media',async()=>{
 const s=legacySeedStore();
 const now=new Date('2026-12-21T00:00:00Z');
 const item=n=>({id:String(n),time:new Date(+now-n*86400000).toISOString(),userId:'S001',modelName:'test',points:3});
 s.tokenUsage=Array.from({length:66},(_,n)=>({...item(n),scene:'对话',account:n%2?'个人':'平台'}));
 s.mediaUsage=[4,17,6,2,20,1].map(n=>({...item(n),task:'image-generation'}));
 s.serviceUsage=[{...item(1),buyerId:'S001',ownerId:'T001',authorShare:1,platformRetained:2},
  {...item(2),buyerId:'S002',ownerId:'T002'}];
 const all=settlementRows(s,'A001',true);
 const report=settlementReport(s,'A001',true,'全部时间',now);
 assert.deepEqual(report.summary,{calls:2,paid:1,points:6,share:1,retained:2,issue:true});
 assert.equal([...report.serviceList(true,'')].length,1);
 const rows=all.filter(r=>r.kind!=='service');
 const models=report.modelList(stream(s.tokenUsage),'全部','',s.tokenUsage.length);
 assert.equal(models.size,rows.length);
 for(let page=1;page<=6;page++)assert.deepEqual(await readHistoryPage(models.source,page,models.size,signal),localHistoryPage(rows,page));
 const exported=[];
 await models.source(row=>{exported.push(row)},signal,0);
 assert.deepEqual(exported,rows);
 const december=settlementReport(s,'A001',true,'本月',now);
 const tokens=december.modelList(stream(s.tokenUsage),'文本调用','token:1');
 const hits=await readHistoryPage(tokens.source,1,tokens.size,signal);
 assert.equal(hits.total,11);
 assert.equal(hits.rows.at(-1).id,'token:19');
 const media=december.modelList(async()=>assert.fail('media filter read tokens'),'媒体生成','');
 assert.equal((await readHistoryPage(media.source,1,media.size,signal)).total,6);
 assert.equal(settlementReport(s,'S001',true,'全部时间').modelList(stream(s.tokenUsage),'全部',''),undefined);
 const teacher=settlementReport(s,'T001',false,'全部时间');
 assert.equal(teacher.summary.calls,1);
 assert.equal(teacher.modelList(stream(s.tokenUsage),'全部',''),undefined);
 assert.equal([...teacher.serviceList(false,'S001')].length,0);
});
