import {count,id,text,key,entity,relations,versionPage,graphList,graphLimitMessages,withinBindingLimit} from './graph-schemas.ts';
import {z} from '@hono/zod-openapi';
import {publicationSchema} from './graph-review.ts';

export const graphPath=(courseId:number)=>'/courses/'+courseId+'/knowledge-graph';
const quiz=z.strictObject({point:text.min(1).max(512),questionIds:graphList(key,'bindings').min(1)});
// Only references to published practice questions may cross this boundary.
// No local-store metadata, answer keys, keywords or actor IDs in a write.
const contents={
 entities:graphList(z.strictObject({
  ...entity,quiz:quiz.optional(),
 }),'entities').refine(withinBindingLimit,graphLimitMessages.bindings),
 relations,
};
const note=text.trim().max(500);
const decision=z.enum(['approve','reject','withdraw']);
const materialsDigest=z.string().regex(/^[a-f0-9]{64}$/).optional();
const materialEvidence=z.array(z.strictObject({
 material:text.max(250),resourceId:key,version:id,matched:count,total:id
}).refine(row=>row.matched<=row.total)).max(1000).optional();
const revisionAction=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('propose'),data:publicationSchema,note,materialsDigest}),
 z.strictObject({action:z.literal('approve'),id:z.uuid(),note}),
 z.strictObject({action:z.literal('reject'),id:z.uuid(),note:note.min(1)}),
 z.strictObject({action:z.literal('withdraw'),id:z.uuid(),note})
]);
export const saveGraphSchema=z.strictObject({
 expectedRevision:count,...contents,
 questionVersions:graphList(z.strictObject({id:key,version:id}),'bindings').optional(),
 studio:revisionAction.optional(),
}).openapi('SaveCourseGraph');
export const restoreGraphSchema=z.strictObject({expectedRevision:id,revision:id}).openapi('RestoreCourseGraph');
export const courseGraphSchema=z.strictObject({
 courseId:id,canEdit:z.boolean(),model:z.strictObject({revision:count,...contents}),
 questions:z.array(z.strictObject({id:key,version:id,point:text.max(512),material:text.max(512).optional()})),
 materials:z.array(text.max(512)),
 materialsDigest,materialEvidence,
 studio:publicationSchema.optional(),
 exclusions:z.array(z.tuple([id,id,z.enum(['infer','related','same'])])).max(5000).optional(),
 pending:z.strictObject({id:z.uuid(),author:text,mine:z.boolean(),createdAt:z.iso.datetime({offset:true}),
  note,data:publicationSchema,materialEvidence,model:z.strictObject({revision:count,...contents})}).optional(),
 decisions:z.array(z.strictObject({id:z.uuid(),author:text,reviewer:text,action:decision,
  note,createdAt:z.iso.datetime({offset:true})})).max(10).optional(),
}).openapi('CourseGraph');
export const graphVersionsSchema=z.strictObject({
 courseId:id,...versionPage,
}).openapi('CourseGraphVersions');

export type CourseGraph=z.infer<typeof courseGraphSchema>;
export type GraphVersions=z.infer<typeof graphVersionsSchema>;
export type GraphCommand=
 | {kind:'graph';courseId:number;body:z.infer<typeof saveGraphSchema>}
 | {kind:'restoreGraph';courseId:number;body:z.infer<typeof restoreGraphSchema>};

declare module './teaching-api.ts' {
 interface TeachingCommandModules {knowledge:GraphCommand}
}
