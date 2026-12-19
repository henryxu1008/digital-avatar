import type {Store,User} from './identity.ts';
import type {ChatAttachment} from './chat-attachments';
import type {DiscoverAgent} from './agent-directory.ts';
import {roomsFor,sendRoomMessage} from './discussion-rooms.ts';
import {appendMarketMessage,marketEntries,marketSessions} from './market-conversations.ts';

// Share only this turn. Earlier private product messages stay private.
export function sendRoomServiceMessage(s:Store,u:User,platform:DiscoverAgent[],roomId:string,text:string,productKey:string,attachment?:ChatAttachment):Store{
 const entry=marketEntries(s,platform).find(p=>p.key===productKey);
 if(!entry||!roomsFor(s,u,platform).some(r=>r.id===roomId&&r.valid))return s;
 const billed=appendMarketMessage(s,{userId:u.id},platform,productKey,text);
 if(billed===s)return s;
 const usage=billed.serviceUsage?.[0],session=marketSessions(billed,{userId:u.id}).find(c=>c.agentKey===productKey);
 const answer=session?.messages.at(-1);
 if(!usage||answer?.usageId!==usage.id)return s;
 const sent=sendRoomMessage(billed,u,platform,roomId,text,[],attachment);
 if(sent===billed)return s;
 const room=sent.discussionRooms?.find(r=>r.id===roomId);if(!room)return s;
 const last=room.messages.at(-1);if(!last)return s;
 return {...sent,discussionRooms:sent.discussionRooms!.map(r=>r.id===roomId?{...r,messages:r.messages.map(m=>m.id===last.id?{...m,serviceReply:{name:entry.name,text:answer.text,usageId:usage.id,points:usage.points}}:m)}:r)};
}
