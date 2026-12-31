import {z} from '@hono/zod-openapi';

const positive=z.number().int().positive().safe();
export const teacherTaskMode=z.enum(['备课','出题','批阅','答疑']);
const source=z.strictObject({edition:z.string().min(1).max(160),revision:positive,fileId:z.uuid()});
export const teacherTaskInput=z.strictObject({
 mode:teacherTaskMode,modelId:positive,revision:positive,digest:z.string().regex(/^[a-f0-9]{64}$/),
 sources:z.array(source).min(1).max(16).refine(rows=>new Set(rows.map(s=>s.edition)).size===rows.length),
});
export const teacherTaskRow=teacherTaskInput.extend({id:z.uuid(),createdAt:z.iso.datetime(),expired:z.boolean()});
export const teacherTaskList=z.strictObject({items:z.array(teacherTaskRow)});
export type TeacherTaskInput=z.infer<typeof teacherTaskInput>;
export type TeacherTask=z.infer<typeof teacherTaskRow>;
