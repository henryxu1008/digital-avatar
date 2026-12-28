import type {Store} from './identity.ts';
import {courseLists} from './resource-fields.ts';

// Kept across immutable reducers, never serialized to the project root.
export const directoryScope=Symbol('directory projection');
export type DirectoryMode=''|'admin'|'orgs'|'roster'|'experiments';
export type DirectoryScope={partial:boolean;mode:DirectoryMode;highest:number;large?:boolean};
export function directoryState(store:object){
 return (store as {[directoryScope]?:DirectoryScope})[directoryScope];
}
export function nextCourseId(store:Store){
 let highest=directoryState(store)?.highest??0;
 for(const id of store.retiredCourseIds??[])highest=Math.max(highest,id);
 for(const lane of courseLists)for(const course of store[lane]??[])highest=Math.max(highest,course.id);
 return highest+1;
}
