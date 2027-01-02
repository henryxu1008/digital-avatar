import {z} from '@hono/zod-openapi';
import {count,id,text} from './graph-schemas.ts';
import {resourcePinSchema} from './resource-api.ts';
import {fragmentSchema} from './resource-search.ts';

// Inputs carry references and per-operation consent only. The server resolves
// every version, including the avatar's mount list, for every reader.
export const agentInputSchema=z.strictObject({
 avatar:z.strictObject({avatarId:z.uuid(),avatarRevision:id,mountRevision:count}).optional(),
 officialAvatar:resourcePinSchema.optional(),
 resources:z.array(resourcePinSchema).max(100).refine(items=>new Set(items.map(i=>i.resourceId)).size===items.length).optional(),
 memory:z.boolean().optional(),
 voice:resourcePinSchema.optional(),
}).refine(input=>!(input.avatar&&input.officialAvatar),'请选择一个分身。').openapi('AgentInput');

// Only the ordinary conversation worker enforces the strict, no-dispatch
// outcome. Never admit this mode in Studio or generic agent tool inputs.
export const conversationAgentInputSchema=agentInputSchema.safeExtend({knowledgeOnly:z.literal(true).optional()})
 .refine(input=>!input.knowledgeOnly||!!input.avatar&&Object.keys(input).every(k=>k==='avatar'||k==='knowledgeOnly'),'仅知识模式只能使用当前私人分身的挂载。')
 .openapi('ConversationAgentInput');
export type ConversationAgentInput=z.infer<typeof conversationAgentInputSchema>;

export const agentCitationSchema=fragmentSchema.extend({
 ...resourcePinSchema.shape,title:text.max(300),
}).openapi('AgentCitation');
export const agentVoiceSchema=resourcePinSchema.extend({alias:text.trim().min(1).max(128)}).openapi('AgentVoice');
export const agentEventSchema=z.strictObject({
 kind:z.enum(['tool','delegate']),step:id,tool:text.min(1).max(80),phase:z.enum(['start','done']),
 resourceId:z.uuid().optional(),revision:id.optional(),
}).openapi('AgentEvent');
export type AgentInput=z.infer<typeof agentInputSchema>;
export type AgentCitation=z.infer<typeof agentCitationSchema>;
export type AgentVoice=z.infer<typeof agentVoiceSchema>;
export type AgentEvent=z.infer<typeof agentEventSchema>;
export type AgentContext={context:string;citations:AgentCitation[];voice?:AgentVoice;steps:number};
