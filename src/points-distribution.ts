import {promisifyRequest} from 'idb-keyval';
import {activeUser,type User,type Store,type Org,type Classroom} from './identity.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {classTeacherIds} from './class-teachers.ts';
import {organizationPathItems} from './organization-tree.ts';
import {pointsRange,pointKey,type WalletRow,type JobRow} from './points-projection.ts';
import {withPoints,scanPoints,getAccount,pointPage,type PointsRead} from './points-query.ts';
import {walletChanges,readWallets} from './points-accounts.ts';
import {commerceChanges} from './commerce-index.ts';
import {StoreConflict} from './history-storage.ts';
import {commitActivity,historyContext,currentProject} from './local-persistence.ts';
import {activityRow,activityKey,activityChange} from './activity-records.ts';
import {patchFor,type Cell} from './learning-database.ts';
import {type DistributionRequest,createDistributionJob,processDistributionBatch,retryDistributionFailures,distributionCounts,recentMatchingDistribution,DISTRIBUTION_BATCH_SIZE} from './credit-distribution-jobs.ts';
import {type AllocationRole} from './credit-allocation.ts';
import {grantAccountCredits,remoteAccountCredits,remoteAccountId,creditsChanged} from './account-credits-client.ts';

const pageName='额度与兑换码';
type PersonRole=Exclude<AllocationRole,'访客端'>;
type Filter={role:PersonRole;cls:string;org:string;query:string;page:number;selected:Set<string>;onlySelected:boolean};
async function lookup(ctx:PointsRead,lane:'classes'|'orgs'|'users',id:string){
 const cell=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,dirKey(lane,id)]));
 return cell&&directoryEntry(cell).row;
}
export async function scopeOptions(store:Store,lane:'orgs'|'classes',page:number,selected:string,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const prefix=[ctx.space,9,lane,'',''];
  const range=pointsRange(prefix),count=await promisifyRequest(ctx.table.count(range));
  const pages=Math.max(1,Math.ceil(count/24)),current=Math.min(page,pages);
  const req=ctx.table.openKeyCursor(range);
  let cursor=await promisifyRequest(req);
  if(cursor&&current>1){cursor.advance((current-1)*24);cursor=await promisifyRequest(req)}
  const keys=cursor?await promisifyRequest(ctx.table.getAllKeys(IDBKeyRange.bound(cursor.key,range.upper,false,true),24)):[];
  const ids=keys.map(key=>String((key as IDBValidKey[])[6]));
  if(selected&&!ids.includes(selected))ids.unshift(selected);
  const rows=await Promise.all(ids.map(id=>lookup(ctx,lane,id)));
  return {pages,current,rows:rows.flatMap(r=>r?[{id:String(r.id),name:String(r.name)}]:[])};

 },signal);
}
async function accountWindow(ctx:PointsRead,ids:string[]){
 return Promise.all(ids.map(id=>getAccount(ctx,id)));
}
function person(row:WalletRow):User{
 return {id:row.id,role:row.role,status:row.enabled?'启用':'停用',name:row.name,orgId:row.orgId,access:'普通',phone:''};
}
export async function recipientPage(store:Store,filter:Filter,signal:AbortSignal,all=false){
 return withPoints(store,pageName,async ctx=>{
  const {role,cls,org,query,selected,onlySelected}=filter;
  const prefix=pointKey(ctx.space,'active',role);
  const orgs=new Map<string,Org[]>();
  async function path(id:string){
   if(orgs.has(id))return orgs.get(id)!;
   const nodes:Org[]=[],seen=new Set<string>();
   let cursor=id;
   while(cursor&&!seen.has(cursor)){
    seen.add(cursor);
    const entry=await lookup(ctx,'orgs',cursor) as Org|undefined;
    if(!entry)break;
    nodes.push(entry);cursor=entry.id==='O00'?'':entry.parentId||'O00';
   }
   const result=organizationPathItems({...store,orgs:nodes},id);
   if(orgs.size<64)orgs.set(id,result);
   return result;
  }
  const c=cls?await lookup(ctx,'classes',cls) as Classroom|undefined:undefined;
  const members=cls?new Set(c?(role==='教师端'?classTeacherIds(c):c.studentIds):[]):null;
  const term=query.trim().toLowerCase();
  const matches=async(row:WalletRow)=>{
   if(members&&!members.has(row.id))return false;
   if(!org&&!term)return true;
   const parents=await path(row.orgId);
   return (!org||parents.some(p=>p.id===org))&&(!term||[row.name,row.id,row.number,...parents.map(p=>p.name)].join(' ').toLowerCase().includes(term));
  };
  const filtered=!!(org||cls||term),page=Math.max(0,filter.page),size=10;
  let n=0,inFilter=0;
  const results:WalletRow[]=[],ids:string[]=[],invalid=new Set<string>();
  function accept(row:WalletRow){
   if(n<(page+1)*size){
    if(n%size===0)results.length=0;
    results.push(row);
   }
   if(all)ids.push(row.id);
   n++;
  }
  if(!onlySelected&&(!filtered&&!all)){
   n=await promisifyRequest(ctx.table.count(pointsRange(prefix)));
   const current=Math.min(page,Math.max(0,Math.ceil(n/size)-1));
   await scanPoints<string>(ctx,prefix,current*size,async rows=>{
    for(const row of await accountWindow(ctx,rows))if(row)results.push(row);
    return false as const;
   },size);
  }else if(!onlySelected){
   await scanPoints<string>(ctx,prefix,0,async keys=>{
    const rows=await accountWindow(ctx,keys);
    const allowed=await Promise.all(rows.map(row=>row&&matches(row)));
    rows.forEach((row,i)=>{if(row&&allowed[i])accept(row)});
   });
  }
  const keys=[...selected];
  for(let i=0;i<keys.length;i+=64){
   const batch=keys.slice(i,i+64);
   const rows=await accountWindow(ctx,batch);
   const allowed=await Promise.all(rows.map(row=>row&&matches(row)));
   rows.forEach((row,j)=>{
    if(!row?.enabled||row.role!==role){invalid.add(batch[j]);return}
    if(onlySelected)accept(row);
    if(allowed[j])inFilter++;
   });
  }
  const rows=await Promise.all(results.map(async row=>({
   ...row,profilePhoto:(await lookup(ctx,'users',row.id) as User|undefined)?.profilePhoto,path:await path(row.orgId)
  })));
  return {rows,total:n,inFilter,invalid,ids};
 },signal);
}
export function jobPage(store:Store,page:number,signal:AbortSignal){
 return withPoints(store,pageName,ctx=>pointPage<JobRow,JobRow>(ctx,pointKey(ctx.space,'jobs'),page,10,signal,row=>row),signal);
}
export function jobDetail(store:Store,id:string,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const cell=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,activityKey('creditDistributionJobs',id)]));
  return cell&&activityRow<'creditDistributionJobs'>(cell).row;
 },signal);
}
export function previewJob(store:Store,request:DistributionRequest,page:number,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const ids=request.recipientIds.slice(page*20,page*20+20);
  const rows=await accountWindow(ctx,ids);
  const known=new Map(rows.flatMap(item=>item?[ [item.id,item.name] as const ]:[]));
  let matching=false;
  await scanPoints<JobRow>(ctx,pointKey(ctx.space,'jobs'),0,async batch=>{
   for(const job of batch){
    if(job.role!==request.role||job.counts.total!==request.recipientIds.length||job.amount!==request.amount||Date.now()-Date.parse(job.createdAt)>86400000)continue;
    const cell=await promisifyRequest<Cell>(ctx.table.get([ctx.space,activityKey('creditDistributionJobs',job.id)]));
    if(recentMatchingDistribution({...store,creditDistributionJobs:[activityRow<'creditDistributionJobs'>(cell).row]},request)){
     matching=true;return false;
    }
   }
  });
  return {known,matching};
 },signal);
}

