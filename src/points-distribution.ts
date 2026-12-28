import {seek} from './index-pages.ts';
import {promisifyRequest} from 'idb-keyval';
import {activeUser,type Store} from './identity.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {jobCounts,rosterOf,visitRoster,memberOrdinal,splitRosterChange,type RecipientFilter,type Roster} from './roster-records.ts';
import {draftRows,readDraft,type DraftRow,type RosterDraft} from './roster-draft.ts';
import {eligible,draftPage,editSelection} from './points-selection.ts';
import {guestRead} from './visitor-store.ts';
import type {Change} from './learning-records.ts';
import {pointsRange,pointKey,type JobRow} from './points-projection.ts';
import {withPoints,scanPoints,pointPage,type PointsRead} from './points-query.ts';
import {walletChanges,readWallets} from './points-accounts.ts';
import {commerceChanges} from './commerce-index.ts';
import {StoreConflict} from './history-storage.ts';
import {commitActivity,historyContext,currentProject} from './local-persistence.ts';
import {activityRow,activityKey,activityChange} from './activity-records.ts';
import {patchFor,type Cell} from './learning-database.ts';
import {type DistributionRequest,type DistributionRecipient,distributionHeader,processDistributionBatch,retryDistributionFailures,distributionCounts,DISTRIBUTION_BATCH_SIZE} from './credit-distribution-jobs.ts';
import {grantAccountCredits,remoteAccountCredits,remoteAccountId,creditsChanged} from './account-credits-client.ts';

export {recipientPage,editSelection} from './points-selection.ts';
export type JobRequest=DistributionRequest&{draft?:RosterDraft};
const pageName='额度与兑换码';
export async function scopeOptions(store:Store,lane:'orgs'|'classes',page:number,selected:string,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const prefix=[ctx.space,9,lane,'',''];
  const range=pointsRange(prefix),count=await promisifyRequest(ctx.table.count(range));
  const pages=Math.max(1,Math.ceil(count/24)),current=Math.min(page,pages);
  const window=await seek(ctx.table,range,(current-1)*24);
  const keys=window?await promisifyRequest(ctx.table.getAllKeys(window,24)):[];
  const ids=keys.map(key=>String((key as IDBValidKey[])[6]));
  if(selected&&!ids.includes(selected))ids.unshift(selected);
  const rows=await Promise.all(ids.map(async id=>{
   if(lane==='classes')return promisifyRequest<string|undefined>(ctx.table.get([ctx.space,12,'name',lane,id]));
   const cell=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,dirKey(lane,id)]));
   return cell&&String(directoryEntry(cell).row.name);
  }));
  return {pages,current,rows:rows.flatMap((name,i)=>name?[{id:ids[i],name}]:[])};

 },signal);
}
export function jobPage(store:Store,page:number,signal:AbortSignal){
 return withPoints(store,pageName,ctx=>pointPage<JobRow,JobRow>(ctx,pointKey(ctx.space,'jobs'),page,10,signal,row=>row),signal);
}

export function jobDetail(store:Store,id:string,signal:AbortSignal,page=0,status:RecipientFilter='all'){
 return withPoints(store,pageName,async ctx=>{
  const cell=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,activityKey('creditDistributionJobs',id)]));
  if(!cell)return;
  const {row}=activityRow<'creditDistributionJobs'>(cell);
  const counts=jobCounts(cell),total=status==='all'?counts.total:counts[status];
  const start=Math.min(page,Math.max(0,Math.ceil(total/20)-1))*20;
  const recipients:DistributionRecipient[]=[];
  await visitRoster(ctx,cell,status,start,20,rows=>{recipients.push(...rows)});
  return {...row,recipients,counts};
 },signal);
}
function actorFor(store:Store){
 const actor=activeUser(store,historyContext(store)?.actor??null);
 if(!actor)throw new StoreConflict();
 return actor;
}
async function selectionMatches(ctx:PointsRead,request:JobRequest,id:string){
 const all=async(ids:string[])=>(await Promise.all(ids.map(key=>memberOrdinal(ctx,id,key)))).every(i=>i!==undefined);
 if(!request.draft){
  for(let i=0;i<request.recipientIds.length;i+=64)if(!await all(request.recipientIds.slice(i,i+64)))return false;
  return true;
 }
 let count=0;
 await scanPoints<DraftRow>(ctx,draftRows(ctx.space,request.draft),0,async rows=>{
  if(!await all(rows.map(r=>r.id)))return false;
  count+=rows.length;
 });
 return count===request.draft.count;
}
export function previewJob(store:Store,request:JobRequest,page:number,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const d=request.draft;
  if(d)await readDraft(ctx.table,ctx.space,actorFor(store).id,request.role,d);
  const total=d?.count??request.recipientIds.length;
  const ids=d?(await draftPage(ctx,d,page*20,20)).map(r=>r.id):request.recipientIds.slice(page*20,page*20+20);
  const rows=await eligible(ctx,request.role,ids);
  const known=new Map(rows.flatMap(item=>item?[ [item.id,item.name] as const ]:[]));
  let matching=false;
  await scanPoints<JobRow>(ctx,pointKey(ctx.space,'jobs'),0,async batch=>{
   for(const job of batch){
    const age=Date.now()-Date.parse(job.createdAt);
    if(job.role!==request.role||job.counts.total!==total||job.amount!==request.amount||age<0||age>86400000)continue;
    if(await selectionMatches(ctx,request,job.id)){matching=true;return false}
   }
  });
  return {known,matching,ids};
 },signal);
}
export async function startJob(store:Store,request:JobRequest){
 const actor=actorFor(store);
 let d=request.draft;
 const filter={role:request.role,org:'',cls:'',page:0,query:'',onlySelected:false};
 if(d&&request.recipientIds.length)throw new StoreConflict();
 if(d)d=await editSelection(store,{...filter,draft:d},'refresh');
 else if(request.recipientIds.length>64)d=await editSelection(store,filter,{ids:request.recipientIds});
 const patch=await withPoints(store,pageName,async ctx=>{
  if(d)await readDraft(ctx.table,ctx.space,actor.id,request.role,d);
  const total=d?.count??request.recipientIds.length;
  const row=distributionHeader(store,actor,request,total);
  let roster:Roster|undefined;
  if(total>64)roster={counts:{success:0,pending:total,failed:0,total}};
  else{
   const ids=d?(await draftPage(ctx,d,0,64)).map(r=>r.id):request.recipientIds;
   if(new Set(ids).size!==total)throw new Error('请选择不重复的账户。');
   for(const item of await eligible(ctx,request.role,ids)){
    if(!item)throw new Error('部分账户已停用或不存在，请重新核对范围。');
    row.recipients.push({id:item.id,name:item.name,status:'pending'});
   }
  }
  const change=activityChange('creditDistributionJobs',row,-Date.now()*1000);
  if(roster)change.value={...change.value as object,roster};
  return {...patchFor([change],new Map()),sequence:ctx.sequence,rosterDraft:d};
 });
 await commitActivity(store,patch);
}

