import {splitRosterChange} from './roster-records.ts';
import {promisifyRequest} from 'idb-keyval';
import {StoreConflict} from './history-storage.ts';
import type {Store} from './identity.ts';
import type {Cell} from './learning-database.ts';
import type {Change} from './learning-records.ts';

// Preserve the source order on import. A group is either complete or accessed
// through domain queries. A page is never passed to a whole-array reducer.
export const experimentLanes=['experimentTemplates','experimentAssignments','experimentRuns','selfExperimentRuns'] as const;
export const creditLanes=['creditDistributionJobs','creditAllocationBatches','creditAutomationAwards'] as const;
export const businessLanes=['pageVisits','leads'] as const;
const groups=[experimentLanes,creditLanes,businessLanes] as const;
export const activityLanes=[...experimentLanes,...creditLanes,...businessLanes] as const;
export type ActivityLane=typeof activityLanes[number];
export type ActivityCounts=Partial<Record<ActivityLane,number>>;
type ActivityRecord=NonNullable<Store[ActivityLane]>[number];
type Scope={counts:ActivityCounts;partial:Set<ActivityLane>;courses:Set<number>};
const marker=Symbol('projected activity');
type View=Store&{[marker]?:Scope};
const stateKey='activity-scope:[]';
export const shapeKey='activity-shape:[]';
export const activityKey=(lane:ActivityLane,id:string)=>'act-'+lane+':'+JSON.stringify([id]);
export function activityPartial(s:Store,lane:ActivityLane){
 return !!(s as View)[marker]?.partial.has(lane);
}
export function hiddenExperimentCourse(s:Store,id:number){
 return (s as View)[marker]?.courses.has(id)??false;
}
export function activityCount(s:Store,lane:ActivityLane){
 return activityPartial(s,lane)?(s as View)[marker]?.counts[lane]??0:s[lane]?.length??0;
}
export function activityRoot(s:Store){
 const out:View={...s};
 for(const lane of activityLanes)delete out[lane];
 delete out[marker];
 return out;
}
export function activityLane(key:string):ActivityLane{
 const lane=key.slice(4,key.indexOf(':')) as ActivityLane;
 if(!key.startsWith('act-')||!activityLanes.includes(lane))throw new StoreConflict();
 return lane;
}
export function activityRow<L extends ActivityLane=ActivityLane>(cell:Cell){
 const entry=cell.value as {rank:number;row:NonNullable<Store[L]>[number]};
 if(!entry||!Number.isFinite(entry.rank)||!entry.row?.id||typeof entry.row.id!=='string'||
    cell.key!==activityKey(activityLane(cell.key),entry.row.id))throw new StoreConflict();
 return entry;
}
export function activityChange(lane:ActivityLane,row:ActivityRecord,rank:number):Change{
 if(!row||typeof row.id!=='string'||!row.id||!Number.isFinite(rank))throw new StoreConflict();
 return {key:activityKey(lane,row.id),value:{rank,row}};
}
export function* activityChanges(before:Store,next:Store,cells:Map<string,Cell>):Generator<Change>{
 for(const lane of activityLanes){
  if(before[lane]===next[lane])continue;
  const prior=new Map<string,ActivityRecord>();
  for(const row of before[lane]??[])prior.set(row.id,row);
  const seen=new Set<string>(),rows=next[lane]??[];
  // Most reducers prepend. Roster expansion and new templates append,
  // including after a simultaneous removal. Use the nearest surviving
  // ranks so unchanged rows keep their tags and their original order.
  const clock=Date.now()*1000;
  let previous:number|undefined,start=0,step=1;
  for(let i=0;i<rows.length;i++){
   const row=rows[i];
   if(seen.has(row.id))throw new StoreConflict();
   seen.add(row.id);
   const prev=prior.get(row.id);
   const cell=cells.get(activityKey(lane,row.id));
   if(!prev!==!cell)throw new StoreConflict();
   if(cell){
    previous=activityRow(cell).rank;
    if(prev!==row)yield* splitRosterChange(activityChange(lane,row,previous));
    continue;
   }
   if(!i||prior.has(rows[i-1].id)){
    let end=i+1;
    while(end<rows.length&&!prior.has(rows[end].id))end++;
    const nextCell=end<rows.length?cells.get(activityKey(lane,rows[end].id)):undefined;
    const upper=nextCell?activityRow(nextCell).rank:undefined;
    step=previous!==undefined&&upper!==undefined?(upper-previous)/(end-i+1):1;
    start=previous===undefined?Math.min(-clock,(upper??0)-(end-i)):
     upper===undefined?Math.max(clock,previous+1):previous+step;
   }
   yield* splitRosterChange(activityChange(lane,row,start));
   start+=step;
  }
  for(const id of prior.keys())if(!seen.has(id))yield {key:activityKey(lane,id)};
 }
}

export async function loadActivities(table:IDBObjectStore,space:string,cells:Map<string,Cell>,largeDirectory:boolean,sequence:number,courses:Set<number>,largeGuests=false){
 const state=await promisifyRequest<{sequence:number;counts:ActivityCounts;recipients:number;ready:boolean}|undefined>(table.get([space,14]));
 if(!state?.ready||state.sequence!==sequence)throw new StoreConflict();
 const shape=await promisifyRequest<Cell|undefined>(table.get([space,shapeKey]));
 if(!shape)throw new StoreConflict();
 cells.set(shapeKey,shape);
 const partial=new Set<ActivityLane>();
 for(const group of groups){
  const total=group.reduce((n,k)=>n+(state.counts[k]??0),0);
  // A single imported distribution may cover the whole school.
  const paged=total>64||group===creditLanes&&(largeDirectory||largeGuests||state.recipients>64)||group===experimentLanes&&largeDirectory;
  for(const lane of group){
   if(paged){partial.add(lane);continue}
   if(!state.counts[lane])continue;
   const p='act-'+lane+':';
   const rows=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound([space,p],[space,p+'\uffff']),64));
   if(rows.length!==state.counts[lane])throw new StoreConflict();
   for(const row of rows)cells.set(row.key,row);
  }
 }
 cells.set(stateKey,{key:stateKey,tag:space,value:{partial,counts:state.counts,courses} satisfies Scope});
}
export function activityView(s:Store,cells:Map<string,Cell>):Store{
 const state=cells.get(stateKey)?.value as Scope|undefined;
 const shape=cells.get(shapeKey)?.value as ActivityLane[]|undefined;
 if(!shape)return s;
 const rows=new Map<ActivityLane,ReturnType<typeof activityRow>[]>();
 for(const [k,cell] of cells)if(k.startsWith('act-')){
  const lane=activityLane(k);
  if(state?.partial.has(lane))continue;
  if(!rows.has(lane))rows.set(lane,[]);
  rows.get(lane)!.push(activityRow(cell));
 }
 const view:View={...s};
 for(const lane of activityLanes){
  const list=rows.get(lane);
  if(list||shape.includes(lane)||state?.partial.has(lane))
   Reflect.set(view,lane,(list??[]).sort((a,b)=>a.rank-b.rank).map(v=>v.row));
  else delete view[lane];
 }
 if(state)view[marker]=state;else delete view[marker];
 return view;
}
