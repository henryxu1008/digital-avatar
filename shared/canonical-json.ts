// Object order carries no meaning; array order does. Use the identical bytes for school
// idempotency on the browser and server rather than serializing view-state insertion order.
export function canonicalJson(value:unknown){
 return JSON.stringify(value,(_,v:unknown)=>{
  if(!v||typeof v!=='object'||Array.isArray(v))return v;
  return Object.fromEntries(Object.keys(v).sort().map(k=>[k,(v as Record<string,unknown>)[k]]));
 });
}