export async function prepareDistribution(store:Store,id:string,retry=false){
 const actor=actorFor(store);
 return withPoints(store,pageName,async ctx=>{
  const key=activityKey('creditDistributionJobs',id);
  const cell=await promisifyRequest<Cell>(ctx.table.get([ctx.space,key]));
  if(!cell)throw new StoreConflict();
  const {row:job,rank}=activityRow<'creditDistributionJobs'>(cell);
  const active={...store,creditDistributionJobs:[job]};
  const roster=rosterOf(cell),prior=jobCounts(cell);
  const members:Cell[]=[],ordinals:number[]=[],recipients:DistributionRecipient[]=[];
  const restart=retry&&!prior.pending&&prior.failed>0;
  if(!prior.pending&&!restart)return {counts:prior};
  if(roster){
   await visitRoster(ctx,cell,restart?'failed':'pending',0,DISTRIBUTION_BATCH_SIZE,(rows,cells,indices)=>{
    recipients.push(...rows);
    members.push(...cells);
    ordinals.push(...indices);
   });
   if(members.length!==Math.min(DISTRIBUTION_BATCH_SIZE,restart?prior.failed:prior.pending))throw new StoreConflict();
   active.creditDistributionJobs=[{...job,recipients}];
  }
  const source=restart?retryDistributionFailures(active,actor,id):active;
  const targets=source.creditDistributionJobs![0].recipients.filter(r=>r.status==='pending').slice(0,DISTRIBUTION_BATCH_SIZE);
  const ids=targets.map(r=>r.id);
  const visitor=job.role==='访客端';
  const {view,cells}=visitor?await guestRead(ctx.table,ctx.space,source,ids):await readWallets(ctx.table,ctx.space,source,ids);
  cells.set(key,cell);
  const next=processDistributionBatch(view,actor,id),updated=next.creditDistributionJobs![0];
  const counts=distributionCounts(updated);
  const head=activityChange('creditDistributionJobs',updated,rank);
  const changes:Change[]=[head];
  if(roster){
   const retrying=restart||roster.retryAfter!==undefined;
   counts.success+=prior.success;
   counts.failed+=restart?0:prior.failed;
   counts.total=prior.total;
   counts.pending=counts.total-counts.success-counts.failed;
   const progress:Roster=retrying&&counts.pending?{counts,retryAfter:ordinals.at(-1)}:{counts};
   head.value={row:{...updated,recipients:[]},rank,roster:progress};
   members.forEach((member,i)=>{
    cells.set(member.key,member);
    changes.push({key:member.key,value:updated.recipients[i]});
   });
  }
  const batch=next.creditAllocationBatches!==view.creditAllocationBatches?next.creditAllocationBatches?.[0]:undefined;
  if(batch){
   changes.push(...splitRosterChange(activityChange('creditAllocationBatches',batch,-Date.now()*1000)));
   const audit=next.audits[0];
   changes.push({key:dirKey('audits',audit.id),value:{rank:-Date.now()*1000,row:audit}});
   changes.push(...(visitor?commerceChanges(view,next,cells):walletChanges(view,next,cells)));
  }
  const patch={...patchFor(changes,cells),sequence:ctx.sequence};
  return {patch,batch,counts};
 });
}
export async function advanceDistribution(store:Store,id:string,retry=false){
 const actor=actorFor(store);
 const {patch,batch,counts}=await prepareDistribution(store,id,retry);
 if(patch){
  if(remoteAccountCredits&&batch){
   historyContext(store)?.check();
   await grantAccountCredits(actor.id,batch.id,batch.recipients.map(t=>remoteAccountId(t.id,batch.role)),batch.amount,batch.note);
  }
  await commitActivity(store,patch);
  if(remoteAccountCredits&&batch)creditsChanged();
 }
 return {store:currentProject(),counts};
}