function actorFor(store:Store){
 const actor=activeUser(store,historyContext(store)?.actor??null);
 if(!actor)throw new StoreConflict();
 return actor;
}
export async function startJob(store:Store,request:DistributionRequest){
 const actor=actorFor(store);
 const patch=await withPoints(store,pageName,async ctx=>{
  const users=[actor];
  if(request.role!=='访客端')for(let i=0;i<request.recipientIds.length;i+=64){
   ctx.check();
   for(const row of await accountWindow(ctx,request.recipientIds.slice(i,i+64)))if(row)users.push(person(row));
  }
  const next=createDistributionJob({...store,users},actor,request);
  const change=activityChange('creditDistributionJobs',next.creditDistributionJobs![0],-Date.now()*1000);
  return {...patchFor([change],new Map()),sequence:ctx.sequence};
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
  const source=retry?retryDistributionFailures(active,actor,id):active;
  const targets=source.creditDistributionJobs![0].recipients.filter(r=>r.status==='pending').slice(0,DISTRIBUTION_BATCH_SIZE);
  if(!targets.length)return {counts:distributionCounts(job)};
  const ids=targets.map(r=>r.id);
  const visitor=job.role==='访客端';
  const {view,cells}=await readWallets(ctx.table,ctx.space,source,visitor?[]:ids);
  cells.set(key,cell);
  if(visitor)for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(async owner=>{
   const k='commerce-visitor:'+JSON.stringify([owner]);
   const item=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,k]));
   if(item)cells.set(k,item);
  }));
  const next=processDistributionBatch(view,actor,id),updated=next.creditDistributionJobs![0];
  const changes=[activityChange('creditDistributionJobs',updated,rank)];
  const batch=next.creditAllocationBatches!==view.creditAllocationBatches?next.creditAllocationBatches?.[0]:undefined;
  if(batch){
   changes.push(activityChange('creditAllocationBatches',batch,-Date.now()*1000));
   const audit=next.audits[0];
   changes.push({key:dirKey('audits',audit.id),value:{rank:-Date.now()*1000,row:audit}});
   changes.push(...(visitor?commerceChanges(view,next,cells):walletChanges(view,next,cells)));
  }
  const patch={...patchFor(changes,cells),sequence:ctx.sequence};
  return {patch,batch,counts:distributionCounts(updated)};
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
