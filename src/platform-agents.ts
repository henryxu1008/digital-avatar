import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {savePlatformService} from './platform-services.ts';
import type {PlatformService} from './platform-services.ts';
import {configuredModel} from './model-connection.ts';
import {platformSkills} from './platform-skills.ts';

export type PlatformAgentConfig={id:string;name:string;intro:string;prompt:string;modelId:number;knowledge:string;skillIds:string[];welcome:string};
export type PlatformAgentInput=Omit<PlatformAgentConfig,'id'>;
export const platformSkillOptions=(s:Store)=>platformSkills(s).filter(k=>k.enabled);
export function platformAgentsFor(s:Store,presets:DiscoverAgent[]):DiscoverAgent[]{
 const ids=new Set(presets.map(a=>a.id));
 return [...presets,...(s.platformAgents||[]).filter(a=>!ids.has(a.id)).map(a=>({id:a.id,name:a.name,intro:a.intro,welcome:a.welcome,category:'平台能力',tags:[],glyph:a.name.slice(0,1),tone:'violet'}))];
}
export function savePlatformProductWithAgent(s:Store,u:User,presets:DiscoverAgent[],product:Omit<PlatformService,'id'|'version'|'published'>&{id?:string},agent:PlatformAgentInput|undefined,publish:boolean):Store{
 const actor=activeUser(s,u.id);if(!actor||!canManageAdminPage(s,actor,'商品管理'))return s;
 let next=s,draft=product;
 const existing=s.platformAgents?.find(a=>a.id===product.agentId);
 if(!agent&&publish&&existing&&(!existing.name.trim()||!existing.intro.trim()||!existing.prompt.trim()||!s.models.some(m=>m.id===existing.modelId&&m.enabled&&configuredModel(m))))return s;
 if(agent){
  if(!agent.name.trim()||agent.name.trim().length>80||publish&&(!agent.intro.trim()||!agent.prompt.trim())||agent.intro.length>500||agent.prompt.length>12000||agent.knowledge.length>20000||agent.welcome.length>500||
   (agent.modelId||publish)&&!s.models.some(m=>m.id===agent.modelId&&m.enabled&&(!publish||configuredModel(m)))||agent.skillIds.some(id=>!platformSkillOptions(s).some(k=>k.id===id)))return s;
  const config:PlatformAgentConfig={...agent,name:agent.name.trim(),intro:agent.intro.trim(),id:'platform-agent-'+crypto.randomUUID(),skillIds:[...new Set(agent.skillIds)]};
  next=audit({...s,platformAgents:[config,...(s.platformAgents||[])]},actor,'创建平台智能体 '+config.name);
  draft={...product,agentId:config.id};
 }
 const saved=savePlatformService(next,actor,platformAgentsFor(next,presets),draft,publish);
 return saved===next?s:saved;
}
