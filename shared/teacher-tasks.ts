import {z} from '@hono/zod-openapi';

const positive=z.number().int().positive().safe();
export const teacherTaskMode=z.enum(['备课','出题','批阅','答疑']);
const source=z.strictObject({edition:z.string().min(1).max(160),revision:positive,fileId:z.uuid()});
export const teacherTaskInput=z.strictObject({
 mode:teacherTaskMode,modelId:positive,revision:positive,digest:z.string().regex(/^[a-f0-9]{64}$/),
 sources:z.array(source).min(1).max(16).refine(rows=>new Set(rows.map(s=>s.edition)).size===rows.length),
 qa:z.strictObject({ids:z.array(z.uuid()).min(1).max(1000).refine(ids=>new Set(ids).size===ids.length),question:z.string().trim().min(1).max(300)}).optional(),
});
export const teacherTaskRow=teacherTaskInput.omit({qa:true}).extend({id:z.uuid(),createdAt:z.iso.datetime(),expired:z.boolean()});
export const teacherTaskList=z.strictObject({items:z.array(teacherTaskRow)});
export type TeacherTaskInput=z.infer<typeof teacherTaskInput>;
export type TeacherTask=z.infer<typeof teacherTaskRow>;

// A formal school request has only its approved question and exact excerpts.
// Unknown properties, hidden history, and prompt-bearing extra fields fail.
export const teacherTaskModelInput=z.strictObject({
 question:z.string().min(1),mode:teacherTaskMode,
 coverageScope:z.strictObject({fileCount:positive,sectionCount:positive,totalChunks:positive,sentChunks:positive,exhaustive:z.boolean()}).optional(),
 sources:z.array(z.strictObject({id:z.string(),material:z.string().min(1).max(250),section:z.string().max(150),text:z.string().min(1).max(800)})).min(1).max(16),
});
