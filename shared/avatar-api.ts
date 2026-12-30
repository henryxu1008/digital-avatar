import {z} from '@hono/zod-openapi';
import {count,id} from './graph-schemas.ts';
import {avatarFieldsSchema,avatarSourceSchema} from './avatar-fields.ts';
export {avatarDraftFieldsSchema,avatarFieldsSchema,avatarSourceSchema,type AvatarFields,type AvatarSource} from './avatar-fields.ts';

// readProfilePhoto limits its encoded output, including the data URI prefix,
// to 300,000 characters. Only a P2 file ID crosses the private avatar API.
export const portraitMaxBytes=224982;
export const portraitMime=(name:string)=>/^portrait\.(webp|jpeg|png)$/.test(name)?'image/'+name.slice(9):undefined;
export const avatarPath='/avatars';
export const avatarSchema=avatarFieldsSchema.extend({
 imageFileId:z.uuid().optional(),avatarId:z.uuid(),revision:id,archived:z.boolean(),primary:z.boolean(),updatedAt:z.iso.datetime({offset:true}),
}).openapi('PrivateAvatar');
export const avatarListSchema=z.strictObject({
 items:z.array(avatarSchema),page:id,pageSize:id,total:count,
}).openapi('PrivateAvatarList');
export const capabilitiesSchema=z.strictObject({
 privateAvatars:z.boolean(),role:z.enum(['学生端','教师端','管理端']),
}).openapi('TeachingCapabilities');
export const avatarReceiptSchema=z.strictObject({
 requestId:z.uuid(),avatarId:z.uuid(),revision:id,
}).openapi('AvatarReceipt');

export const createAvatarSchema=avatarFieldsSchema.extend({
 expectedRevision:z.literal(0),imageFileId:z.uuid().optional(),source:avatarSourceSchema.optional(),
}).openapi('CreatePrivateAvatar');
const expectedRevision=id.max(2147483646);
export const saveAvatarSchema=avatarFieldsSchema.extend({expectedRevision,imageFileId:z.uuid().nullable().optional()}).openapi('SavePrivateAvatar');
export const avatarStateSchema=z.strictObject({expectedRevision}).openapi('ChangeAvatarState');
export const avatarCommandSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('create'),body:createAvatarSchema}),
 z.strictObject({kind:z.literal('save'),avatarId:z.uuid(),body:saveAvatarSchema}),
 z.strictObject({kind:z.literal('archive'),avatarId:z.uuid(),body:avatarStateSchema}),
 z.strictObject({kind:z.literal('restore'),avatarId:z.uuid(),body:avatarStateSchema}),
]);

export type PrivateAvatar=z.infer<typeof avatarSchema>;
export type AvatarList=z.infer<typeof avatarListSchema>;
export type TeachingCapabilities=z.infer<typeof capabilitiesSchema>;
export type AvatarReceipt=z.infer<typeof avatarReceiptSchema>;
export type AvatarCommand=z.infer<typeof avatarCommandSchema>;
