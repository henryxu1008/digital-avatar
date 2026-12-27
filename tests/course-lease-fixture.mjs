// Shared in-memory approximation of the gateway's two request lease scripts.
// The Studio integration tests exercise the original Lua against real Redis.
export function courseLease(data,script,args){
 if(script.includes('-- course-teaching-acquire')){
  const [receipt,lock,value]=args;
  if(data.has(receipt))return [2,data.get(receipt)];
  if(data.has(lock))return [0];
  data.set(lock,value);return [1];
 }
 if(script.includes('-- course-teaching-unlock')){
  const [lock,value]=args;
  return data.get(lock)===value?Number(data.delete(lock)):0;
 }
}
