import {useRef} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {MarketConversation} from './market-workspace';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CourseServiceDialog({store,setStore,platform,user,entryKey,sessionId,initialText,onClose}:{
 store:Store;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];user:User;
 entryKey:string;sessionId?:string;initialText:string;onClose:()=>void
}){
 // Keep unfinished messages during navigation for this signed-in user only.
 const drafts=useRef(new Map<string,{text:string;product:string}>());
 const ref=useDialogKeyboard(!!entryKey,onClose);
 if(!entryKey)return null;
 return <div className="overlay" onClick={onClose}><div ref={ref} className="course-service-dialog" role="dialog" aria-modal="true" aria-label="课程服务会话" onClick={e=>e.stopPropagation()}>
  <button className="back-link" onClick={onClose}>← 关闭对话</button>
  <MarketConversation key={sessionId||entryKey} sessionId={sessionId} initialText={initialText} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={{userId:user.id}} entryKey={entryKey}/>
 </div></div>;
}
