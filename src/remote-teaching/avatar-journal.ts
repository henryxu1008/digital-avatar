import {get,update} from 'idb-keyval';
import {teachingDrafts as drafts} from './draft-store.ts';
import {z} from 'zod';
import {avatarCommandSchema,avatarDraftFieldsSchema,avatarPath,avatarReceiptSchema,type AvatarCommand} from '../../shared/avatar-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {actorKey,base,request} from './client.ts';

const key=(me:Me)=>location.origin+base+avatarPath+'/'+actorKey(me);
// An unfinished name may be blank. Do not trim keystrokes before submission.
const draftSchema=z.strictObject({
 avatarId:z.uuid().optional(),revision:z.int().nonnegative(),
 fields:avatarDraftFieldsSchema,
}).refine(d=>!!d.avatarId===(d.revision>0));
const attemptSchema=z.strictObject({id:z.uuid(),command:avatarCommandSchema});
const entrySchema=z.strictObject({stamp:z.uuid(),draft:draftSchema.optional(),attempt:attemptSchema.optional()});
export type AvatarDraft=z.infer<typeof draftSchema>;
export type AvatarEntry=z.infer<typeof entrySchema>;
export type AvatarAttempt=z.infer<typeof attemptSchema>;

export async function readEntry(me:Me){
 return entrySchema.optional().parse(await get(key(me),drafts));
}

// One in-progress edit per actor. Compare inside a single IndexedDB transaction:
// another tab can neither replace the draft nor clear an unconfirmed write.
export function changeEntry(me:Me,previous:AvatarEntry|undefined,next:AvatarEntry|undefined){
 return update<AvatarEntry|undefined>(key(me),stored=>{
  if(stored?.stamp!==previous?.stamp)throw new Error('draft changed');
  return entrySchema.optional().parse(next);
 },drafts);
}

function destination(command:AvatarCommand){
 if(command.kind==='create')return avatarPath;
 return avatarPath+'/'+command.avatarId+(command.kind==='save'?'':'/'+command.kind);
}
export async function avatarResult(me:Me,attempt:AvatarAttempt,check:boolean,signal:AbortSignal){
 const {id,command}=attempt;
 const receipt=await request(check?avatarPath+'/receipts/'+id:destination(command),avatarReceiptSchema,
  me,signal,check?undefined:attempt);
 if(receipt.requestId!==id||receipt.revision!==command.body.expectedRevision+1||
   (command.kind!=='create'&&receipt.avatarId!==command.avatarId))throw new Error('Unexpected avatar receipt');
 return receipt;
}
