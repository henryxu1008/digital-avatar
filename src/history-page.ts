export const historyPageSize=15;
export type HistoryVisit<T>=(row:T)=>void|false;
export type HistorySource<T>=(visit:HistoryVisit<T>,signal:AbortSignal,offset:number)=>Promise<void>;
export type HistoryPage<T>={rows:T[];total:number;current:number;pages:number};

// Preserve the nearest nonempty page when deletions shrink a result set.
function collect<T>(page:number,offset=0,pageSize=historyPageSize){
 let count=offset;
 const rows:T[]=[];
 function add(row:T){
  if(count<page*pageSize){
   if(count%pageSize===0)rows.length=0;
   rows.push(row);
  }
  count++;
  if(count>=page*pageSize)return false;
 }
 function result(total=count):HistoryPage<T>{
  const pages=Math.max(1,Math.ceil(total/pageSize));
  return {rows,total,current:Math.min(page,pages),pages};
 }
 return {add,result};
}

export function localHistoryPage<T>(rows:Iterable<T>,page:number){
 const pageRows=collect<T>(page);
 for(const row of rows)pageRows.add(row);
 return pageRows.result();
}

// The index can seek directly on unfiltered queries. A new filter needs an
// exact count, so scan once and retain only the requested (or last) page.
export async function readHistoryPage<T>(source:HistorySource<T>,page:number,total:number|undefined,signal:AbortSignal,pageSize=historyPageSize):Promise<HistoryPage<T>>{
 signal.throwIfAborted();
 const target=total===undefined?page:Math.min(page,Math.max(1,Math.ceil(total/pageSize)));
 const offset=total===undefined?0:(target-1)*pageSize;
 const pageRows=collect<T>(target,offset,pageSize);
 if(total!==0)await source(row=>{
  const full=pageRows.add(row);
  if(total!==undefined)return full;
 },signal,offset);
 signal.throwIfAborted();
 return pageRows.result(total);
}

export function filterHistory<T>(source:HistorySource<T>,matches:(row:T)=>boolean):HistorySource<T>{
 return (visit,signal,offset)=>source(row=>{
  if(!matches(row))return;
  if(offset>0){offset--;return}
  return visit(row);
 },signal,0);
}

// Merge another newest-first list (visitor credits or media tasks) with a
// paged index. On ties the indexed row comes first, as in the old stable sort.
export function mergeHistory<T>(source:HistorySource<T>,side:Iterable<T>,time:(row:T)=>number):HistorySource<T>{
 if(Array.isArray(side)&&!side.length)return source;
 return async(visit,signal,offset)=>{
  // Even if every side entry precedes our page, at least this many indexed
  // entries must precede it too. Earlier side rows will be skipped below.
  const start=Array.isArray(side)?Math.max(0,offset-side.length):0;
  const other=side[Symbol.iterator]();
  let n=start,stop=false,next=other.next();
  function emit(row:T){
   if(n++>=offset&&visit(row)===false){stop=true;return false}
  }
  await source(row=>{
   while(!next.done&&time(next.value)>time(row)){
    if(emit(next.value)===false)return false;
    next=other.next();
   }
   return emit(row);
  },signal,start);
  signal.throwIfAborted();
  while(!stop&&!next.done){emit(next.value);next=other.next()}
 };
}
