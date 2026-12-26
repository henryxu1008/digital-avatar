import type {GrsaiMessage} from './grsai-client';

// Same byte budget, maximum output and minimum charge as the teaching gateway.
export function teachingQuote(messages:GrsaiMessage[],rates:{inputRate:string;outputRate:string}){
 const bytes=new TextEncoder().encode(messages.map(m=>m.content).join('')).length;
 return Math.max(1,Math.round(((bytes+256)*Number(rates.inputRate)+4096*Number(rates.outputRate))*10))/10000;
}
