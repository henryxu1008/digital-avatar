import {z} from '@hono/zod-openapi';

const positive=z.number().int().positive().safe();
export const teacherTaskMode=z.enum(['备课','出题','批阅','答疑']);
export const teacherTaskPrepStage=z.enum(['review','supplement','guide']);
export const teacherTaskPrepRef=z.strictObject({
 id:z.uuid(),modelId:positive,revision:positive,digest:z.string().regex(/^[a-f0-9]{64}$/),phase:z.enum(['review','lesson'])
});
export type TeacherTaskPrepRef=z.infer<typeof teacherTaskPrepRef>;
export type TeacherTaskPrepStage=z.infer<typeof teacherTaskPrepStage>;
const source=z.strictObject({edition:z.string().min(1).max(160),revision:positive,fileId:z.uuid()});
export const teacherTaskInput=z.strictObject({
 mode:teacherTaskMode,modelId:positive,revision:positive,digest:z.string().regex(/^[a-f0-9]{64}$/),businessDigest:z.string().regex(/^[a-f0-9]{64}$/),
 sources:z.array(source).min(1).max(16).refine(rows=>new Set(rows.map(s=>s.edition)).size===rows.length),
 prepStage:teacherTaskPrepStage.optional(),prepRef:teacherTaskPrepRef.optional(),
 qa:z.strictObject({ids:z.array(z.uuid()).min(1).max(1000).refine(ids=>new Set(ids).size===ids.length),question:z.string().trim().min(1).max(300)}).optional(),
});
export const teacherTaskRow=teacherTaskInput.omit({qa:true,prepRef:true}).extend({id:z.uuid(),createdAt:z.iso.datetime(),expired:z.boolean(),businessDigest:teacherTaskInput.shape.businessDigest.optional()});
export const teacherTaskList=z.strictObject({items:z.array(teacherTaskRow)});
export type TeacherTaskInput=z.infer<typeof teacherTaskInput>;
export type TeacherTask=z.infer<typeof teacherTaskRow>;

// A formal school request has only its approved question and exact excerpts.
// Unknown properties, hidden history, and prompt-bearing extra fields fail.
export const teacherTaskModelInput=z.strictObject({
 question:z.string().min(1),mode:teacherTaskMode,
 prepStage:teacherTaskPrepStage.optional(),prepRef:teacherTaskPrepRef.optional(),
 coverageScope:z.strictObject({fileCount:positive,sectionCount:positive,totalChunks:positive,sentChunks:positive,exhaustive:z.boolean()}).optional(),
 sources:z.array(z.strictObject({id:z.string(),material:z.string().min(1).max(250),section:z.string().max(150),text:z.string().min(1).max(800)})).min(1).max(16),
});

export const teacherTaskScene={备课:'课前预习',出题:'考前冲刺',批阅:'作业辅导',答疑:'课堂答疑'} as const;
type ModelInput=z.infer<typeof teacherTaskModelInput>;
export function teacherTaskTransportInput(input:ModelInput){
 return {question:input.question,mode:input.mode,
  ...(input.coverageScope?{coverageScope:input.coverageScope}:{}),
  sources:input.sources.map((s,i)=>({id:input.coverageScope?i+1:'D'+(i+1),material:s.material,section:'片段'+(i+1),text:s.text}))};
}
export async function teacherTaskBusinessDigest(courseId:number,modelId:number,revision:number,sources:TeacherTaskInput['sources'],input:ModelInput,qaIds?:string[]){
 const parsed=teacherTaskModelInput.parse(input),projection=teacherTaskTransportInput(parsed);
 const body=JSON.stringify([courseId,modelId,revision,sources.map(s=>[s.edition,s.revision,s.fileId]),projection,qaIds?[...qaIds].sort():null,...(parsed.prepStage||parsed.prepRef?[parsed.prepStage??null,parsed.prepRef??null]:[])]);
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),v=>v.toString(16).padStart(2,'0')).join('');
}
