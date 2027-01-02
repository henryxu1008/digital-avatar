import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {savePlatformService} from './platform-services.ts';
import type {PlatformService} from './platform-services.ts';
import {configuredModel} from './model-connection.ts';
import {platformSkills} from './platform-skills.ts';
import type {PersonalitySnapshot} from './avatar-personality.ts';
import {validPersonality} from './avatar-personality.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {contentBlocked} from './content-safety.ts';
import {officialAvatarUnavailableReason} from './official-avatar-readiness.ts';
import {officialMcpIssue,officialAgentLinksIssue} from './official-capabilities.ts';
import type {McpRef} from './platform-mcp.ts';

export type PlatformAgentConfig={id:string;name:string;intro:string;prompt:string;modelId:number;knowledge:string;skillIds:string[];welcome:string;personality?:PersonalitySnapshot;knowledgeIds?:string[];image?:string;voicePresetId?:string;mcpTools?:McpRef[];childAgentIds?:string[];interactionMemoryEnabled?:boolean};
export type PlatformAgentInput=Omit<PlatformAgentConfig,'id'>;
export const platformSkillOptions=(s:Store)=>platformSkills(s).filter(k=>k.enabled);
/** Save the official avatar and its market listing together, keeping listing IDs stable. */
export function saveOfficialAvatar(s:Store,u:User,presets:DiscoverAgent[],product:Omit<PlatformService,'id'|'version'|'published'>&{id?:string},input:PlatformAgentInput,publish:boolean):Store{
 const actor=activeUser(s,u.id),old=s.platformServices?.find(p=>p.id===product.id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||product.id&&!old||!input.name.trim()||input.name.length>80||input.intro.length>500||input.prompt.length>12000||input.knowledge.length>20000||input.welcome.length>500||
  input.voicePresetId!==undefined&&!/^[A-Za-z0-9_-]{1,120}$/.test(input.voicePresetId)||
  publish&&(!input.intro.trim()||!input.prompt.trim()||!validPersonality(input.personality)||contentBlocked(s,[input.name,input.intro,input.prompt,input.welcome,...Object.values(input.personality||{})].join(' '),'公开发布'))||
  input.personality&&!validPersonality(input.personality)||
  (input.modelId||publish)&&!s.models.some(m=>m.id===input.modelId&&m.enabled&&(!publish||configuredModel(m)))||
  input.skillIds.some(id=>!platformSkillOptions(s).some(k=>k.id===id))||
  officialMcpIssue(s,input.mcpTools)||officialAgentLinksIssue(s,input.childAgentIds,old?.agentId)||
  officialKnowledgeIssue(s,input.knowledgeIds||[],publish)||
  !canManageAdminPage(s,actor,'知识库治理')&&(input.knowledgeIds||[]).some(id=>s.officialKnowledge?.find(k=>k.id===id)?.visibility==='内部使用'))return s;
 const shared=old&&(s.platformServices||[]).some(p=>p.id!==old.id&&p.agentId===old.agentId);
 const id=old&&!shared?old.agentId:'platform-agent-'+crypto.randomUUID();
 const config:PlatformAgentConfig={...input,interactionMemoryEnabled:false,id,name:input.name.trim(),intro:input.intro.trim(),skillIds:[...new Set(input.skillIds)]};
 const next=audit({...s,platformAgents:[config,...(s.platformAgents||[]).filter(a=>a.id!==id)]},actor,'保存官方智能分身 '+config.name);
 const saved=savePlatformService(next,actor,platformAgentsFor(next,presets),{...product,agentId:id},publish);
 if(saved===next)return s;
 const listing=saved.platformServices?.find(p=>p.agentId===id);
 return publish&&(!listing||officialAvatarUnavailableReason(saved,listing))?s:saved;
}
export function platformAgentsFor(s:Store,presets:DiscoverAgent[]):DiscoverAgent[]{
 const ids=new Set(presets.map(a=>a.id));
 return [...presets,...(s.platformAgents||[]).filter(a=>!ids.has(a.id)).map(a=>({id:a.id,name:a.name,intro:a.intro,welcome:a.welcome,image:a.image,category:'平台能力',tags:[],glyph:a.name.slice(0,1),tone:'violet'}))];
}
export function savePlatformProductWithAgent(s:Store,u:User,presets:DiscoverAgent[],product:Omit<PlatformService,'id'|'version'|'published'>&{id?:string},agent:PlatformAgentInput|undefined,publish:boolean):Store{
 const actor=activeUser(s,u.id);if(!actor||!canManageAdminPage(s,actor,'商品管理'))return s;
 let next=s,draft=product;
 const existing=s.platformAgents?.find(a=>a.id===product.agentId);
 if(!agent&&publish&&existing&&(!existing.name.trim()||!existing.intro.trim()||!existing.prompt.trim()||!s.models.some(m=>m.id===existing.modelId&&m.enabled&&configuredModel(m))))return s;
 if(agent){
  if(!agent.name.trim()||agent.name.trim().length>80||publish&&(!agent.intro.trim()||!agent.prompt.trim())||agent.intro.length>500||agent.prompt.length>12000||agent.knowledge.length>20000||agent.welcome.length>500||
   (agent.modelId||publish)&&!s.models.some(m=>m.id===agent.modelId&&m.enabled&&(!publish||configuredModel(m)))||agent.skillIds.some(id=>!platformSkillOptions(s).some(k=>k.id===id)))return s;
  const config:PlatformAgentConfig={...agent,interactionMemoryEnabled:false,name:agent.name.trim(),intro:agent.intro.trim(),id:'platform-agent-'+crypto.randomUUID(),skillIds:[...new Set(agent.skillIds)]};
  next=audit({...s,platformAgents:[config,...(s.platformAgents||[])]},actor,'创建平台智能体 '+config.name);
  draft={...product,agentId:config.id};
 }
 const saved=savePlatformService(next,actor,platformAgentsFor(next,presets),draft,publish);
 return saved===next?s:saved;
}
