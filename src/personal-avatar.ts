import {productReference} from './directory-state.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {contentBlocked} from './content-safety.ts';
import {isPersonalUser} from './personal-access.ts';
import type {Avatar,Store,User} from './identity.ts';
import {activeUser,emptyPersonal,audit} from './identity.ts';
import type {AvatarKnowledgeGraph} from './avatar-knowledge-graph.ts';
import {defaultSoul,personalitySnapshot} from './avatar-personality.ts';
export {defaultSoul} from './avatar-personality.ts';
import {knowledgeFor,searchKnowledge,knowledgeSegments,recordKnowledgeHits} from './personal-knowledge.ts';
import {officialKnowledgeIssue,officialKnowledgeMatch} from './official-knowledge.ts';
import {recallMemory,memorySettings,setAvatarMemoryEnabled,avatarMemoryEnabled,memorySession} from './avatar-memory.ts';
import {skillsFor,bindSkill,hasAvatarCallCycle} from './student-skills.ts';
import {saveAvatarMcp} from './platform-mcp.ts';
import type {McpRef} from './platform-mcp.ts';
export type AvatarShare={id:string;avatarId:number;expiresAt:string;limit:number;permission:'浏览'|'浏览与对话';visitors:string[];createdAt:string;revokedAt?:string};
export function avatarShareStatus(t:AvatarShare,now=Date.now()):'已撤销'|'已过期'|'名额已满'|'有效'{const expiry=Date.parse(t.expiresAt);return t.revokedAt?'已撤销':!Number.isFinite(expiry)||expiry<=now?'已过期':t.visitors.length>=t.limit?'名额已满':'有效'}
export const avatarVisibilityOptions=[
 {value:'仅自己',label:'仅自己可用',description:'仅本人可发现和使用，原有分享链接将失效。'},
 {value:'授权访问',label:'授权用户可用',description:'不展示在资源广场；已登录用户凭有效分享链接访问，可设置有效期、人数及权限。'},
 {value:'公开',label:'历史公开主页',description:'其他用户可以发现分身及查看公开主页；不公开个人知识库、人格配置或记忆。'}
] as const;
export function avatarVisibilityLabel(value:string){return avatarVisibilityOptions.find(x=>x.value===value)?.label||'仅自己可用'}
export function avatarVisibilityDescription(value:string){return avatarVisibilityOptions.find(x=>x.value===value)?.description||avatarVisibilityOptions[0].description}
// The outward-facing profile is an explicit projection, never a full personal avatar.
export function publicAvatarFields(a:Avatar){return {id:a.id,name:a.name,intro:a.intro,...(a.image?{image:a.image}:{}),consultation:a.visibility==='公开'&&a.consultation===true}}
export function canUsePrivateAvatarContext(s:Store,visitor:User,ownerId:string,id:number){const v=activeUser(s,visitor.id),o=activeUser(s,ownerId);return !!v&&!!o&&v.id===o.id&&!!ownAvatar(s,o,id)}
export const validAvatarImage=(v:string|undefined)=>!v||v.length<=700000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
const owner=(s:Store,u:User)=>{const a=activeUser(s,u.id);return isPersonalUser(a)?a:undefined};
export function ownAvatar(s:Store,u:User,id:number){const a=owner(s,u);return a?s.personal[a.id]?.avatars.find(x=>x.id===id):undefined}
export function saveAvatarKnowledgeGraph(s:Store,u:User,id:number,graph:AvatarKnowledgeGraph|undefined){
 const actor=activeUser(s,u.id),avatar=ownAvatar(s,u,id),personal=s.personal[u.id];
 if(!actor||!avatar||!personal||graph&&(!graph.nodes.length||graph.nodes.some(node=>!node.label.trim())||graph.edges.some(edge=>!edge.label.trim()||!graph.nodes.some(node=>node.id===edge.from)||!graph.nodes.some(node=>node.id===edge.to))))return s;
 const next={...s,personal:{...s.personal,[u.id]:{...personal,avatars:personal.avatars.map(item=>item.id===id?{...item,knowledgeGraph:graph}:item)}}};
 return audit(next,actor,graph?'更新分身知识图谱 · '+avatar.name:'删除分身知识图谱 · '+avatar.name);
}
export function saveAvatarProfile(s:Store,u:User,input:{id?:number;name:string;intro:string;visibility:string;image?:string;consultation?:boolean}):Store{
 const actor=owner(s,u);if(!actor)return s;const p=s.personal[actor.id]||emptyPersonal(),old=input.id!==undefined?ownAvatar(s,u,input.id):undefined;
 if(input.visibility==='公开'&&old?.visibility!=='公开'||!old&&input.visibility!=='仅自己')return s;
 const name=input.name.trim(),intro=input.intro.trim();if(input.id!==undefined&&!old||!name||name.length>60||intro.length>300||!validAvatarImage(input.image)||!['仅自己','授权访问','公开'].includes(input.visibility))return s;
 if(input.visibility==='公开'&&contentBlocked(s,name+' '+intro,'公开发布'))return s;
 const id=old?.id||Math.max(Date.now(),...p.avatars.map(a=>a.id+1));
 const item:Avatar={...defaultSoul,...old,id,name,intro,visibility:input.visibility,image:input.image||undefined,consultation:input.visibility==='公开'&&!!(input.consultation??old?.consultation),createdAt:old?.createdAt||new Date().toISOString()};
 const settings=p.memorySettings||{enabled:false,disabledAvatarIds:[]};
 return {...s,personal:{...s.personal,[actor.id]:{...p,avatars:old?p.avatars.map(a=>a.id===id?item:a):[...p.avatars,item],memorySettings:old?settings:{...settings,disabledAvatarIds:[...new Set([...settings.disabledAvatarIds,id])]},avatarShares:input.visibility==='仅自己'?(p.avatarShares||[]).map(t=>t.avatarId===id&&!t.revokedAt?{...t,revokedAt:new Date().toISOString()}:t):p.avatarShares}}};
}
export function setAvatarConsultation(s:Store,u:User,id:number,enabled:boolean):Store{
 const a=ownAvatar(s,u,id),p=s.personal[u.id];if(!a||!p||enabled&&a.visibility!=='公开'||!!a.consultation===enabled)return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,avatars:p.avatars.map(x=>x.id===id?{...x,consultation:enabled}:x)}}};
}
export function saveSoul(s:Store,u:User,id:number,input:typeof defaultSoul):Store{
 const p=s.personal[u.id],a=ownAvatar(s,u,id);if(!p||!a||Object.keys(defaultSoul).some(k=>typeof input[k as keyof typeof defaultSoul]!=='string'||!input[k as keyof typeof defaultSoul].trim()||input[k as keyof typeof defaultSoul].length>1000))return s;
 const soul=Object.fromEntries(Object.keys(defaultSoul).map(k=>[k,input[k as keyof typeof defaultSoul].trim()]));
 const previous=personalitySnapshot(a);
 const trainingProducts=p.trainingProducts?.map(product=>product.avatarId===id&&!product.personality&&['待审核','已发布'].includes(product.status)?{...product,personality:previous}:product);
 return {...s,personal:{...s.personal,[u.id]:{...p,trainingProducts,avatars:p.avatars.map(x=>x.id===id?{...x,...soul}:x)}}};
}
export function mountedKnowledge(s:Store,u:User,id:number){const a=ownAvatar(s,u,id);return a?knowledgeFor(s,u).filter(k=>a.knowledgeIds===undefined?k.avatarId===id:a.knowledgeIds.includes(k.id)):[]}
export function saveAvatarCapabilities(s:Store,u:User,id:number,knowledgeIds:string[],childAgentIds:number[]):Store{
 const a=ownAvatar(s,u,id),p=s.personal[u.id];if(!a||!p||knowledgeIds.some(k=>!knowledgeFor(s,u).some(x=>x.id===k))||childAgentIds.some(k=>k===id||!p.avatars.some(x=>x.id===k)))return s;
 const next={...p,avatars:p.avatars.map(x=>x.id===id?{...x,knowledgeIds:[...new Set(knowledgeIds)],childAgentIds:[...new Set(childAgentIds)]}:x)};if(hasAvatarCallCycle(next))return s;
 return {...s,personal:{...s.personal,[u.id]:next}};
}
export function saveAllAvatarCapabilities(s:Store,u:User,id:number,knowledgeIds:string[],childAgentIds:number[],skillIds:string[],memory:boolean,officialIds:string[]=s.personal[u.id]?.avatars.find(a=>a.id===id)?.officialKnowledgeIds||[],mcpRefs?:McpRef[]):Store{
 const skills=skillsFor(s,u),a=ownAvatar(s,u,id);
 if(!a||officialKnowledgeIssue(s,officialIds,true)||skillIds.some(k=>!skills.some(x=>x.id===k&&x.enabled&&!(x.kind==='agent'&&(Number(x.config)===id||!s.personal[u.id]?.avatars.some(a=>a.id===Number(x.config)))))))return s;
 let next=s;for(const k of skills){if(k.enabled&&k.avatarIds.includes(id)&&!skillIds.includes(k.id)){const changed=bindSkill(next,u,k.id,id,false);if(changed===next)return s;next=changed}}
 const configured=saveAvatarCapabilities(next,u,id,knowledgeIds,childAgentIds);if(configured===next)return s;next=configured;
 for(const k of skills){if(k.enabled&&skillIds.includes(k.id)&&!k.avatarIds.includes(id)){const changed=bindSkill(next,u,k.id,id,true);if(changed===next)return s;next=changed}}
 next={...next,personal:{...next.personal,[u.id]:{...next.personal[u.id],avatars:next.personal[u.id].avatars.map(x=>x.id===id?{...x,officialKnowledgeIds:officialIds}:x)}}};
 if(mcpRefs){const updated=saveAvatarMcp(next,u,id,mcpRefs);if(updated===next)return s;next=updated}
 return avatarMemoryEnabled(next,u,id)===memory?next:setAvatarMemoryEnabled(next,u,id,memory);
}
export function avatarShares(s:Store,u:User,id:number){return ownAvatar(s,u,id)?(s.personal[u.id]?.avatarShares||[]).filter(t=>t.avatarId===id):[]}
export function createAvatarShare(s:Store,u:User,id:number,input:{expiresAt:string;limit:number;permission:AvatarShare['permission']}):Store{
 const a=ownAvatar(s,u,id),p=s.personal[u.id];if(!a||!p||avatarBlocked(s,u.id,id)||!['授权访问','公开'].includes(a.visibility)||!Number.isInteger(input.limit)||input.limit<1||input.limit>1000||!Number.isFinite(Date.parse(input.expiresAt))||Date.parse(input.expiresAt)<=Date.now()||!['浏览','浏览与对话'].includes(input.permission))return s;
 const t:AvatarShare={...input,id:crypto.randomUUID(),avatarId:id,visitors:[],createdAt:new Date().toISOString()};
 return {...s,personal:{...s.personal,[u.id]:{...p,avatarShares:[t,...(p.avatarShares||[])]}}};
}
export function revokeAvatarShare(s:Store,u:User,id:number,ticket:string):Store{
 const t=avatarShares(s,u,id).find(t=>t.id===ticket&&!t.revokedAt),p=s.personal[u.id];if(!t||!p)return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,avatarShares:(p.avatarShares||[]).map(x=>x.id===ticket?{...x,revokedAt:new Date().toISOString()}:x)}}};
}
export function shareAccess(s:Store,ownerId:string,id:number,ticket:string,visitorId:string|undefined,permission:'浏览'|'对话'='浏览'){
 if(avatarBlocked(s,ownerId,id)&&visitorId!==ownerId)return undefined;
 const o=activeUser(s,ownerId),p=s.personal[ownerId],a=p?.avatars.find(x=>x.id===id),v=visitorId?activeUser(s,visitorId):undefined;
 const t=p?.avatarShares?.find(x=>x.id===ticket&&x.avatarId===id);
 if(!o||!isPersonalUser(o)||!a||!['授权访问','公开'].includes(a.visibility)||!v||!t||['已撤销','已过期'].includes(avatarShareStatus(t))||permission==='对话'&&t.permission!=='浏览与对话'||v.id!==o.id&&!t.visitors.includes(v.id)&&avatarShareStatus(t)==='名额已满')return undefined;
 return {avatar:publicAvatarFields(a),ticket:t,visitor:v};
}
export function claimAvatarShare(s:Store,ownerId:string,id:number,ticket:string,visitorId:string):Store{
 const access=shareAccess(s,ownerId,id,ticket,visitorId);if(!access||visitorId===ownerId||access.ticket.visitors.includes(visitorId))return s;
 const p=s.personal[ownerId];return {...s,personal:{...s.personal,[ownerId]:{...p,avatarShares:(p.avatarShares||[]).map(t=>t.id===ticket?{...t,visitors:[...t.visitors,visitorId]}:t)}}};
}
export function personalAvatarRemovalIssue(s:Store,u:User,id:number):string|undefined{
 const p=s.personal[u.id];if(!ownAvatar(s,u,id)||!p)return '分身不存在或无权操作。';
 if(p.avatars[0]?.id===id)return '主分身不可删除。';
 if(productReference(s,'avatar',u.id,id)||(p.trainingProducts||[]).some(x=>x.avatarId===id&&x.status!=='已下架'))return '请先在智能服务中处理关联的草稿、待审核或已发布服务。';
 if((s.personalityReviews||[]).some(r=>r.ownerId===u.id&&r.avatarId===id&&r.status==='待处理'))return '请先撤回待处理的人格复核。';
}
export function removePersonalAvatar(s:Store,u:User,id:number):Store{
 const a=ownAvatar(s,u,id),p=s.personal[u.id];if(!a||!p||p.avatars[0]?.id===id)return s;
 if(personalAvatarRemovalIssue(s,u,id))return s;
 // Preserve knowledge, skill records, memories and historical conversations. Remove only active references.
 return {...s,personal:{...s.personal,[u.id]:{...p,avatars:p.avatars.filter(a=>a.id!==id).map(a=>({...a,childAgentIds:a.childAgentIds?.filter(n=>n!==id)})),skillBindings:p.skillBindings?Object.fromEntries(Object.entries(p.skillBindings).map(([key,ids])=>[key,ids.filter(n=>n!==id)] as const).filter(([,ids])=>ids.length>0)):undefined,skills:p.skills?.map(k=>({...k,avatarIds:k.avatarIds.filter(n=>n!==id),enabled:k.kind==='agent'&&Number(k.config)===id?false:k.enabled})),avatarShares:(p.avatarShares||[]).map(t=>t.avatarId===id?{...t,revokedAt:t.revokedAt||new Date().toISOString()}:t)}}};
}
export function recordAvatarKnowledgeHits(s:Store,u:User,id:number,question:string){return mountedKnowledge(s,u,id).reduce((next,k)=>recordKnowledgeHits(next,u,k.id,question,id),s)}
export function testAvatar(s:Store,u:User,id:number,question:string,loaded?:{name:string;title:string;label:string;content:string}[]){
 const a=ownAvatar(s,u,id),q=question.trim();if(!a||!q||q.length>2000)return undefined;
 const soul={identity:a.identity||defaultSoul.identity,values:a.values||defaultSoul.values,style:a.style||defaultSoul.style,boundaries:a.boundaries||defaultSoul.boundaries};
 const bases=mountedKnowledge(s,u,id),hits=loaded??bases.flatMap(k=>searchKnowledge(s,u,k.id,q,id).map(e=>{const segment=knowledgeSegments(e).find(p=>p.text.toLowerCase().includes(q.toLowerCase()));return {name:k.name,title:e.title,label:segment?.label||'资料正文',content:(segment?.text||e.content).slice(0,500)}})).slice(0,3);
 if(!loaded)hits.push(...officialKnowledgeMatch(s,a.officialKnowledgeIds||[],q).map(h=>({name:'官方知识库',title:h.label,label:'检索片段',content:h.text.slice(0,500)})));
 const memories=recallMemory(s,u,id,q,memorySession(s,u,id)).map(m=>({title:m.title,content:m.content.slice(0,500)})).slice(0,3);
 const skills=skillsFor(s,u).filter(k=>k.enabled&&k.avatarIds.includes(id)).map(k=>k.name);
 return {soul,hits,memories,skills,childAgentIds:a.childAgentIds||[],memoryEnabled:avatarMemoryEnabled(s,u,id),answer:'【本地配置测试】'+a.name+' · '+soul.identity+'；沟通风格：'+soul.style+'。'+(hits.length?'命中资料：'+hits.map(h=>h.name+' / '+h.title+' / '+h.label+'：'+h.content).join('；'):'未命中挂载资料。')+(memories.length?' 命中授权记忆：'+memories.map(m=>m.title+'：'+m.content).join('；'):'')+' 正式模型及子智能体执行服务尚未接入。'};
}
