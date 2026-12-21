import type {LearningMode} from './identity';

type ProductDraft={text:string;product:string;file?:File;mode?:LearningMode;sources?:string[]};
type RoomDraft={text:string;key:string;file?:File};
type Drafts={fresh?:{text:string;file?:File};general:Map<string,{text:string;file?:File}>;products:Map<string,ProductDraft>;rooms:Map<string,RoomDraft>};

const byUser=new Map<string,Drafts>();

// Drafts stay in memory while navigating and are discarded on logout or reload.
if(typeof window!=='undefined')window.addEventListener('beforeunload',event=>{
 const unsent=[...byUser.values()].some(d=>!!(d.fresh?.text.trim()||d.fresh?.file)||
  [...d.products.values(),...d.rooms.values(),...d.general.values()].some(x=>!!(x.text.trim()||x.file)));
 if(unsent){event.preventDefault();event.returnValue=''}
});
// Credentials are never stored here.

export function conversationDrafts(userId:string):Drafts{
 let drafts=byUser.get(userId);
 if(!drafts){drafts={products:new Map(),rooms:new Map(),general:new Map()};byUser.set(userId,drafts)}
 return drafts;
}
export function clearConversationDrafts(userId?:string){
 if(userId){const drafts=byUser.get(userId);if(drafts)delete drafts.fresh;drafts?.products.clear();drafts?.rooms.clear();drafts?.general.clear();byUser.delete(userId)}
 else{for(const drafts of byUser.values()){delete drafts.fresh;drafts.products.clear();drafts.rooms.clear();drafts.general.clear()}byUser.clear()}
}
