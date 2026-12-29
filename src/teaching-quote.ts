import type {GrsaiMessage} from './grsai-client';
import {tokenUsageUnits} from '../shared/token-points.mjs';

// Same byte budget, maximum output and minimum charge as the teaching gateway.
export function teachingQuote(messages:GrsaiMessage[],rates:{inputRate:string;outputRate:string}){
 const bytes=new TextEncoder().encode(messages.map(m=>m.content).join('')).length;
 return tokenUsageUnits(rates,bytes+256,4096)/10000;
}
