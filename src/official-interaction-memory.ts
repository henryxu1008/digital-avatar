import type {Store} from './identity.ts';
export type OfficialInteractionMemory={
 id:string;serviceId:string;serviceName:string;participantId:string;participantName:string;title:string;content:string;sourceRefs:string[];turns:number;createdAt:string;updatedAt:string;enabled:boolean;
};
// Publication of an avatar is not consent by a customer. This adapter has no
// independent, revocable participant grant or private, receipt-backed source.
// Never revive cached previous summaries, or copy a buyer's messages to an operator.
export function officialInteractionMemoriesFor(_s:Store,_serviceId:string,_participantId:string):OfficialInteractionMemory[]{return []}
export function captureOfficialInteractionMemory(s:Store,_serviceId:string,_participantId:string,_participantName:string,_sourceRef:string,_question:string,_answer:string):Store{return s}
