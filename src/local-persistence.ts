import {STORE_KEY,decodeStoredData,initialStore} from './identity.ts';
import type {Store} from './identity.ts';

type Reader=Pick<Storage,'getItem'>;
type LocalSnapshot={raw:string|null;store:Store;issue:'invalid'|'unavailable'|null};

export function validStoredData(raw:string|null,storage?:Reader){
 if(raw===null)return true;
 try{decodeStoredData(raw,storage);return true}catch{return false}
}
// Read once so the recovery flag and the write baseline describe the very
// same record. The temporary fallback must stay blocked until user recovery.
export function readLocalSnapshot(storage?:Reader):LocalSnapshot{
 let raw:string|null;
 try{storage??=window.localStorage;raw=storage.getItem(STORE_KEY)}
 catch{return {raw:null,store:initialStore(),issue:'unavailable'}}
 if(raw===null)return {raw,store:initialStore(),issue:null};
 try{return {raw,store:decodeStoredData(raw,storage),issue:null}}
 catch{return {raw,store:initialStore(),issue:'invalid'}}
}
export function inspectLocalStorage(storage:Reader){
 return readLocalSnapshot(storage).issue;
}
export function persistStore(storage:Pick<Storage,'setItem'>,store:Store){
 try{storage.setItem(STORE_KEY,JSON.stringify(store));return true}catch{return false}
}

// Notify the owning app when an editor has synchronously saved in this tab.
export function persistEditorStore(store:Store,previous:Store){
 const current=localStorage.getItem(STORE_KEY);
 if(current!==null&&current!==JSON.stringify(previous))throw new Error('数据已在其他页面更新，请刷新后重新确认。');
 const raw=JSON.stringify(store);
 localStorage.setItem(STORE_KEY,raw);
 window.dispatchEvent(new CustomEvent('digital-avatar-editor-saved',{detail:raw}));
}
