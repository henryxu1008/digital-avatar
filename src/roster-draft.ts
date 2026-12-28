import {promisifyRequest} from 'idb-keyval';
import {StoreConflict} from './history-storage.ts';
import type {Patch} from './learning-database.ts';
import type {DistributionJob} from './credit-distribution-jobs.ts';
import type {AllocationRole} from './credit-allocation.ts';
import {dirKey} from './directory-index.ts';
import {rosterIndex,addPendingMember,type Roster} from './roster-records.ts';

export type RosterDraft={id:string;actor:string;revision:string;count:number};
export type DraftMetadata=RosterDraft&{role:AllocationRole;sequence:number;time:number};
export type DraftRow={id:string;name:string};
export const draftRows=(space:string,d:Pick<RosterDraft,'id'|'actor'>)=>rosterIndex(space,'draft',d.actor,d.id);
const key=(space:string,d:RosterDraft)=>rosterIndex(space,'selection',d.actor,d.id);
const stamp=(space:string,d:DraftMetadata)=>rosterIndex(space,'expires',d.time,d.actor,d.id);

export async function readDraft(table:IDBObjectStore,space:string,actor:string,role:AllocationRole,d:RosterDraft){
 if(!actor||actor!==d.actor||!d.id||!d.revision||!Number.isSafeInteger(d.count)||d.count<=0)throw new StoreConflict();
 const meta=await promisifyRequest<DraftMetadata|undefined>(table.get(key(space,d)));
 if(!meta||meta.id!==d.id||meta.actor!==actor||meta.role!==role||meta.revision!==d.revision||meta.count!==d.count)throw new StoreConflict();
 return meta;
}
function clear(table:IDBObjectStore,space:string,d:DraftMetadata){
 const p=draftRows(space,d);
 table.delete(IDBKeyRange.bound(p,[...p,[]]));
 table.delete(key(space,d));
 table.delete(stamp(space,d));
}
// Closed tabs can leave abandoned drafts. They never enter archives or
// account projections. Reap a bounded set on the next edit.
export async function saveDraft(table:IDBObjectStore,space:string,next:DraftMetadata,prev?:DraftMetadata){
 const p=rosterIndex(space,'expires');
 const expired=await promisifyRequest<DraftMetadata[]>(table.getAll(IDBKeyRange.bound(p,[...p,Date.now()-86400000]),16));
 for(const item of expired)if(item.id!==next.id)clear(table,space,item);
 if(prev)table.delete(stamp(space,prev));
 if(next.count){
  table.put(next,key(space,next));
  table.put(next,stamp(space,next));
 }else clear(table,space,next);
}

// Called only inside the transaction that creates the job. The draft
// revision freezes the exact selection, the patch sequence freezes account
// eligibility. A failed write restores both the draft and the prior head.
export async function consumeRosterDraft(table:IDBObjectStore,space:string,patch:Patch,guard:()=>void){
 const d=patch.rosterDraft;
 if(!d)return;
 if(patch.items.length!==1||!patch.anchors?.some(([k])=>k===dirKey('users',d.actor)))throw new StoreConflict();
 const item=patch.items[0];
 const {row,roster}=item.value as {row:DistributionJob;roster?:Roster};
 if(item.expected!==null||item.key!=='act-creditDistributionJobs:'+JSON.stringify([row.id])||
  row.actorId!==d.actor||row.sequence!==0||row.batchIds.length||
  (roster?roster.counts.pending!==d.count||roster.counts.total!==d.count:row.recipients.length!==d.count))throw new StoreConflict();
 const meta=await readDraft(table,space,d.actor,row.role,d);
 if(meta.sequence!==patch.sequence)throw new StoreConflict();
 const p=draftRows(space,d);
 let after=p,n=0;
 for(;;){
  const rows=await promisifyRequest<DraftRow[]>(table.getAll(IDBKeyRange.bound(after,[...p,[]],true,true),64));
  guard();
  for(const r of rows){
   if(roster)addPendingMember(table,space,row.id,n,patch.id,r);
   else if(row.recipients[n]?.id!==r.id||row.recipients[n].name!==r.name||row.recipients[n].status!=='pending')throw new StoreConflict();
   n++;
  }
  if(rows.length<64)break;
  after=[...p,rows.at(-1)!.id];
 }
 if(n!==d.count)throw new StoreConflict();
 clear(table,space,meta);
}
