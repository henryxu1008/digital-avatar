import {useRef,useState} from 'react';
import {libraryPath,libraryReceiptSchema,type LibraryCommand,type LibraryReceipt} from '../../shared/library-api';
import type {Me} from '../../shared/teaching-api';
import {errorMessage,request,TeachingError} from './client';

type Attempt={id:string;command:LibraryCommand};
export function libraryDestination(command:LibraryCommand){
 return libraryPath+(command.kind==='create'?'':'/'+command.libraryId+(command.kind==='restore'?'/restore':''));
}
export function matchesLibraryReceipt(attempt:Attempt,receipt:LibraryReceipt){
 const {command}=attempt;
 return receipt.requestId===attempt.id&&receipt.revision===command.body.expectedRevision+1
  &&(command.kind==='create'||command.libraryId===receipt.libraryId);
}

// Keep unsent library text in this signed-in editor only. After a lost reply,
// look up the original request before replaying its exact payload and key.
export function useLibraryWrite(me:Me,done:(receipt:LibraryReceipt)=>void,revoked:()=>void){
 const [busy,setBusy]=useState(false),[issue,setIssue]=useState(''),[pending,setPending]=useState<Attempt>();
 const active=useRef(false);
 async function run(attempt:Attempt,recovery?:'check'|'retry'){
  if(active.current)return;
  active.current=true;setBusy(true);setIssue('');
  let checking=!!recovery;
  try{
   let result:LibraryReceipt|undefined;
   if(recovery){
    try{
     result=await request(libraryPath+'/receipts/'+attempt.id,libraryReceiptSchema,me);
    }catch(e){
     if(!(e instanceof TeachingError)||e.status!==404)throw e;
     if(recovery==='check'){setIssue('暂未查到回执，可按原内容重试。');return}
    }
   }
   checking=false;
   result??=await request(libraryDestination(attempt.command),libraryReceiptSchema,me,undefined,attempt);
   if(!matchesLibraryReceipt(attempt,result))throw Error('Unexpected library receipt');
   setPending(undefined);done(result);
  }catch(e){
   if(e instanceof TeachingError&&[401,403,404].includes(e.status)){
    setPending(undefined);revoked();return;
   }
   if(checking||!(e instanceof TeachingError)||e.status>=500)setPending(attempt);
   else setPending(undefined);
   setIssue(errorMessage(e));
  }finally{active.current=false;setBusy(false)}
 }
 return {busy,issue,pending,locked:busy||!!pending,clear:()=>setIssue(''),
  send:(command:LibraryCommand)=>{if(!pending)void run({id:crypto.randomUUID(),command})},
  check:(retry=false)=>{if(pending)void run(pending,retry?'retry':'check')},
 };
}
