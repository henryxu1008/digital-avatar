import type {Work} from './identity.ts';
export type DraftStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export const draftKey=(uid:string,w:Work)=>'assignment-draft:v1:'+encodeURIComponent(uid)+':'+w.id+':'+(w.assignmentId||'legacy');
export function cleanAnswerDraft(w:Work,input:Record<string,unknown>){
 const result:Record<string,string>={};const keys=w.items?.length?w.items.map(q=>q.id):['legacy'];
 for(const id of keys){const k=id==='legacy'?'answer':'answer:'+id,v=input[k];if(typeof v==='string')result[k]=v.slice(0,6000);if(input['mark:'+id]==='true')result['mark:'+id]='true'}
 const index=Number(input.__current);if(Number.isInteger(index)&&index>=0&&index<keys.length)result.__current=String(index);return result;
}
export function readAnswerDraft(storage:DraftStorage,uid:string,w:Work):Record<string,string>{
 if(w.studentId!==uid||w.status!=='待提交')return {};
 try{const raw=JSON.parse(storage.getItem(draftKey(uid,w))||'null');return raw&&typeof raw==='object'?cleanAnswerDraft(w,raw):{}}catch{return {}}
}
export function writeAnswerDraft(storage:DraftStorage,uid:string,w:Work,draft:Record<string,string>){
 if(w.studentId!==uid||w.status!=='待提交')return false;try{storage.setItem(draftKey(uid,w),JSON.stringify(cleanAnswerDraft(w,draft)));return true}catch{return false}
}
export function removeAnswerDraft(storage:DraftStorage,uid:string,w:Work){try{storage.removeItem(draftKey(uid,w))}catch{}}
