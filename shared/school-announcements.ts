import {noticeFile} from './school-notice-media.ts';
import {z} from 'zod';
export const noticesPath='/workspace-announcements';
const audience=z.enum(['全部','教师端','学生端']),state=z.enum(['草稿','已发布','已停用','删除']);
export const publication=z.strictObject({id:z.uuid(),expectedVersion:z.int().min(0).max(2147483646),
 title:z.string().trim().min(1).max(100),content:z.string().trim().max(5000),audience,status:state,attachmentIds:z.array(z.uuid()).max(3).refine(ids=>new Set(ids).size===ids.length).optional()})
 .refine(x=>x.status!=='已发布'||!!x.content);
export const markReadInput=z.strictObject({items:z.array(z.strictObject({id:z.uuid(),version:z.int().positive()})).min(1).max(100)});
export const noticeRow=z.object({id:z.uuid(),version:z.int().positive(),title:z.string(),content:z.string(),audience,
 status:z.enum(['草稿','已发布','已停用']),updatedAt:z.string(),read:z.boolean(),media:z.array(noticeFile).max(3).optional()});
export const pageInput=z.object({page:z.coerce.number().int().min(1).max(100000).default(1)});
export const noticePage=z.object({items:z.array(noticeRow).max(100),total:z.int().nonnegative(),unread:z.int().nonnegative(),page:z.int().positive()});
export const publicationReceipt=z.object({id:z.uuid(),version:z.int().positive()});
export const readReceipt=z.object({count:z.int().nonnegative()});
export type SchoolNotice=z.infer<typeof noticeRow>;
export type PublishInput=z.infer<typeof publication>;
export type MarkNotices=z.infer<typeof markReadInput>;
