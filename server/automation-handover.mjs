import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
export const automationId=legacyId=>'auto:'+hash(legacyId);
export const automationFingerprint=(actor,account,units)=>
 hash(JSON.stringify([actor,'grant',[account],units,'自动积分']));

// The old browser attached its operator to the grant key. Compare every
// operator's proof, including late arrivals, before accepting a cutover.
// Do not use a wallet read here: it may release an expired reservation.
export async function checkAutomationHandover(redis,entries){
 const expected=new Map(),seen=new Set();
 for(const {actor,business_id:id,account_id:account,delta_units:amount} of entries){
  const units=Number(amount);
  if(!actor||!account||!Number.isSafeInteger(units)||units<=0||
   !/^auto:[0-9a-f]{64}$/.test(id)||expected.has(id))return false;
  expected.set(id,{actor,digest:automationFingerprint(actor,account,units)});
 }
 let cursor='0';
 do{
  const [next,keys]=await redis(['SCAN',cursor,'MATCH','account:grant:*:auto:*','COUNT',250]);
  cursor=String(next);
  if(!keys.length)continue;
  const values=await redis(['MGET',...keys]);
  if(!Array.isArray(values)||values.length!==keys.length)return false;
  for(const [i,key] of keys.entries()){
   const match=/^account:grant:(.+):(auto:[0-9a-f]{64})$/.exec(key);
   // Colons are valid inside an actor's account number.
   if(!match)continue;
   const [,actor,id]=match,entry=expected.get(id);
   if(!entry||entry.actor!==actor||entry.digest!==values[i])return false;
   seen.add(id);
  }
 }while(cursor!=='0');
 return seen.size===expected.size;
}
