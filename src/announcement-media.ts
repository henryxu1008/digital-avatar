export type AnnouncementMedia = {id:string;name:string;size:number;kind:'image'|'audio'|'video'};
const extensions:Record<AnnouncementMedia['kind'],RegExp>={
 image:/\.(png|jpe?g|gif|webp)$/i,audio:/\.(mp3|wav|m4a|ogg)$/i,video:/\.(mp4|webm|mov)$/i
};
export const announcementMediaLimit=10*1024*1024;
export function announcementMediaKind(name:string):AnnouncementMedia['kind']|undefined{
 return (Object.keys(extensions) as AnnouncementMedia['kind'][]).find(k=>extensions[k].test(name));
}
export function validAnnouncementMedia(items:unknown):items is AnnouncementMedia[]{
 return Array.isArray(items)&&items.length<=3&&new Set(items.map(x=>x?.id)).size===items.length&&items.every(x=>
  x&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/i.test(x.id)&&typeof x.name==='string'&&x.name.length<=200&&
  announcementMediaKind(x.name)===x.kind&&Number.isSafeInteger(x.size)&&x.size>0&&x.size<=announcementMediaLimit);
}
function openMedia():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
 const request=indexedDB.open('digital-avatar-announcement-media',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('files');
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
})}
async function mediaTransaction<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
 const db=await openMedia();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('files',mode),request=operation(tx.objectStore('files'));let result:T;
  request.onsuccess=()=>{result=request.result};
  tx.oncomplete=()=>{db.close();resolve(result)};
  tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error('媒体存储失败。'))};
 });
}
export async function saveAnnouncementMedia(file:File):Promise<AnnouncementMedia>{
 const kind=announcementMediaKind(file.name);
 if(!kind||!file.size||file.size>announcementMediaLimit||file.name.length>200)throw Error('请选择不超过 10 MB 的图片、音频或视频。');
 const item={id:crypto.randomUUID(),name:file.name,size:file.size,kind};
 await mediaTransaction('readwrite',s=>s.put(file,item.id));return item;
}
export function loadAnnouncementMedia(id:string){return mediaTransaction<Blob|undefined>('readonly',s=>s.get(id))}
export function removeAnnouncementMedia(id:string){return mediaTransaction('readwrite',s=>s.delete(id))}
