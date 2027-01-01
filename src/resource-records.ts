import {directoryState} from './directory-state.ts';
import {courseRanges} from './directory-load.ts';
import type {Store,Personal,Course} from './identity.ts';
import type {LearningNote} from './learning-notes.ts';
import {canonicalNoteProfile,studentSupplement} from './learning-notes.ts';
import {activeUser,courseIds,courseTeacherIds} from './identity.ts';
import type {KnowledgeEntry,PersonalKnowledge} from './personal-knowledge.ts';
import type {OfficialKnowledge,OfficialKnowledgeEntry} from './official-knowledge.ts';
import type {Cell} from './learning-database.ts';
import type {Access} from './account-records.ts';
import type {Change} from './learning-records.ts';
import {StoreConflict} from './history-storage.ts';
import {reference,type Reference} from './learning-summary.ts';
import {recordKey as key,tupleOf,officialOwner} from './resource-body.ts';
import {knowledgeLinks,courseKnowledgeMounts,scopedKnowledgeBases,scopedOfficialKnowledge} from './knowledge-scope.ts';
import {knowledgePolicyId} from './knowledge-policy.ts';
import {memoryGovernanceStudents} from './avatar-memory.ts';
import {courseLists,courseFields,privateFields,settings} from './resource-fields.ts';
export {courseLists,courseFields,privateFields} from './resource-fields.ts';

const hidden=Symbol('resource directory');
type Counts=Record<string,number>;
type View=Store&{[hidden]?:{counts:Counts;visible:WeakSet<Reference>}};
export function visibleResource(store:View,ref:Reference){
 return store[hidden]?.visible.has(ref)&&!!ref.key;
}
export function hiddenNoteCount(store:View,courseId:number,name:string){
 const counts=store[hidden]?.counts;
 return counts?.[JSON.stringify([courseId,name])]??0;
}
export function hiddenResourceCourse(store:View,courseId:number){
 return !!store[hidden]?.counts[JSON.stringify([courseId])];
}
function omit<T extends object>(o:T,fields:readonly (keyof T)[]){
 const out={...o};
 for(const k of fields)delete out[k];
 return out;
}
export function resourceRoot(store:View){
 const {[hidden]:_,officialKnowledge,courseMaterialArchive,...out}=store;
 out.personal=Object.fromEntries(Object.entries(store.personal).map(([id,p])=>[id,omit(p,privateFields)]));
 for(const lane of courseLists)if(store[lane])out[lane]=store[lane]!.map(c=>omit(c,courseFields));
 return out;
}
const prefix=(kind:string,id:string)=>key(kind,id).slice(0,-1)+',';
export function resourceAccess(s:Store,actor:string|null,links:Set<string>){
 const prefixes=['doc-library:','doc-official:','doc-refs:',...(directoryState(s)?.partial?courseRanges(s):['doc-course:','doc-material:']),'doc-archive:','doc-policy:'];
 for(const k of links)if(k.startsWith('doc-note:'))prefixes.push(k);
 const user=s.users.find(u=>u.id===actor);
 if(user){
  if(user.role==='学生端'){
   const ids=new Set(courseIds(s,user));
   for(const id of new Set(s.courses.filter(c=>ids.has(c.id)).flatMap(c=>courseTeacherIds(s,c))))prefixes.push(prefix('note',id));
  }
  for(const kind of ['note','memory','base','entry'])prefixes.push(prefix(kind,user.id));
  prefixes.push(key('settings',user.id));
  if(!directoryState(s)?.partial||directoryState(s)?.mode==='memory'){
   // An audited edit updates the student's per-course reference counts.
   // Read that owner's compact index with the authorized memory rows.
   for(const u of memoryGovernanceStudents(s,user))prefixes.push(prefix('memory',u.id),key('refs',u.id));
  }
 }
 // Course grants are separate from marketplace grants. Legacy avatar
 // mounts are discovered through base metadata only; the read transaction
 // then expands just the exact mounted base IDs.
 for(const mount of courseKnowledgeMounts(s,actor??undefined)){
  if(mount.baseIds===undefined){prefixes.push(prefix('base',mount.owner));for(const base of s.personal[mount.owner]?.knowledgeBases??[])if(base.avatarId===mount.avatarId)prefixes.push(key('entry',mount.owner,base.id).slice(0,-1)+',');continue}
  for(const baseId of mount.baseIds){
   links.add(key('base',mount.owner,baseId));
   prefixes.push(key('entry',mount.owner,baseId).slice(0,-1)+',');
  }
 }
 for(const grant of knowledgeLinks(s,actor??undefined)){
  links.add(key('base',grant.owner,grant.baseId));
  if(grant.entryId==='*')prefixes.push(key('entry',grant.owner,grant.baseId).slice(0,-1)+',');
  else links.add(key('entry',grant.owner,grant.baseId,grant.entryId));
 }
 return prefixes;
}
export function resourceAllowed(scope:Access,k:string){
 return scope.links.has(k)||!!scope.resources?.some(p=>k.startsWith(p));
}
function bump(counts:Counts,id:number,delta:number,name?:string){
 const k=JSON.stringify(name===undefined?[id]:[id,name]);
 const n=(counts[k]??0)+delta;
 if(!Number.isSafeInteger(n)||n<0)throw new StoreConflict();
 if(n)counts[k]=n;else delete counts[k];
}
function count(counts:Counts,kind:string,v:unknown,n:number){
 const row=v as LearningNote;
 if(!Number.isFinite(row?.courseId))return;
 bump(counts,row.courseId!,n);
 if(kind==='note')for(const name of new Set([row.material,...row.sourceMaterials??[],...Object.keys(row.sourceVersions??{})])){
  if(name)bump(counts,row.courseId!,n,name);
 }
}
// Relative deltas also account for independent additions in another tab.
// Every contributing document has its own compare-and-swap guard.
export function mergeCounts(before:unknown,after:unknown,current:unknown){
 if(!before||!after||!current)return;
 const out={...current as Counts},a=before as Counts,b=after as Counts;
 for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
  const n=(out[k]??0)+(b[k]??0)-(a[k]??0);
  if(!Number.isSafeInteger(n)||n<0)return;
  if(n)out[k]=n;else delete out[k];
 }
 return out;
}

