import {z} from '@hono/zod-openapi';
import {id,text} from './graph-schemas.ts';

export const fragmentLimit=512, fragmentLength=1024;
export const parseStatusSchema=z.enum(['ready','failed','ocr','media','unsupported']);
export const searchModeSchema=z.enum(['text','vector','hybrid']);
const quote={location:text.min(1).max(160),text:text.min(1).max(fragmentLength)};
// Only persisted fragments can have a model and an embedding. Clients receive
// an explicit citation projection so embeddings never become API payloads.
export const fragmentSchema=z.strictObject(quote);
export const indexedFragmentSchema=z.strictObject({
 ...quote,model:text.max(128).optional(),vector:z.array(z.int().min(-127).max(127)).length(384).optional(),
});
export const searchResultSchema=z.strictObject({
 mode:searchModeSchema,degraded:z.array(z.enum(['text','vector'])),vectorModel:text.optional(),
 items:z.array(z.strictObject({
  resourceId:z.uuid(),revision:id,title:text.max(300),...quote,score:z.number().nonnegative(),
 })),
}).openapi('ResourceSearchResult');
export type Fragment=z.infer<typeof indexedFragmentSchema>;
export type ParseStatus=z.infer<typeof parseStatusSchema>;
export type SearchMode=z.infer<typeof searchModeSchema>;
export type SearchResult=z.infer<typeof searchResultSchema>;
