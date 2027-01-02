import {noticeTypes,noticeFileLimit} from './school-notice-media.ts';
import {z} from '@hono/zod-openapi';

export const resourceFilesPath='/resource-files';
// Storage format v1. Future changes to the teaching JSON limit must not
// reinterpret the offsets of existing originals and in-flight uploads.
export const filePartBytes=4*1024*1024;
export const maxFileBytes=500_000_000;
const knowledge=['pdf','docx','pptx','xlsx','md','txt','csv','json','mp4','vtt','srt','doc','ppt'];
const avatar=['jpg','jpeg','png','webp','mp3','wav'];
export const fileExtensions={
 knowledge,avatar,announcement:Object.keys(noticeTypes),skill:['zip','md'],
 workspace:[...knowledge,...avatar,'zip','py','js','mjs','ts','tsx','jsx','css','html','ipynb','xml','yaml','yml','sql','r','log'],
};
export const filePurposeSchema=z.enum(['knowledge','skill','workspace','avatar','announcement']);
export const fileDigestSchema=z.string().regex(/^[a-f0-9]{64}$/);
export const fileInitSchema=z.strictObject({
 name:z.string().trim().min(1).max(255).refine(name=>!/[/\\:\u0000-\u001f\u007f\ud800-\udfff]/u.test(name)&&name.lastIndexOf('.')>0),
 size:z.int().positive().max(maxFileBytes),
 sha256:fileDigestSchema,
 purpose:filePurposeSchema,
}).refine(v=>v.purpose!=='announcement'||(v.size<=noticeFileLimit&&v.name.length<=200)).refine(v=>fileExtensions[v.purpose].includes(v.name.slice(v.name.lastIndexOf('.')+1).toLowerCase()));
export const fileInfoSchema=fileInitSchema.safeExtend({fileId:z.uuid()}).openapi('ResourceFile');
export const resourceFileInfoSchema=fileInfoSchema;
export const fileStatusSchema=fileInfoSchema.safeExtend({
 partBytes:z.int().positive(),
 received:z.array(z.int().nonnegative()),
 status:z.enum(['uploading','ready','cancelled','expired']),
}).openapi('ResourceFileStatus');
export type FilePurpose=z.infer<typeof filePurposeSchema>;
export type FileInit=z.infer<typeof fileInitSchema>;
export type FileInfo=z.infer<typeof fileInfoSchema>;
export type FileStatus=z.infer<typeof fileStatusSchema>;