type Ranked={__resourceRank:number};
const rank=(row:unknown)=>(row as Ranked).__resourceRank;
function unrank<T>(value:unknown):T{
 const {__resourceRank,...row}=value as Ranked;
 return row as T;
}
function* list<T extends object>(kind:string,parts:(string|number)[],old:T[]|undefined,rows:T[]|undefined,cells:Map<string,Cell>,
 id:(r:T)=>string,header:(r:T)=>object=r=>r,counts?:Counts):Generator<Change>{
 if(old===rows)return;
 const prior=new Map(old?.map(row=>[id(row),row]));
 const seen=new Set<string>(),lookup=(v:string)=>key(kind,...parts,v);
 // Assign only new ranks in a gap. Keep an in-place material rename in
 // its original chapter position. Rebalance on explicit moves or ties.
 const orders=new Map<string,number>();
 let previous=-1,lower=0,rebalance=false;
 if(old?.length&&rows)for(let i=0;i<=rows.length;i++){
  const v=i<rows.length?id(rows[i]):undefined;
  if(v!==undefined&&!prior.has(v))continue;
  const upper=v===undefined?lower+i-previous:rank(cells.get(lookup(v))?.value);
  if(previous===-1)lower=upper-i-1;
  if(upper<=lower){rebalance=true;break}
  for(let j=previous+1;j<i;j++){
   const value=lower+(upper-lower)*(j-previous)/(i-previous);
   if(!(value>lower&&value<upper))rebalance=true;
   orders.set(id(rows[j]),value);
  }
  previous=i;lower=upper;
 }
 for(const [i,row] of (rows??[]).entries()){
  const v=id(row),k=lookup(v),was=prior.get(v);
  if(!v||typeof v!=='string'||seen.has(v))throw new StoreConflict();
  seen.add(v);
  prior.delete(v);
  if(row===was&&!rebalance)continue;
  const cell=cells.get(k);
  if(!!cell!==!!was)throw new StoreConflict();
  const value=header(row);
  if(was&&!rebalance&&(kind==='base'||kind==='library')){
   if(JSON.stringify(header(was))===JSON.stringify(value))continue;
  }
  if(counts){count(counts,kind,was,-1);count(counts,kind,row,1)}
  const order=rebalance?i:cell?rank(cell.value):orders.get(v)??i;
  yield {key:k,value:{...value,__resourceRank:order}};
 }
 for(const [v,row] of prior){
  if(counts)count(counts,kind,row,-1);
  yield {key:lookup(v)};
 }
}
type Base=PersonalKnowledge|OfficialKnowledge;
function* libraries(owner:string,old:Base[]|undefined,rows:Base[]|undefined,cells:Map<string,Cell>,official:boolean,counts?:Counts){
 if(old===rows)return;
 yield* list(official?'library':'base',[owner],old,rows,cells,b=>b.id,b=>({...b,entries:[]}));
 const previous=new Map(old?.map(b=>[b.id,b]));
 function* entries(id:string,a?:Base,b?:Base){
  yield* list<KnowledgeEntry|OfficialKnowledgeEntry>(official?'official':'entry',[owner,id],a?.entries,b?.entries,cells,e=>e.id,undefined,counts);
 }
 for(const base of rows??[]){
  yield* entries(base.id,previous.get(base.id),base);
  previous.delete(base.id);
 }
 for(const [id,base] of previous)yield* entries(id,base);
}
type Material={name:string;asset?:NonNullable<Course['materialAssets']>[string];location?:NonNullable<Course['materialOutline']>[string];shared?:boolean};
function materials(c?:Course){
 const shared=c?.sharedMaterialNames&&new Set(c.sharedMaterialNames);
 return c?.materials?.map(name=>({name,asset:c.materialAssets?.[name],location:c.materialOutline?.[name],
  shared:shared?.has(name)}));
}
function* courseRows(before:Store|null,next:Store,cells:Map<string,Cell>):Generator<Change>{
 for(const lane of courseLists){
  if(before?.[lane]===next[lane])continue;
  const old=new Map(before?.[lane]?.map(c=>[c.id,c])),now=new Map(next[lane]?.map(c=>[c.id,c]));
  for(const id of new Set([...old.keys(),...now.keys()])){
   const a=old.get(id),b=now.get(id);
   if(a&&b&&courseFields.every(k=>a[k]===b[k]))continue;
   const flags=(c?:Course)=>c&&courseFields.filter(k=>c[k]!==undefined);
   if(JSON.stringify(flags(a))!==JSON.stringify(flags(b)))yield {key:key('course',lane,id),value:flags(b)};
   const prev=materials(a),after=materials(b);
   const same=new Map(prev?.map(m=>[m.name,m]));
   yield* list('material',[lane,id],prev,after?.map(m=>{
    const old=same.get(m.name);
    return old&&old.asset===m.asset&&old.location===m.location&&old.shared===m.shared?old:m;
   }),cells,m=>m.name);
  }
 }
 yield* list('archive',[],before?.courseMaterialArchive,next.courseMaterialArchive,cells,a=>JSON.stringify([a.courseId,a.asset.id]));
}

