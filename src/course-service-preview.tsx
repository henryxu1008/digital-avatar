import {useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {courseServiceEntry} from './market-conversations';
import {MarketConversation} from './market-workspace';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CourseServicePreview({store,user,courseId,productId,setStore}:{store:Store;user:User;courseId:number;productId:string;setStore:Dispatch<SetStateAction<Store>>}){
 const [open,setOpen]=useState(false);
 const drafts=useRef(new Map<string,{text:string;product:string}>());
 const entry=courseServiceEntry(store,user,courseId);
 const available=user.role==='教师端'&&entry?.ownerId===user.id&&entry.products[0]?.id===productId;
 const close=()=>setOpen(false),ref=useDialogKeyboard(open,close);
 if(!available||!entry)return null;
 return <><button type="button" onClick={()=>setOpen(true)}>服务对话</button>
 {open&&<div className="overlay" onClick={close}><div ref={ref} className="modal training-modal" role="dialog" aria-modal="true" aria-label="课程服务对话" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>课程服务对话</h2><button aria-label="关闭对话" onClick={close}>×</button></div>
 <p className="muted">使用本人服务同样按 Token 扣除积分。</p>
 <MarketConversation store={store} setStore={setStore} drafts={drafts.current} platform={[]} principal={{userId:user.id}} entryKey={entry.key}/>
 </div></div>}</>;
}
