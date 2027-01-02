import {z} from '@hono/zod-openapi';
import {count,id,text} from './graph-schemas.ts';
import {resourcePinSchema} from './resource-api.ts';
import {fileInfoSchema} from './resource-files.ts';
import {conversationAgentInputSchema,agentVoiceSchema} from './agent-api.ts';

export const roomsPath='/conversations',tasksPath='/conversation-tasks';
const name=text.trim().min(1).max(120);
const participants=z.array(name).max(20).refine(rows=>new Set(rows).size===rows.length);
const attachments=z.array(resourcePinSchema).max(8).refine(rows=>new Set(rows.map(r=>r.resourceId)).size===rows.length);
export const createRoomSchema=z.strictObject({
 title:text.trim().min(1).max(100),courseId:id.optional(),participants,discussionId:z.uuid().optional(),
});
export const changeParticipantsSchema=z.strictObject({participants,expectedRevision:id,title:text.trim().min(1).max(100).optional(),
 exit:z.enum(['close','leave']).optional(),
 assignment:z.strictObject({accountId:name,label:text.trim().min(1).max(60)}).optional(),
}).refine(b=>!b.exit&&!b.assignment||!b.participants.length&&!b.title&&!(b.exit&&b.assignment));
export const roomPreferenceSchema=z.strictObject({
 expectedRevision:id,favorite:z.boolean().optional(),archived:z.boolean().optional(),title:text.trim().min(1).max(100).optional(),
}).refine(p=>p.favorite!==undefined||p.archived!==undefined||p.title!==undefined);
export const sendMessageSchema=z.strictObject({
 expectedRevision:id,text:text.trim().min(1).max(4000),attachments:attachments.optional(),
 generate:z.strictObject({modelId:id,revision:id,selection:conversationAgentInputSchema,avatarTest:z.literal(true).optional(),vision:z.literal(true).optional(),imageGeneration:z.literal(true).optional()}).refine(p=>!(p.vision&&p.imageGeneration)&&(!p.avatarTest||!!p.selection.knowledgeOnly&&!p.vision&&!p.imageGeneration)).optional(),
});
export const roomSchema=createRoomSchema.extend({
 conversationId:z.uuid(),ownerId:name,participants:z.array(name).min(1).max(21),isGroup:z.boolean(),
 groupCapabilityNotice:z.string().optional(),
 personalAvatarId:z.uuid().optional(),avatarTest:z.literal(true).optional(),ownerRole:z.enum(['学生端','教师端']).optional(),
 assignments:z.record(z.string(),z.string()).optional(),
 groupPreview:z.strictObject({createdAt:z.iso.datetime().optional(),count,last:z.string().optional()}).optional(),
 revision:id,updatedAt:z.iso.datetime(),favorite:z.boolean().optional(),archivedAt:z.iso.datetime().optional(),preferenceRevision:id.optional(),
}).openapi('ConversationRoom');
export const roomsSchema=z.strictObject({items:z.array(roomSchema),hasMore:z.boolean().optional()});
export const messageSchema=z.strictObject({
 seq:id,role:z.enum(['user','assistant']),authorId:name,text:z.string(),taskId:z.uuid().optional(),
 createdAt:z.iso.datetime(),attachments,image:resourcePinSchema.extend({file:fileInfoSchema}).optional(),citations:z.array(z.string()),redacted:z.boolean(),voice:agentVoiceSchema.optional(),
});
export const conversationSchema=z.strictObject({room:roomSchema,messages:z.array(messageSchema),
 discussion:z.strictObject({id:z.uuid(),question:text,answer:text.optional()}).optional(),previousBefore:id.optional(),
});
export const conversationModelsSchema=z.strictObject({items:z.array(z.strictObject({
 modelId:id,model:z.string(),revision:id,inputRate:z.string(),outputRate:z.string(),
}))});
export const conversationImageModelsSchema=z.strictObject({items:z.array(z.strictObject({
 modelId:id,model:z.string(),revision:id,imageRate:z.string(),
}))});
export type ConversationImageModels=z.infer<typeof conversationImageModelsSchema>;
export const conversationReceiptSchema=z.strictObject({
 requestId:z.uuid(),conversationId:z.uuid(),revision:id,taskId:z.uuid().optional(),
});
export const conversationTaskSchema=z.strictObject({
 taskId:z.uuid(),status:z.enum(['queued','running','uncertain','failed','completed','revoked']),
 avatarTest:z.strictObject({avatarId:z.uuid(),avatarRevision:id,mountRevision:count}).optional(),
 events:z.array(z.strictObject({seq:id,kind:z.string(),text:z.string()})),lastSeq:count,outcome:z.literal('no_knowledge').optional(),points:z.number().nonnegative().optional(),
});
export type Room=z.infer<typeof roomSchema>;
export type Rooms=z.infer<typeof roomsSchema>;
export type Message=z.infer<typeof messageSchema>;
export type Conversation=z.infer<typeof conversationSchema>;
export type CreateRoom=z.infer<typeof createRoomSchema>;
export type SendMessage=z.infer<typeof sendMessageSchema>;
export type ChangeParticipants=z.infer<typeof changeParticipantsSchema>;
export type RoomPreference=z.infer<typeof roomPreferenceSchema>;
export type ConversationCommandBody=Record<string,never>|import('./personal-studio.ts').PersonalCommand|CreateRoom|SendMessage|ChangeParticipants|RoomPreference;
export type ConversationReceipt=z.infer<typeof conversationReceiptSchema>;
export type ConversationTask=z.infer<typeof conversationTaskSchema>;
export type ConversationModels=z.infer<typeof conversationModelsSchema>;
