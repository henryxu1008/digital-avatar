import type {Model,Store,User} from './identity.ts';
import {activeUser,isFull} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {isGrsaiProvider,validGrsaiModel} from './grsai-client.ts';
import type {GrsaiRegion} from './grsai-client.ts';
import {productsFor,trainingPublishIssue} from './training-commerce.ts';
import {skillsFor} from './student-skills.ts';
import {contentBlocked} from './content-safety.ts';
import {isInstructionSkill} from './grsai-skill-text.ts';
import {productSkillInstruction} from './product-skill-snapshot.ts';
import {productPersonality,personalityInstruction} from './avatar-personality.ts';
import {effectivePointRates} from './model-point-pricing.ts';
import {retailPointRates} from './creator-pricing.ts';
import {officialAvatarUnavailableReason} from './official-avatar-readiness.ts';
import {officialSystemInstruction} from './official-system.ts';
import {platformSkills} from './platform-skills.ts';

// The external Grsai gateway supports its official endpoints only.
export function grsaiRegionForModel(model:Model,fallback:GrsaiRegion):GrsaiRegion|undefined{
 if(!isGrsaiProvider(model.provider)||!validGrsaiModel(model.name))return;
 const c=model.connection;
 if(!c)return fallback;
 if(c.kind==='grsai')return c.region||fallback;
 if(c.kind==='cloud-compatible'){
  const endpoint=c.endpoint?.replace(/\/+$/,'');
  if(endpoint==='https://grsai.dakka.com.cn/v1')return 'domestic';
  if(endpoint==='https://grsaiapi.com/v1')return 'global';
 }
}

export function exportGrsaiProducts(s:Store,u:User,region:GrsaiRegion){
 const actor=activeUser(s,u.id);if(!actor||!isFull(actor)||!canManageAdminPage(s,actor,'商品管理')||!canManageAdminPage(s,actor,'API与令牌'))return;
 return (s.platformServices||[]).flatMap(p=>{
  const agent=s.platformAgents?.find(a=>a.id===p.agentId),model=s.models.find(m=>m.id===agent?.modelId&&m.enabled&&!!grsaiRegionForModel(m,region));
  // The static gateway cannot perform per-question knowledge or reference retrieval.
  if(!p.published||officialAvatarUnavailableReason(s,p)||!agent||!model||!agent.prompt.trim()||
   agent.knowledgeIds?.length||platformSkills(s).some(k=>agent.skillIds.includes(k.id)&&k.skillPackage?.files.some(f=>f.path.startsWith('references/')))||
   contentBlocked(s,p.name+' '+p.description,'公开发布'))return [];
  const rates=effectivePointRates(s,{...p,freeCourseIds:[]},model.id);if(!rates)return [];
  const prompt=officialSystemInstruction(s,agent,p.description,'',agent.knowledge);
  if(prompt.length>16000||contentBlocked(s,prompt,'公开发布'))return [];
  return [{id:p.id,name:p.name,enabled:true,region:grsaiRegionForModel(model,region)!,model:model.name,keyEnv:'GRSAI_API_KEY',prompt,inputRate:Number(rates.inputRate),outputRate:Number(rates.outputRate)}];
 });
}

// Export requires an explicit owner action. Course-private products and tools
// requiring a script or network execution cannot be exported as text chats.
export function personalGrsaiProduct(s:Store,u:User,id:string,modelId:number,region:GrsaiRegion){
 const actor=activeUser(s,u.id),p=productsFor(s,u).find(x=>x.id===id);
 const model=s.models.find(m=>m.id===modelId&&m.enabled&&!!grsaiRegionForModel(m,region));
 const skill=p&&skillsFor(s,u).find(k=>k.id===p.skillId&&k.enabled&&isInstructionSkill(k));
 const avatar=p&&s.personal[u.id]?.avatars.find(a=>a.id===p.avatarId);
 if(!actor||!p||p.status!=='已发布'||!p.policy||p.policy.courseId!==undefined||!model||!skill||!avatar||trainingPublishIssue(s,actor,p,true))return;
 const baseRates=effectivePointRates(s,p.policy,model.id);if(!baseRates)return;
 const rates=retailPointRates(p.policy,baseRates);
 if(Number(rates.inputRate)>9999||Number(rates.outputRate)>9999)return;
 const prompt=[personalityInstruction(productPersonality(s,u.id,p)),'服务说明：'+p.description,productSkillInstruction(p,skill)].filter(Boolean).join('\n\n');
 if(prompt.length>16000||contentBlocked(s,prompt,'公开发布'))return;
 return {id:p.id,name:p.name,enabled:true,region:grsaiRegionForModel(model,region)!,model:model.name,keyEnv:'GRSAI_API_KEY',prompt,inputRate:Number(rates.inputRate),outputRate:Number(rates.outputRate)};
}
