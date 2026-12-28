import {promisifyRequest as read} from 'idb-keyval';
import type {Classroom,User} from './identity.ts';
import type {Cell} from './learning-database.ts';
import {directoryEntry} from './directory-index.ts';
import {pointsRange} from './points-projection.ts';

export type Candidate=Pick<User,'name'|'id'|'phone'|'studentNumber'|'orgId'>&{rank:number;classes:string[]};
export type CandidateClass=Omit<Classroom,'studentIds'>;
export const candidateKey=(space:string,...path:IDBValidKey[])=>[space,22,...path];
type Delta={cell:Cell;old?:Cell};
async function memberships(table:IDBObjectStore,space:string,id:string){
 const prefix=[space,9,'classes','studentId',id],ids:string[]=[];
 let range=pointsRange(prefix);
 for(;;){
  const rows=await read(table.getAllKeys(range,64)) as IDBValidKey[][];
  for(const key of rows)ids.push(String(key[6]));
  if(rows.length<64)return ids;
  range=pointsRange(prefix,rows.at(-1));
 }
}

// Directory links have already been written. At install time all the links
// exist before this projection runs, so each student is indexed exactly once.
// Never copy photos, credentials or entire class lists into the search rows.
export async function projectCandidates(table:IDBObjectStore,space:string,changes:Delta[],initial:boolean){
 const key=(...p:IDBValidKey[])=>candidateKey(space,...p);
 function write(candidate:Candidate,remove=false){
  const {id,rank,classes,...fields}=candidate;
  const set=(k:IDBValidKey[],value:unknown)=>{if(remove)table.delete(k);else table.put(value,k)};
  set(key('person',id),candidate);
  set(key('students',rank,id),candidate);
  for(const cls of classes.length?classes:['__other__']){
   set(key('members',cls,rank,id),{id,rank,...fields});
  }
 }
 function group(cell:Cell,remove=false){
  const {rank,row}=directoryEntry(cell),{studentIds,...details}=row as Classroom;
  const head=key('class',details.id),list=key('groups',rank,details.id);
  if(remove){table.delete(head);table.delete(list)}
  else{table.put(details,head);table.put(details,list)}
  return studentIds;
 }
 const students=new Map<string,{row:User;rank:number}|undefined>();
 const changed=new Set<string>();
 for(const {cell,old} of changes){
  if(cell.key.startsWith('dir-users:')){
   const prior=old&&directoryEntry(old),next=cell.value!==undefined?directoryEntry(cell):undefined;
   const row=next?.row as User|undefined,prev=prior?.row as User|undefined;
   if(row?.role!=='学生端'&&prev?.role!=='学生端')continue;
   students.set((row??prev)!.id,row?.role==='学生端'&&row.status==='启用'?{row,rank:next!.rank}:undefined);
  }else if(cell.key.startsWith('dir-classes:')){
   const a=old?group(old,true):[],b=cell.value!==undefined?group(cell):[];
   if(!initial){
    const before=new Set(a);
    for(const id of b)if(!before.delete(id))changed.add(id);
    for(const id of before)changed.add(id);
   }
  }
 }
 for(const id of students.keys())changed.add(id);
 const batch:string[]=[];
 async function update(){
  await Promise.all(batch.splice(0).map(async id=>{
   const prior=initial?undefined:await read<Candidate|undefined>(table.get(key('person',id)));
   if(prior)write(prior,true);
   const entry=students.has(id)?students.get(id):prior&&{row:prior,rank:prior.rank};
   if(!entry)return;
   const {name,phone,studentNumber,orgId}=entry.row;
   write({id,name,orgId,phone,studentNumber,rank:entry.rank,classes:await memberships(table,space,id)});
  }));
 }
 for(const id of changed){
  batch.push(id);
  if(batch.length===64)await update();
 }
 if(batch.length)await update();
}
