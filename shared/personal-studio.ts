import {z} from '@hono/zod-openapi';

export const personalStudioPath='/personal-studio';
// A personal job belongs to the authenticated teacher or student, never to a course or another role.
export const isPersonalStudioRole=(role:string)=>role==='学生端'||role==='教师端';
export const personalKind=z.enum(['自测题','记忆闪卡','思维导图','课件PPT','知识信息图','知识卡片与学习笔记']);
export const personalSpec=z.strictObject({kind:personalKind,content:z.string().regex(/^[^\u0000\ud800-\udfff]*$/u).trim().min(4).max(12000),count:z.int().min(1).max(20),quizType:z.enum(['单选题','多选题','判断题']).optional()})
 .refine(s=>s.kind==='自测题'?!!s.quizType:!s.quizType&&(s.kind==='记忆闪卡'||s.count===1));
export const personalCommand=z.strictObject({spec:personalSpec,modelId:z.int().positive(),revision:z.int().positive()});
export const personalCard=z.object({heading:z.string(),text:z.string(),source:z.literal('个人输入'),label:z.literal('个人提供内容'),evidence:z.string().optional(),parent:z.int().nullable().optional()});
export const personalOutput=z.object({kind:personalKind,focus:z.string(),cards:z.array(personalCard).min(1),quiz:z.array(z.object({
 type:z.enum(['单选题','多选题','判断题']),question:z.string(),options:z.array(z.string()),answer:z.string(),correctAnswers:z.array(z.string()),explanation:z.string(),evidence:z.string(),source:z.literal('个人输入'),label:z.literal('个人提供内容')
})).optional()});
export const personalSummary=z.object({id:z.uuid(),kind:personalKind,title:z.string(),status:z.enum(['queued','running','uncertain','failed','completed','revoked']),createdAt:z.iso.datetime(),points:z.number().nonnegative().nullable()});
export const personalList=z.object({items:z.array(personalSummary),hasMore:z.boolean()});
export const personalDetail=personalSummary.extend({output:personalOutput.optional()});
export type PersonalSpec=z.infer<typeof personalSpec>;
export type PersonalCommand=z.infer<typeof personalCommand>;
