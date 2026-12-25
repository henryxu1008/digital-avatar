import type {Store} from './identity.ts';
import {roundPoints} from './identity.ts';
import {debitParts,spendablePoints} from './wallet-allocation.ts';

// Used only by the loopback-only demo gateway. Production settles on the server.
export function recordLocalVoiceCharge(store:Store,accountId:string,requestId:string,amount:number):Store{
 const p=store.personal[accountId];
 if(!p||!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(Math.round(amount*10000))||
    !/^[0-9a-f-]{36}$/i.test(requestId)||p.ledger.some(l=>l.voiceRequestId===requestId))return store;
 const n=roundPoints(amount);
 if(Math.min(p.points,spendablePoints(p.ledger))<n)return store;
 const parts=debitParts(p.ledger,n);if(!parts)return store;
 const id=p.ledger.reduce((time,l)=>Math.max(time,l.id+1),Date.now());
 return {...store,personal:{...store.personal,[accountId]:{...p,points:roundPoints(p.points-n),
  ledger:[{id,amount:-n,reason:'语音播放',voiceRequestId:requestId,walletParts:parts},...p.ledger]}}};
}
