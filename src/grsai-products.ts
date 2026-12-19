import type {Store,User} from './identity.ts';
import {activeUser,isFull} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {isGrsaiProvider,validGrsaiModel} from './grsai-client.ts';
import type {GrsaiRegion} from './grsai-client.ts';
import {productsFor,trainingPublishIssue} from './training-commerce.ts';
import {skillsFor} from './student-skills.ts';
import {contentBlocked} from './content-safety.ts';
import {grsaiSkillInstruction} from './grsai-skill-text.ts';

export function exportGrsaiProducts(s:Store,u:User,region:GrsaiRegion){
 const actor=activeUser(s,u.id);if(!actor||!isFull(actor)||!canManageAdminPage(s,actor,'商品管理')||!canManageAdminPage(s,actor,'API与令牌'))return;
 return (s.platformServices||[]).flatMap(p=>{
  const agent=s.platformAgents?.find(a=>a.id===p.agentId),model=s.models.find(m=>m.id===agent?.modelId&&m.enabled&&isGrsaiProvider(m.provider)&&validGrsaiModel(m.name));
  if(!p.published||!agent||!model||!agent.prompt.trim()||contentBlocked(s,p.name+' '+p.description,'公开发布'))return [];
  const prompt=[agent.prompt,agent.knowledge].filter(Boolean).join('\n\n');if(prompt.length>16000)return [];
  return [{id:p.id,name:p.name,enabled:true,region:model.connection?.region||region,model:model.name,keyEnv:'GRSAI_API_KEY',prompt,inputRate:Number(p.inputRate),outputRate:Number(p.outputRate)}];
 });
}

// Export requires an explicit owner action. Course-private products and tools
// requiring a script or network execution cannot be exported as text chats.
export function personalGrsaiProduct(s:Store,u:User,id:string,modelId:number,region:GrsaiRegion){
 const actor=activeUser(s,u.id),p=productsFor(s,u).find(x=>x.id===id);
 const model=s.models.find(m=>m.id===modelId&&m.enabled&&isGrsaiProvider(m.provider)&&validGrsaiModel(m.name));
 const skill=p&&skillsFor(s,u).find(k=>k.id===p.skillId&&k.enabled&&k.kind==='builtin');
 const avatar=p&&s.personal[u.id]?.avatars.find(a=>a.id===p.avatarId);
 if(!actor||!p||p.status!=='已发布'||!p.policy||p.policy.courseId!==undefined||!model||!skill||!avatar||trainingPublishIssue(s,actor,p,true))return;
 const prompt=[avatar.intro,avatar.style,avatar.values,avatar.boundaries,'服务说明：'+p.description,grsaiSkillInstruction(skill)].filter(Boolean).join('\n\n');
 if(prompt.length>16000||contentBlocked(s,prompt,'公开发布'))return;
 return {id:p.id,name:p.name,enabled:true,region:model.connection?.region||region,model:model.name,keyEnv:'GRSAI_API_KEY',prompt,inputRate:Number(p.policy.inputRate),outputRate:Number(p.policy.outputRate)};
}
