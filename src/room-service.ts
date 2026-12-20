import type {Store,User} from './identity.ts';
import type {ChatAttachment} from './chat-attachments';
import type {DiscoverAgent} from './agent-directory.ts';
import {roomsFor,sendRoomMessage} from './discussion-rooms.ts';
import {appendMarketMessage,marketEntries,marketSessions,startMarketConversation,completeExternalMarketTurn} from './market-conversations.ts';
import type {GrsaiResult} from './grsai-client';

// Share only this turn. Earlier private product messages stay private.
export function sendRoomServiceMessage(s:Store,u:User,platform:DiscoverAgent[],roomId:string,text:string,productKey:string,attachment?:ChatAttachment,external?:GrsaiResult):Store{
 const entry=marketEntries(s,platform).find(p=>p.key===productKey);
 const view=roomsFor(s,u,platform).find(r=>r.id===roomId&&r.valid);
 if(!entry||!view||view.productKeys&&!view.productKeys.includes(productKey))return s;
 // Group turns must never inherit a participant's private conversation history.
 const start=startMarketConversation(s,{userId:u.id},platform,productKey);if(!start.id)return s;
 const billed=external?completeExternalMarketTurn(start.store,{userId:u.id},platform,entry,text,start.id,attachment,external):appendMarketMessage(start.store,{userId:u.id},platform,productKey,text,undefined,start.id,attachment);
 if(billed===start.store)return s;
 const usage=billed.serviceUsage?.[0],session=marketSessions(billed,{userId:u.id}).find(c=>c.id===start.id);
 const answer=session?.messages.at(-1);
 if(!usage||answer?.usageId!==usage.id)return s;
 const sent=sendRoomMessage(billed,u,platform,roomId,text,[],attachment);
 if(sent===billed)return s;
 const room=sent.discussionRooms?.find(r=>r.id===roomId);if(!room)return s;
 const last=room.messages.at(-1);if(!last)return s;
 return {...sent,marketConversations:sent.marketConversations?.filter(c=>c.id!==start.id),discussionRooms:sent.discussionRooms!.map(r=>r.id===roomId?{...r,messages:r.messages.map(m=>m.id===last.id?{...m,serviceReply:{name:entry.name,text:answer.text,usageId:usage.id,points:usage.points}}:m)}:r)};
}
