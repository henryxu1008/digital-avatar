// Shared by the local migration preview and the server. Keep the preview
// independent of teaching routes and their OpenAPI runtime.
import {z} from 'zod';

const text=z.string().refine(v=>!/[\u0000\ud800-\udfff]/u.test(v));
const personality=text.max(1000);
export const avatarDraftFieldsSchema=z.strictObject({
 name:text.max(60),intro:text.max(300),
 identity:personality,style:personality,values:personality,boundaries:personality,
});
const draft=avatarDraftFieldsSchema.shape;
export const avatarFieldsSchema=avatarDraftFieldsSchema.extend({
 name:draft.name.trim().min(1),intro:draft.intro.trim(),
 identity:personality.trim(),style:personality.trim(),values:personality.trim(),boundaries:personality.trim(),
});
// This source is scoped to the importing school, account and role. It
// never authorizes access to another project or its attachments.
export const avatarSourceSchema=z.strictObject({space:z.string().regex(/^[a-f0-9]{64}$/),legacyId:z.int().positive()});
export type AvatarFields=z.infer<typeof avatarFieldsSchema>;
export type AvatarSource=z.infer<typeof avatarSourceSchema>;
