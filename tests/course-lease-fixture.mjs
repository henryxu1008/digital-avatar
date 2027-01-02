// Shared in-memory approximation of the gateway's two request lease scripts.
// The Studio integration tests exercise the original Lua against real Redis.
export function courseLease(data,script,args){
 if(script.includes('-- skill-provider-slot-acquire-v2')){
  const [key,cfg,limit,queue,ttl,token,elapsed]=args,settings=JSON.parse(data.get(cfg)||'{}');
  const leases=new Map(JSON.parse(data.get(key)||'[]').filter(([,expires])=>expires>Date.now()));
  const wait=settings.queueTimeoutMs??queue;
  if(elapsed>=wait||leases.size>=(settings.maxConcurrency??limit))return [0,wait];
  leases.set(token,Date.now()+ttl);data.set(key,JSON.stringify([...leases]));return [1,wait];
 }
 if(script.includes('-- skill-provider-slot-release-v2')){
  const [key,token]=args,leases=new Map(JSON.parse(data.get(key)||'[]')),removed=leases.delete(token);
  if(leases.size)data.set(key,JSON.stringify([...leases]));else data.delete(key);return Number(removed);
 }
 if(script.includes('-- skill-provider-concurrency-save')){
  const [key,revision,value]=args;if((JSON.parse(data.get(key)||'{}').revision??0)!==revision)return 0;
  data.set(key,value);return 1;
 }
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
