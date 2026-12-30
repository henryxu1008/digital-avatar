import {useEffect,useRef,useState} from 'react';
import {get,update} from 'idb-keyval';
import {z} from 'zod';
import {teachingDrafts} from './draft-store.ts';
import {actorKey,base,request} from './client.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {resourceCommandSchema,resourceKindSchema,resourcePath,resourcePinSchema,resourceReceiptSchema,type ResourceCommand,type ResourceInput} from '../../shared/resource-api.ts';
import {uploadSchema} from './resource-transfers.ts';

export const mountsPath=(avatarId:string)=>'/avatars/'+avatarId+'/resources';
// Drafts permit unfinished fields. A pending command must pass the full wire
// contract before it can be persisted or retried.
const links=z.array(resourcePinSchema);
const editor=z.strictObject({
 kind:z.literal('edit'),
 body:z.strictObject({
  resourceId:z.uuid().optional(),expectedRevision:z.int().nonnegative(),
  kind:resourceKindSchema,
  title:z.string().max(120),text:z.string().max(100000),indexed:z.boolean(),published:z.boolean(),
  links,fileId:z.uuid().optional(),library:z.strictObject({libraryId:z.uuid(),revision:z.int().positive()}).optional(),
  runId:z.string().max(36).optional(),
 }),
 fileName:z.string().optional(),upload:uploadSchema.optional(),
});
const mounting=z.strictObject({
 kind:z.literal('mount'),avatarId:z.uuid(),body:z.strictObject({
  avatarRevision:z.int().positive(),expectedRevision:z.int().nonnegative(),links,
 }),
});
const attemptSchema=z.strictObject({id:z.uuid(),command:resourceCommandSchema});
const entrySchema=z.strictObject({
 stamp:z.uuid(),draft:z.discriminatedUnion('kind',[editor,mounting]).optional(),attempt:attemptSchema.optional(),
});
export type EditDraft=z.infer<typeof editor>;
export type MountDraft=z.infer<typeof mounting>;
export type ResourceDraft=EditDraft|MountDraft;
export type Attempt=z.infer<typeof attemptSchema>;
type Entry=z.infer<typeof entrySchema>;

export function blank(kind:ResourceInput['kind']):EditDraft{
 return {kind:'edit',body:{kind,title:'',text:'',indexed:kind==='knowledge',published:false,links:[],expectedRevision:0}};
}

export function useResourceJournal(me:Me){
 const key=location.origin+base+resourcePath+'/'+actorKey(me);
 const ref=useRef<Entry|undefined>(undefined),[entry,setEntry]=useState<Entry>();
 const [blocked,setBlocked]=useState(false),[ready,setReady]=useState(false),[saving,setSaving]=useState(false);
 useEffect(()=>{
  let active=true;
  void get(key,teachingDrafts).then(stored=>{
   if(!active)return;
   const recorded=entrySchema.optional().parse(stored);
   ref.current=recorded;setEntry(recorded);setReady(true);
  }).catch(()=>{if(active){setBlocked(true);setReady(true)}});
  return ()=>{active=false};
 },[key]);
 async function persist(draft?:ResourceDraft,attempt?:Attempt){
  if(!ready||blocked)return false;
  const previous=ref.current,next=draft||attempt?{stamp:crypto.randomUUID(),draft,attempt}:undefined;
  ref.current=next;setEntry(next);setSaving(true);
  try{
   await update<Entry|undefined>(key,stored=>{
    if(stored?.stamp!==previous?.stamp)throw Error('Draft changed');
    return entrySchema.optional().parse(next);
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

function path(command:ResourceCommand){
 if(command.kind==='mount')return mountsPath(command.avatarId);
 if(command.kind==='resource')return resourcePath;
 return resourcePath+'/'+command.resourceId+(command.kind==='resourceArchive'?'/archive':'/restore');
}

export async function resourceResult(me:Me,attempt:Attempt,check:boolean,signal:AbortSignal){
 const {command,id}=attempt;
 const route=check?resourcePath+'/receipts/'+id:path(command);
 const receipt=await request(route,resourceReceiptSchema,me,signal,check?undefined:attempt,undefined,check?20000:600000);
 const target=command.kind==='mount'?command.avatarId:command.kind==='resource'?command.body.resourceId:command.resourceId;
 if(receipt.requestId!==id||receipt.revision!==command.body.expectedRevision+1||target&&receipt.resourceId!==target)
  throw Error('Unexpected resource receipt');
 return receipt;
}
