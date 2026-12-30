import {useEffect,useRef,useState} from 'react';
import {get,update} from 'idb-keyval';
import {teachingDrafts} from './draft-store.ts';

type Entry<D,A>={stamp:string;draft?:D;attempt?:A};
// A write may start only once its exact intent has been persisted. Atomic
// stamp comparison also prevents another tab from clearing an unknown result.
export function useCommandJournal<D,A>(key:string,schema:{parse:(value:unknown)=>Entry<D,A>|undefined}){
 type RecordState=Entry<D,A>;
 const ref=useRef<RecordState|undefined>(undefined),[entry,setEntry]=useState<RecordState>();
 const [blocked,setBlocked]=useState(false),[ready,setReady]=useState(false),[saving,setSaving]=useState(false);
 useEffect(()=>{
  let active=true;
  void get(key,teachingDrafts).then(stored=>{
   if(!active)return;
   const recorded=schema.parse(stored);
   ref.current=recorded;setEntry(recorded);setReady(true);
  }).catch(()=>{if(active){setBlocked(true);setReady(true)}});
  return ()=>{active=false};
 },[key,schema]);
 async function persist(draft?:D,attempt?:A){
  if(!ready||blocked)return false;
  const previous=ref.current,next=draft||attempt?{stamp:crypto.randomUUID(),draft,attempt}:undefined;
  ref.current=next;setEntry(next);setSaving(true);
  try{
   await update<RecordState|undefined>(key,stored=>{
    if(stored?.stamp!==previous?.stamp)throw Error('Draft changed');
    return schema.parse(next);
   },teachingDrafts);
   return true;
  }catch{
   setBlocked(true);
   if(!next){ref.current=previous;setEntry(previous)}
   return false;
  }finally{
   if(ref.current===next||ref.current===previous)setSaving(false);
  }
 }
 return {ready,blocked,saving,entry,persist};
}
