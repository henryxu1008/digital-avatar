import type {Course} from './identity';
export type MaterialLocation={book:string;chapter:string};
export type MaterialOutline=Record<string,MaterialLocation>;
export function cleanMaterialOutline(materials:string[],outline?:MaterialOutline):MaterialOutline{
 return Object.fromEntries(materials.flatMap(name=>{const loc=outline&&Object.hasOwn(outline,name)?outline[name]:undefined;if(!loc||typeof loc.book!=='string'||typeof loc.chapter!=='string')return [];const book=loc.book.trim().slice(0,100),chapter=loc.chapter.trim().slice(0,100);return book&&chapter?[[name,{book,chapter}]]:[]}));
}
export function materialLocation(c:Course,name:string):MaterialLocation|undefined{
 if(!c.materials.includes(name)||!c.materialOutline||!Object.hasOwn(c.materialOutline,name))return undefined;
 return c.materialOutline[name];
}
export function materialSections(c:Course){
 const books=new Map<string,Map<string,string[]>>();
 const unassigned:string[]=[];
 for(const name of c.materials){const loc=materialLocation(c,name);if(!loc){unassigned.push(name);continue}let chapters=books.get(loc.book);if(!chapters){chapters=new Map();books.set(loc.book,chapters)}const files=chapters.get(loc.chapter)||[];files.push(name);chapters.set(loc.chapter,files)}
 return {books:[...books].map(([book,chapters])=>({book,chapters:[...chapters].map(([chapter,files])=>({chapter,files}))})),unassigned};
}
export function relocateMaterial(c:Course,oldName:string,newName:string,book:string,chapter:string):Course{
 if(!c.materials.includes(oldName)||!newName.trim()||newName!==oldName&&c.materials.includes(newName)||!!book.trim()!==!!chapter.trim())return c;
 const outline=cleanMaterialOutline(c.materials,c.materialOutline);
 delete outline[oldName];
 const materials=c.materials.map(n=>n===oldName?newName:n);
 if(book.trim()&&chapter.trim())Object.defineProperty(outline,newName,{value:{book:book.trim(),chapter:chapter.trim()},enumerable:true,configurable:true,writable:true});
 return {...c,materials,materialOutline:cleanMaterialOutline(materials,outline)};
}
