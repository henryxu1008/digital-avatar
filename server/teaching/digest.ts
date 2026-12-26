import {createHash} from 'node:crypto';

export function digest(command:unknown){
 // Object key order is immaterial. Array order (especially options) is part of the request.
 const json=JSON.stringify(command,(_,value:unknown)=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const fields=value as Record<string,unknown>;
  return Object.fromEntries(Object.keys(fields).sort().map(key=>[key,fields[key]]));
 });
 return createHash('sha256').update(json).digest('hex');
}
