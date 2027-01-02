import {z} from 'zod';
export const noticeUploadPath='/workspace-announcements/uploads';
export const noticeFileLimit=10*1024*1024;
export const noticeTypes:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime'};
export function noticeMime(name:string){return noticeTypes[name.split('.').pop()?.toLowerCase()??'']??''}
export const noticeFile=z.strictObject({id:z.uuid(),name:z.string().min(1).max(200),size:z.int().positive().max(noticeFileLimit),sha256:z.string().regex(/^[a-f0-9]{64}$/),kind:z.enum(['image','audio','video'])})
 .refine(m=>noticeMime(m.name).split('/')[0]===m.kind);
export type NoticeFile=z.infer<typeof noticeFile>;
