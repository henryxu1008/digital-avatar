import type {Store} from './identity.ts';
import type {PlatformService} from './platform-services.ts';
import {configuredModel} from './model-connection.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {platformSkills} from './platform-skills.ts';
import {officialMcpIssue,officialAgentLinksIssue} from './official-capabilities.ts';
import {contentBlocked} from './content-safety.ts';
import {validTokenRate} from './service-policy.ts';
import {hasPricedModels,validModelPointRates} from './model-point-pricing.ts';

/** A published listing can become unavailable when its dependencies change. */
export function officialAvatarUnavailableReason(s:Store,p:PlatformService):string|undefined{
 if(!p.published)return '尚未发布';
 const a=s.platformAgents?.find(x=>x.id===p.agentId);
 if(!a&&p.agentId.startsWith('platform-agent-'))return '关联官方分身配置已丢失';
 if(a){
  if(!a.name.trim()||!a.intro.trim()||!a.prompt.trim())return '关联分身缺少名称、用途或任务指引';
  const model=s.models.find(m=>m.id===a.modelId&&m.enabled&&(s.school?validModelPointRates(m.pointRates):configuredModel(m)));
  if(!model)return '关联模型已停用或接入配置失效';
  if(officialKnowledgeIssue(s,a.knowledgeIds||[],true))return '关联知识库已停用、限制公开或未通过安全规则';
  if(officialMcpIssue(s,a.mcpTools))return '关联 MCP 工具已停用或授权失效';
  if(officialAgentLinksIssue(s,a.childAgentIds,a.id))return '关联官方智能体已失效或存在循环';
  if(a.skillIds.some(id=>!platformSkills(s).some(k=>k.id===id&&k.enabled)))return '关联技能已停用或删除';
  if(p.pricingMode==='model'&&!validModelPointRates(model.pointRates))return '关联模型尚未配置积分费率';
 }
 if(p.pricingMode==='model'&&!a&&!hasPricedModels(s)||p.pricingMode!=='model'&&(!validTokenRate(p.inputRate)||!validTokenRate(p.outputRate)))return '计费费率不可用';
 if(contentBlocked(s,[p.name,p.description,a?.prompt||'',...Object.values(a?.personality||{})].join(' '),'公开发布'))return '内容未通过公开安全规则';
}
