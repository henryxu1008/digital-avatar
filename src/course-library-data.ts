import {useEffect,useRef,useState} from 'react';
import {materialSharingClassIds,type Course,type Store} from './identity';
import type {Me} from '../shared/teaching-api';
import type {EditionRow} from '../shared/teaching-editions';
import {listEditions} from './school-editions';
import {actorKey,errorMessage,TeachingError} from './remote-teaching/client';
import {fileKind,type MaterialAsset} from './course-file-meta';
import {listedMaterialLocation,type MaterialLocation} from './course-materials';

export type LibraryRow={key:string;course:Course;name:string;asset?:MaterialAsset;location?:MaterialLocation;edition?:EditionRow;sourceIds:number[];writable:boolean};
const ordered=(ids:number[])=>[...new Set(ids)].sort((a,b)=>a-b);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

// Read only exact authorized course IDs; listEditions checks bank revisions.
export function useLibraryCatalog(me:Me|undefined,ids:number[],notice:(message:string)=>void){
 const handler=useRef(notice);handler.current=notice;
 const sections=me?.courses.filter(c=>ids.includes(c.id))??[];
 const key=me?JSON.stringify([actorKey(me),sections.map(c=>[c.id,c.bankVersion,c.rosterVersion,c.groupId,c.term])]):'';
 const [state,setState]=useState<{key:string;rows?:Map<number,EditionRow[]>;error?:string}>();
 useEffect(()=>{
  if(!me||me.role!=='教师端'||!key)return;
  let controller:AbortController;
  const read=()=>{
   controller?.abort();
   const {signal}=controller=new AbortController();
   setState({key});
   void (async()=>{
    try{
     const rows=new Map<number,EditionRow[]>();
     for(const section of sections)rows.set(section.id,await listEditions(me,section.id,'material',signal));
     if(!signal.aborted)setState({key,rows});
    }catch(error){
     if(signal.aborted)return;
     const message=errorMessage(error);
     setState({key,error:message});
     if(error instanceof TeachingError&&[401,403,404,409].includes(error.status))window.dispatchEvent(new Event('school-refresh'));
     handler.current(message);
    }
   })();
  };
  read();
  window.addEventListener('online',read);
  return ()=>{controller?.abort();window.removeEventListener('online',read)};
 },[key]);
 const snapshot=state?.key===key?state:undefined;
 return {rows:snapshot?.rows,error:snapshot?.error,ready:!!snapshot?.rows,invalidate:()=>setState({key})};
}

export function libraryRows(store:Store,courses:Course[],remote?:Map<number,EditionRow[]>):LibraryRow[]{
 if(store.school&&!remote)return [];
 const allowed=ordered(courses.map(c=>c.id));
 const rows:LibraryRow[]=courses.flatMap(c=>{
  if(!store.school)return c.materials.map(name=>{
   const asset=c.materialAssets?.[name];
   return {key:JSON.stringify([c.id,name,asset?.id,asset?.publishedAt]),course:c,name,asset,location:listedMaterialLocation(c,name),sourceIds:[c.id],writable:materialSharingClassIds(store,c.id,name).every(id=>courses.some(c=>c.classId===id))};
  });
  const section=store.school.courses.find(s=>s.id===c.id);
  if(!section||!remote?.has(c.id))return [];
  const editions:LibraryRow[]=remote.get(c.id)!.flatMap(r=>{
   if(r.content.kind!=='material')return [];
   const {name,book,chapter}=r.content,kind=r.file&&fileKind(r.file.name);
   const file=r.file,asset=file&&kind&&file.fileId===r.content.fileId?{
    id:file.fileId,kind,originalName:file.name,size:file.size,publishedAt:r.createdAt,
    school:{me:store.school!,resourceId:r.id,revision:r.version,courseId:c.id,file}
   }:undefined;
   return [{key:JSON.stringify([c.id,r.id,r.version,file?.fileId,file?.sha256]),course:c,name,asset,
    location:book&&chapter?{book,chapter}:undefined,edition:r,sourceIds:[c.id],
    writable:!!asset&&!r.readOnly&&r.targets.includes(c.id)&&r.targets.every(id=>allowed.includes(id))}];
  });
  const published=new Set(editions.map(r=>r.name));
  // Imported names without a versioned original are read-only.
  return [...editions,...(section.materials??[]).filter(name=>!published.has(name)).map(name=>({
   key:JSON.stringify([c.id,'imported',name]),course:c,name,sourceIds:[c.id],writable:false
  }))];
 });
 // Never edit divergent linked editions as though their cohort agreed.
 const byEdition=new Map<string,LibraryRow[]>();
 for(const row of rows)if(row.edition){const copies=byEdition.get(row.edition.id)??[];copies.push(row);byEdition.set(row.edition.id,copies)}
 for(const copies of byEdition.values())if(copies.some((row,i)=>i>0&&!sharedCopy(copies[0],row)))for(const row of copies)row.writable=false;
 return rows;
}
function sharedCopy(left:LibraryRow,right:LibraryRow){
 if(left.name!==right.name||!left.asset||!right.asset||left.asset.id!==right.asset.id||!same(left.location,right.location))return false;
 if(left.edition||right.edition){
  const a=left.edition,b=right.edition;
  return !!a&&!!b&&a.id===b.id&&a.version===b.version&&a.author===b.author&&!!a.file&&!!b.file&&a.file.sha256===b.file.sha256&&
   same(a.file,b.file)&&same(a.content,b.content)&&same(ordered(a.targets),ordered(b.targets))&&
   a.targets.includes(left.course.id)&&a.targets.includes(right.course.id);
 }
 return !!left.course.sharedMaterialNames?.includes(left.name)&&!!right.course.sharedMaterialNames?.includes(right.name)&&left.asset.publishedAt===right.asset.publishedAt;
}
export function aggregateLibraryRows(rows:LibraryRow[]){
 const result:LibraryRow[]=[],copies=new Map<string,LibraryRow[]>();
 for(const row of rows){
  const key=JSON.stringify([row.name,row.asset?.id,row.edition?.id,row.edition?.version,row.location]);
  const candidates=copies.get(key)??[],shared=candidates.find(candidate=>sharedCopy(candidate,row));
  if(shared){shared.sourceIds=ordered([...shared.sourceIds,...row.sourceIds]);shared.writable&&=row.writable}
  else{const entry={...row,sourceIds:[...row.sourceIds]};result.push(entry);candidates.push(entry);copies.set(key,candidates)}
 }
 return result;
}
export function rowCourse(row:LibraryRow):Course{
 return {...row.course,materials:[row.name],materialAssets:row.asset?{[row.name]:row.asset}:{},
  materialOutline:row.location?{[row.name]:row.location}:{}};
}
export function libraryOutline(rows:LibraryRow[]){
 const books=new Map<string,Map<string,string[]>>(),unassigned:string[]=[];
 for(const row of rows){
  const loc=row.location;
  if(!loc){unassigned.push(row.key);continue}
  let chapters=books.get(loc.book);if(!chapters){chapters=new Map();books.set(loc.book,chapters)}
  const files=chapters.get(loc.chapter)??[];files.push(row.key);chapters.set(loc.chapter,files);
 }
 return {books:[...books].map(([book,chapters])=>({book,chapters:[...chapters].map(([chapter,files])=>({chapter,files}))})),unassigned};
}
