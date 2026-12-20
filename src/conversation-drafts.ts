import type {LearningMode} from './identity';

type ProductDraft={text:string;product:string;file?:File;mode?:LearningMode;sources?:string[]};
type RoomDraft={text:string;key:string;file?:File};
type Drafts={products:Map<string,ProductDraft>;rooms:Map<string,RoomDraft>};

// Keep drafts during navigation in this tab. Credentials are never stored here.
const byUser=new Map<string,Drafts>();
export function conversationDrafts(userId:string):Drafts{
 let drafts=byUser.get(userId);
 if(!drafts){drafts={products:new Map(),rooms:new Map()};byUser.set(userId,drafts)}
 return drafts;
}
export function clearConversationDrafts(userId?:string){
 if(userId){const drafts=byUser.get(userId);drafts?.products.clear();drafts?.rooms.clear();byUser.delete(userId)}
 else{for(const drafts of byUser.values()){drafts.products.clear();drafts.rooms.clear()}byUser.clear()}
}
