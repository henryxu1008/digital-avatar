import {promisifyRequest as read} from 'idb-keyval';
import {StoreConflict} from './history-storage.ts';
type Key=IDBValidKey[];

export async function seek(table:IDBObjectStore,range:IDBKeyRange,offset:number){
 if(!Number.isSafeInteger(offset)||offset<0)throw new StoreConflict();
 if(!offset)return range;
 const request=table.openKeyCursor(range);
 const first=await read<IDBCursor|null>(request);
 if(!first)return;
 first.advance(offset);
 const found=await read<IDBCursor|null>(request);
 if(found)return IDBKeyRange.bound(found.key,range.upper,false,range.upperOpen);
}
export async function batches<T>(table:IDBObjectStore,range:IDBKeyRange,check:()=>void,
 fn:(rows:T[],keys:IDBValidKey[][])=>Promise<void|false>|void|false,offset=0,limit=32){
 let next=await seek(table,range,offset);
 while(next){
  check();
  const [rows,keys]=await Promise.all([read<T[]>(table.getAll(next,limit)),read(table.getAllKeys(next,limit)) as Promise<Key[]>]);
  if(!rows.length||await fn(rows,keys)===false||rows.length<limit)return;
  next=IDBKeyRange.bound(keys.at(-1)!,range.upper,true,range.upperOpen);
 }
}
