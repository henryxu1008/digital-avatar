import {promisifyRequest} from 'idb-keyval';

// Large skill files live in IndexedDB. Store records contain content-addressed
// references so the application state stays within the localStorage quota.
const prefix='skill-asset:v1:';
const marker=/^skill-asset:v1:([a-f0-9]{64})$/;
const cache=new Map<string,string>();
// Catalogue pages and account profiles are replaceable. Keep their loaded
// files separate from application settings and unsaved editor uploads.
let mounted:ReadonlyMap<string,string>=new Map();
export function mountSkillAssets(assets:ReadonlyMap<string,string>){
 mounted=assets;
}
const keysIn=(raw:string|null)=>[...new Set(Array.from((raw||'').matchAll(/skill-asset:v1:([a-f0-9]{64})/g),m=>m[1]))];
async function digest(content:string){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content));
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
const database='digital-avatar-skill-assets-v1';
let opening:Promise<IDBDatabase>|undefined;
function db():Promise<IDBDatabase>{
 if(!opening)opening=new Promise<IDBDatabase>((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(Error('浏览器不支持技能附件存储'));return}
  const request=indexedDB.open(database,1);
  request.onupgradeneeded=()=>request.result.createObjectStore('files');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(Error('无法打开技能附件存储，请检查浏览器存储权限'));
  request.onblocked=()=>reject(Error('技能附件存储被其他页面占用'));
 }).catch(e=>{opening=undefined;throw e});
 return opening;
}
export function skillAssetContent(content:string):string{
 const match=content.match(marker);if(!match)return content;
 const value=mounted.get(match[1])??cache.get(match[1]);if(value===undefined)throw Error('技能附件未加载或已被浏览器清除');
 return value;
}
export async function hydrateSkillAssets(raw:string|null,target=cache){
 const keys=keysIn(raw).filter(k=>{
  const existing=mounted.get(k)??cache.get(k);
  if(existing!==undefined)target.set(k,existing);
  return !target.has(k);
 });
 if(!keys.length)return;
 const database=await db();
 await new Promise<void>((resolve,reject)=>{
  const tx=database.transaction('files','readonly'),store=tx.objectStore('files');
  for(const key of keys){const r=store.get(key);r.onsuccess=()=>{if(typeof r.result==='string')target.set(key,r.result);else reject(Error('技能附件缺失，请恢复浏览器数据或重新导入'))}}
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(Error('读取技能附件失败'));tx.onabort=()=>reject(Error('读取技能附件失败'));
 });
}
export async function externalizeSkillFiles<T extends {content:string}>(files:T[]):Promise<T[]>{
 const result:T[]=[];
 for(const file of files){
  if(marker.test(file.content)||file.content.length<=1024){result.push(file);continue}
  const key=await digest(file.content);
  if(!cache.has(key)){
   const database=await db();
   await new Promise<void>((resolve,reject)=>{
    const tx=database.transaction('files','readwrite');tx.objectStore('files').put(file.content,key);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(Error('技能附件保存失败，请检查浏览器存储空间'));tx.onabort=()=>reject(Error('技能附件保存失败'));
   });
   cache.set(key,file.content);
  }
  result.push({...file,content:prefix+key});
 }
 return result;
}
export async function exportSkillAssetBackup(raw:string):Promise<string>{
 const keys=keysIn(raw);if(!keys.length)return raw;
 await hydrateSkillAssets(raw);
 const data=JSON.parse(raw);data.__skillAssets=Object.fromEntries(keys.map(key=>[key,cache.get(key)!]));
 return JSON.stringify(data);
}
// Stream one durable content-addressed file at a time. Going through the
// runtime cache here would pin every account's attachments after a backup.
export {keysIn as skillAssetKeys};
export async function checkSkillAsset(key:string,value:unknown){
 if(typeof value!=='string'||value.length>16*1024*1024||await digest(value)!==key)throw Error('备份中的技能附件校验失败');
 return value;
}
export async function readBackupSkillAsset(key:string){
 const table=(await db()).transaction('files','readonly').objectStore('files');
 return checkSkillAsset(key,await promisifyRequest(table.get(key)));
}
export async function restoreBackupSkillAsset(key:string,value:unknown){
 const content=await checkSkillAsset(key,value);
 const tx=(await db()).transaction('files','readwrite');
 tx.objectStore('files').put(content,key);
 await promisifyRequest(tx);
}
export async function restoreSkillAssetBackup(raw:string):Promise<string>{
 const data=JSON.parse(raw),assets=data.__skillAssets;
 if(!assets){await hydrateSkillAssets(raw);return raw}
 delete data.__skillAssets;
 const clean=JSON.stringify(data),keys=keysIn(clean);
 for(const key of keys){
  await checkSkillAsset(key,assets[key]);
 }
 if(keys.length){
  const database=await db();
  await new Promise<void>((resolve,reject)=>{
   const tx=database.transaction('files','readwrite'),table=tx.objectStore('files');
   for(const key of keys)table.put(assets[key],key);
   tx.oncomplete=()=>resolve();tx.onerror=()=>reject(Error('恢复技能附件失败'));tx.onabort=()=>reject(Error('恢复技能附件失败'));
  });
  for(const key of keys)cache.set(key,assets[key]);
 }
 return clean;
}
