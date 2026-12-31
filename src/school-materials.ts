import {useEffect,type Dispatch,type SetStateAction} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import type {EditionRow} from '../shared/teaching-editions.ts';
import type {Store,Course} from './identity.ts';
import {fileKind,type MaterialAsset} from './course-file-meta.ts';
import {actorKey,errorMessage,TeachingError} from './remote-teaching/client.ts';
import {listEditions} from './school-editions.ts';

export function refreshEditions(previous:Store,next:Store){
 const me=next.school;
 if(!me||!previous.school||actorKey(me)!==actorKey(previous.school))return previous;
 const prior=new Map(previous.school.courses.map(s=>[s.id,s]));
 const changed=new Set(me.courses.filter(c=>c.bankVersion!==prior.get(c.id)?.bankVersion||c.plan?.revision!==prior.get(c.id)?.plan?.revision).map(c=>c.id));
 if(!changed.size)return previous;
 return {...previous,school:me,courses:previous.courses.map(c=>changed.has(c.id)?next.courses.find(s=>s.id===c.id)??c:c)};
}

function withFiles(me:Me,c:Course,rows:EditionRow[]){
 const assets:Record<string,MaterialAsset>=Object.create(null),locations:Record<string,{book:string;chapter:string}>=Object.create(null);
 const shared:string[]=[];
 const materials=new Set(me.courses.find(r=>r.id===c.id)?.materials??[]);
 for(const {id,version,content,file,createdAt,targets} of rows){
  if(!file||content.kind!=='material')continue;
  const kind=fileKind(file.name);
  if(!kind)continue;
  const {name,book,chapter}=content;
  assets[name]={id:file.fileId,originalName:file.name,size:file.size,kind,publishedAt:createdAt,
   school:{me,resourceId:id,revision:version,courseId:c.id,file}};
  if(book&&chapter)locations[name]={book,chapter};
  materials.add(name);
  if(targets.length>1)shared.push(name);
 }
 return {...c,materials:[...materials],materialAssets:assets,materialOutline:locations,sharedMaterialNames:shared};
}

export function useSchoolMaterials(me:Me|undefined,page:string,courseId:number,set:Dispatch<SetStateAction<Store>>,notify:(s:string)=>void){
 useEffect(()=>{
  if(!me||!['教材与资料','AI学习工作台','我的课程','学习笔记','教学干预','学情分析','课程管理'].includes(page))return;
  const focus=me.courses.find(c=>c.id===courseId),controller=new AbortController();
  const {signal}=controller;
  void (async()=>{
   try{
    const rows=new Map<number,EditionRow[]>();
    for(const section of me.courses){
     if(!section.hasCourseFiles)continue;
     if(page==='AI学习工作台'&&section.id!==courseId)continue;
     if(page==='教材与资料'&&(section.groupId!==focus?.groupId||section.term!==focus?.term))continue;
     rows.set(section.id,await listEditions(me,section.id,'material',signal));
    }
    if(!signal.aborted&&rows.size)set(previous=>previous.school!==me?previous:{...previous,
     courses:previous.courses.map(c=>rows.has(c.id)?withFiles(me,c,rows.get(c.id)!):c)});
   }catch(e){
    if(signal.aborted)return;
    if(e instanceof TeachingError&&e.status===409)window.dispatchEvent(new Event('school-refresh'));
    else notify(errorMessage(e));
   }
  })();
  return ()=>controller.abort();
 },[me,page,courseId]);
}