export function* resourceRows(before:Store|null,next:Store,cells:Map<string,Cell>):Generator<Change>{
 if(!before||knowledgePolicyId(before)!==knowledgePolicyId(next))yield {key:key('policy'),value:knowledgePolicyId(next)};
 yield* courseRows(before,next,cells);
 yield* libraries(officialOwner,before?.officialKnowledge,next.officialKnowledge,cells,true);
 if(before?.personal===next.personal)return;
 for(const owner of new Set([...Object.keys(before?.personal??{}),...Object.keys(next.personal)])){
  const a=before?.personal[owner],p=next.personal[owner];
  if(a===p||a&&p&&privateFields.every(k=>a[k]===p[k]))continue;
  if(!a||!p||settings.some(k=>a[k]!==p[k])){
   const data=p&&Object.fromEntries(settings.filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
   // Old string-only notes used to be converted when the notebook opened.
   // Convert while streaming the initial generation so a large notebook
   // never has to pass through the account settings row or the UI.
   if(!before&&data&&p?.notes?.length){
    const ids=new Set(p.learningNotes?.map(n=>n.id)),now=new Date().toISOString();
    for(const [i,content] of p.notes.entries()){
     let id='legacy-'+i;
     while(ids.has(id))id='_'+id;
     const title=content.trim().split('\n',1)[0].slice(0,40)||'学习笔记';
     yield {key:key('note',owner,id),value:{id,title,content,origin:'旧笔记',createdAt:now,updatedAt:now,
      __resourceRank:(p.learningNotes?.length??0)+i}};
    }
    data.notes=[];
   }
   yield {key:key('settings',owner),value:data};
  }
  const k=key('refs',owner),old=cells.get(k)?.value as Counts|undefined,counts={...old};
  yield* list('note',[owner],a&&canonicalNoteProfile(a).learningNotes,p&&canonicalNoteProfile(p).learningNotes,cells,n=>n.id,undefined,counts);
  yield* list('memory',[owner],a?.memories,p?.memories,cells,m=>m.id,undefined,counts);
  yield* libraries(owner,a?.knowledgeBases,p?.knowledgeBases,cells,false,counts);
  const changed=!old||Object.keys(old).length!==Object.keys(counts).length||Object.keys(counts).some(k=>counts[k]!==old[k]);
  if(!p||changed)yield {key:k,value:p?counts:undefined};
 }
}

type List=NonNullable<Personal['learningNotes']>;
function ordered<T>(cells:Cell[]|undefined){
 if(!cells)return [];
 return cells.sort((a,b)=>rank(a.value)-rank(b.value)||(a.key<b.key?-1:1)).map(c=>unrank<T>(c.value));
}
export function resourceView(view:View,cells:Map<string,Cell>,scope:Access|null){
 const groups=new Map<string,Cell[]>(),counts:Counts={};
 const collect=(lane:string,...parts:(string|number)[])=>groups.get(key(lane,...parts));
 const visible=new WeakSet<Reference>();
 const root=resourceRoot(view) as View;
 if(scope)root[hidden]={counts,visible};
 for(const [k,cell] of cells){
  if(!k.startsWith('doc-')||scope&&!resourceAllowed(scope,k))continue;
  const parts=tupleOf(k),owner=parts[0],kind=k.slice(4,k.indexOf(':'));
  if(kind==='refs'){
   if(scope&&scope.actor!==owner)for(const [k,n] of Object.entries(cell.value as Counts))counts[k]=(counts[k]??0)+n;
   continue;
  }
  if(kind==='course'||kind==='settings'||kind==='policy')continue;
  if(!Number.isFinite(rank(cell.value)))throw new StoreConflict();
  const group=key(kind,...parts.slice(0,-1));
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group)!.push(cell);
 }
 for(const lane of courseLists)for(const c of root[lane]??[]){
  const flags=cells.get(key('course',lane,c.id))?.value as string[]|undefined;
  if(!Array.isArray(flags))throw new StoreConflict();
  const rows=ordered<Material>(collect('material',lane,c.id));
  c.materials=rows.map(m=>m.name);
  if(flags.includes('materialAssets'))c.materialAssets=Object.fromEntries(rows.flatMap(m=>m.asset?[[m.name,m.asset]]:[]));
  if(flags.includes('materialOutline'))c.materialOutline=Object.fromEntries(rows.flatMap(m=>m.location?[[m.name,m.location]]:[]));
  if(flags.includes('sharedMaterialNames'))c.sharedMaterialNames=rows.filter(m=>m.shared).map(m=>m.name);
 }
 if(collect('archive'))root.courseMaterialArchive=ordered(collect('archive'));
 function bases<T extends Base>(owner:string,official=false){
  return ordered<T>(collect(official?'library':'base',owner)).map(b=>({...b,
   entries:ordered(collect(official?'official':'entry',owner,b.id))})) as T[];
 }
 if(collect('library',officialOwner))root.officialKnowledge=bases<OfficialKnowledge>(officialOwner,true);
 for(const [owner,p] of Object.entries(root.personal)){
  p.notes=[];
  if(!scope||owner===scope.actor){
   const settings=cells.get(key('settings',owner))?.value;
   if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).some(k=>!allowedSettings.has(k)))throw new StoreConflict();
   Object.assign(p,settings);
  }
  if(collect('note',owner)){
   let notes=ordered<List[number]>(collect('note',owner));
   if(scope&&owner!==scope.actor){
    const viewer=activeUser(root,scope.actor),supplements:LearningNote[]=[];
    if(viewer?.role==='学生端'){
     const authorized=courseIds(root,viewer);
     for(const n of notes)if(n.publishedForStudents)for(const id of authorized){
      const item=studentSupplement(root,viewer,id,owner,n);
      if(item)supplements.push(item);
     }
    }
    notes=notes.filter(n=>scope.links.has(key('note',owner,n.id))&&!supplements.some(item=>item.id===n.id));
    for(const n of notes){
     const ref=reference(n);
     if(ref)(n as List[number]&{__learningRef:Reference}).__learningRef={...ref,preview:undefined,studentText:undefined};
     n.title='';
     if(n.courseId!==undefined)count(counts,'note',n,-1);
    }
    notes.push(...supplements);
   }
   if(notes.length)p.learningNotes=notes;
  }
  if(collect('memory',owner)){
   p.memories=ordered(collect('memory',owner));
   if(scope&&owner!==scope.actor)for(const memory of p.memories)delete memory.learningPoint;
  }
  if(collect('base',owner))p.knowledgeBases=bases<PersonalKnowledge>(owner);
 }
 return root;
}

