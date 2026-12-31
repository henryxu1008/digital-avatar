import {z} from '@hono/zod-openapi';
import {fileInfoSchema} from './resource-files.ts';
import {count,id,text,key,entity,relations,versionPage,graphList} from './graph-schemas.ts';

export const libraryPath='/library-graphs';
export const libraryScope=z.enum(['personal','official']);
const visibility=z.enum(['internal','public']);
const libraryId=z.uuid();
const metadata={
 name:text.trim().min(1).max(80),intro:text.trim().max(500),enabled:z.boolean(),visibility,
};
const entry=z.strictObject({id:key,title:text.trim().min(1).max(200),content:text.trim().min(1).max(100000),enabled:z.boolean(),
 file:fileInfoSchema.optional(),indexLimited:z.boolean().optional()});
const fields={...metadata,entries:z.array(entry).max(200).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length)};
const graph={
 entities:graphList(z.strictObject({...entity,keyword:text.trim().min(1).max(24).optional()}),'entities'),relations,
};
export const libraryTransferSchema=z.strictObject({scope:libraryScope,...graph});
const summary=z.strictObject({
 libraryId,scope:libraryScope,...metadata,revision:id,canEdit:z.boolean(),updatedAt:z.iso.datetime({offset:true}),
 entryCount:count,entityCount:count,relationCount:count,
});
export const libraryListSchema=z.strictObject({
 items:z.array(summary),page:id,pageSize:id,total:count,
}).openapi('LibraryList');
export const libraryGraphSchema=z.strictObject({
 libraryId,scope:libraryScope,...fields,canEdit:z.boolean(),model:z.strictObject({revision:id,...graph}),
}).openapi('LibraryGraph');
export const libraryVersionsSchema=z.strictObject({
 libraryId,...versionPage,items:z.array(versionPage.items.element.extend({
  name:metadata.name,enabled:metadata.enabled,visibility,entryCount:count,
 })),
}).openapi('LibraryVersions');
export const libraryReceiptSchema=z.strictObject({requestId:z.uuid(),libraryId,revision:id}).openapi('LibraryReceipt');
export const saveLibrarySchema=z.strictObject({
 scope:libraryScope,...fields,archived:z.literal(true).optional(),catalog:z.literal(true).optional(),reindex:z.literal(true).optional(),expectedRevision:count,...graph,privateAction:z.enum(['rename','graph','archive']).optional(),
}).refine(v=>v.scope==='official'?!v.privateAction&&(!v.reindex||v.catalog&&v.expectedRevision>0&&!v.archived)&&(!v.archived||v.expectedRevision>0&&!v.enabled&&v.visibility==='internal'&&
  !v.entries.length&&!v.entities.length&&!v.relations.length):!v.archived&&!v.catalog&&!v.reindex&&v.entries.every(e=>!e.file&&!e.indexLimited)&&v.visibility==='internal'&&
  (!v.privateAction?v.enabled:v.expectedRevision>0&&v.enabled===(v.privateAction!=='archive'))).openapi('SaveLibrary');
export const restoreLibrarySchema=z.strictObject({expectedRevision:id,revision:id}).openapi('RestoreLibrary');

export type LibraryScope=z.infer<typeof libraryScope>;
export type LibrarySummary=z.infer<typeof summary>;
export type LibraryList=z.infer<typeof libraryListSchema>;
export type LibraryGraph=z.infer<typeof libraryGraphSchema>;
export function libraryTag(graph:LibraryGraph){
 return 'W/"library-'+graph.libraryId+'-'+graph.model.revision+'-'+(graph.canEdit?'edit':'read')+'"';
}
export type LibraryFields=Pick<LibraryGraph,keyof typeof fields>;
export type LibraryVersions=z.infer<typeof libraryVersionsSchema>;
export type LibraryReceipt=z.infer<typeof libraryReceiptSchema>;
export type SaveLibrary=z.infer<typeof saveLibrarySchema>;
export type LibraryCommand=
 | {kind:'create';body:SaveLibrary}
 | {kind:'save';libraryId:string;body:SaveLibrary}
 | {kind:'restore';libraryId:string;body:z.infer<typeof restoreLibrarySchema>};
