import type {SearchResult} from '../shared/resource-search.ts';
import type {Resource} from '../shared/resource-api.ts';

// The server owns retrieval rank, quotes and page locations. Drop receipts that no
// longer match the visible library and exact revision, without re-ranking them.
export function visibleLibraryResult(result:SearchResult,libraryId:string,resources:Pick<Resource,'resourceId'|'revision'|'available'|'indexed'|'library'>[]):SearchResult{
 const revisions=new Map(resources.filter(r=>r.library?.libraryId===libraryId&&r.available&&r.indexed).map(r=>[r.resourceId,r.revision]));
 return {...result,items:result.items.filter(p=>revisions.get(p.resourceId)===p.revision)};
}
export function rankedLibraryEntries<T extends {id:string}>(entries:T[],result:SearchResult):T[]{
 const byId=new Map(entries.map(row=>[row.id,row])),seen=new Set<string>();
 return result.items.flatMap(hit=>{const entry=byId.get(hit.resourceId);if(!entry||seen.has(entry.id))return [];seen.add(entry.id);return [entry]});
}
