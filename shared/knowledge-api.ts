import {count,id,text,key,entity,relations,versionPage,graphList,graphLimitMessages,withinBindingLimit} from './graph-schemas.ts';
import {z} from '@hono/zod-openapi';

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
export const saveGraphSchema=z.strictObject({
 expectedRevision:count,...contents,
 questionVersions:graphList(z.strictObject({id:key,version:id}),'bindings').optional(),
}).openapi('SaveCourseGraph');
export const restoreGraphSchema=z.strictObject({expectedRevision:id,revision:id}).openapi('RestoreCourseGraph');
export const courseGraphSchema=z.strictObject({
 courseId:id,canEdit:z.boolean(),model:z.strictObject({revision:count,...contents}),
 questions:z.array(z.strictObject({id:key,version:id,point:text.max(512),material:text.max(512).optional()})),
 materials:z.array(text.max(512)),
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
