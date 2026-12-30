import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

export const hash=value=>createHash('sha256').update(value).digest('hex');
export function equal(a,b){
 const x=Buffer.from(a||''),y=Buffer.from(b||'');
 return x.length===y.length&&timingSafeEqual(x,y);
}
// The signature covers the original JSON bytes, including whitespace.
export function signedEvent(headers,key,raw,now){
 const eventId=headers['x-event-id'],timestamp=Number(headers['x-timestamp']),provided=headers['x-signature'];
 if(typeof eventId!=='string'||!eventId||eventId.length>100||!Number.isSafeInteger(timestamp)||
   Math.abs(now-timestamp)>300000||typeof provided!=='string')return;
 const expected=createHmac('sha256',key).update(timestamp+'.'+eventId+'.'+raw).digest('hex');
 if(equal(provided,expected))return eventId;
}
