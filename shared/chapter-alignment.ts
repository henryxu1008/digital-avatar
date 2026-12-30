import {chapterKey,type Catalogue} from './graph-review.ts';

// All ordinals are one-based across the whole catalogue. Only kept is safe
// for rebinding. A title match with a changed body is a comparison aid.
export type ChapterAlignment={
 kept:Map<number,number>;changed:Map<number,number>;
 renamed:Set<number>;moved:Set<number>;removed:number[];added:number[];
};

export const chapterBody=({material,digest}:Catalogue[number])=>JSON.stringify([material,digest]);

function unique(rows:Catalogue,key:(row:Catalogue[number])=>string){
 const ids=new Map<string,number>();
 rows.forEach((row,i)=>{
  const id=key(row);
  ids.set(id,ids.has(id)?0:i+1);
 });
 return ids;
}

export function alignChapters(before:Catalogue,after:Catalogue):ChapterAlignment{
 const oldTitles=unique(before,chapterKey),titles=unique(after,chapterKey);
 // Count both entire editions before matching. Removing an exact match first
 // could otherwise make the last copy of a repeated paragraph look unique.
 const oldBodies=unique(before,chapterBody),bodies=unique(after,chapterBody);
 const kept=new Map<number,number>(),changed=new Map<number,number>(),used=new Set<number>();
 const renamed=new Set<number>(),moved=new Set<number>(),removed:number[]=[],added:number[]=[];
 const order=new Map<string,number[]>();
 before.forEach((row,i)=>{
  const from=i+1,key=chapterKey(row),same=titles.get(key),body=chapterBody(row);
  if(!oldTitles.get(key))return;
  const to=same&&after[same-1].digest===row.digest?same:oldBodies.get(body)&&bodies.get(body);
  if(!to||!titles.get(chapterKey(after[to-1]))||after[to-1].focus!==row.focus)return;
  kept.set(from,to);
  used.add(to);
  if(to!==same)renamed.add(from);
  const ids=order.get(row.material)??[];
  ids.push(from);
  order.set(row.material,ids);
 });
 // Insertions, deletions and changes to the order of books don't constitute
 // a reorder of surviving chapters within a book.
 for(const ids of order.values()){
  const sorted=[...ids].sort((a,b)=>kept.get(a)!-kept.get(b)!);
  ids.forEach((id,i)=>{if(sorted[i]!==id)moved.add(id)});
 }
 before.forEach((row,i)=>{
  if(kept.has(i+1))return;
  const key=chapterKey(row),to=oldTitles.get(key)&&titles.get(key);
  if(to&&!used.has(to)){
   changed.set(i+1,to);
   used.add(to);
  }else removed.push(i+1);
 });
 after.forEach((_,i)=>{if(!used.has(i+1))added.push(i+1)});
 return {kept,changed,renamed,moved,removed,added};
}
