import type {ProductWindow,ProductPage} from './product-records.ts';
import type {Store} from './identity.ts';
import {courseLists} from './resource-fields.ts';

// Kept across immutable reducers, never serialized to the project root.
export const directoryScope=Symbol('directory projection');
export type DirectoryMode=''|'orgs'|'roster'|'experiments'|'reviews'|'memory'|'finance'|'distribution'|'settlement'|'backup'|'reset'|'audit'|'support'|'appeals';
export type DirectoryScope={products?:ProductWindow;productPage?:ProductPage;partial:boolean;mode:DirectoryMode;highest:number;sourceCourseTeachers?:ReadonlyMap<number,readonly string[]>;legacyCourseNameUnique?:ReadonlySet<string>;viewerId?:string|null};
export function directoryState(store:object){
 return (store as {[directoryScope]?:DirectoryScope})[directoryScope];
}
export function productReference(store:Store,...path:(string|number)[]){
 const meta=directoryState(store)?.productPage;
 return meta?meta.refs.get(JSON.stringify(path))??0:undefined;
}
export function nextCourseId(store:Store){
 let highest=directoryState(store)?.highest??0;
 for(const id of store.retiredCourseIds??[])highest=Math.max(highest,id);
 for(const lane of courseLists)for(const course of store[lane]??[])highest=Math.max(highest,course.id);
 return highest+1;
}