const allowedSettings=new Set<string>(settings);
export function restrictResources(store:View,scope:Access|null){
 if(!scope)return store;
 const actor=scope.actor??undefined,visible=store[hidden]!.visible;
 function allow(rows?:{id:string}[]){
  for(const row of rows??[]){
   const ref=reference(row);
   if(ref)visible.add(ref);
  }
 }
 if(store.officialKnowledge)store.officialKnowledge=scopedOfficialKnowledge(store,actor);
 for(const base of store.officialKnowledge??[])allow(base.entries);
 for(const [id,p] of Object.entries(store.personal)){
  if(id===actor)allow(p.learningNotes);
  allow(p.memories);
  if(id!==actor&&p.knowledgeBases)p.knowledgeBases=scopedKnowledgeBases(store,actor,id);
  for(const base of p.knowledgeBases??[])allow(base.entries);
 }
 return store;
}

export async function expandResources(store:Store,load:(rows:{id:string}[])=>Promise<{id:string}[]>){
 async function all<T extends {id:string}>(list:T[]){
  const rows:T[]=[];
  for(let i=0;i<list.length;i+=8)rows.push(...await load(list.slice(i,i+8)) as T[]);
  return rows;
 }
 for(const p of Object.values(store.personal)){
  if(p.learningNotes)p.learningNotes=await all(p.learningNotes);
  if(p.memories)p.memories=await all(p.memories);
  for(const b of p.knowledgeBases??[])b.entries=await all(b.entries);
 }
 for(const b of store.officialKnowledge??[])b.entries=await all(b.entries);
 return store;
}
