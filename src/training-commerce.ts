import {productConsulted,serviceProductUsed} from './commerce-index.ts';
import {prependLedger} from './ledger-index.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User,Ledger} from './identity.ts';
import {activeUser,nextLedgerId,isFull,audit,roundPoints,courseIds as courseIdsForDraft,learningModes,defaultSceneGuidance} from './identity.ts';
import type {LearningMode} from './identity.ts';
import {skillsFor} from './student-skills.ts';
import {spendablePoints,debitParts} from './wallet-allocation.ts';
import {isPersonalUser} from './personal-access.ts';
import {validServicePolicy,validTokenRate,enabledServiceCategories,usesModelRates,validMarkupMultiplier} from './service-policy.ts';
import {contentBlocked} from './content-safety.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import type {ServicePolicy} from './service-policy.ts';
import {personalitySnapshot,validPersonality} from './avatar-personality.ts';
import type {PersonalitySnapshot} from './avatar-personality.ts';
import {productKnowledgeIssue,productKnowledgeOptions,productMountedKnowledge} from './product-knowledge.ts';
import type {ProductKnowledgeGrant} from './product-knowledge.ts';
import {snapshotProductSkill,validProductSkillSnapshot} from './product-skill-snapshot.ts';
import {knowledgeBlocked} from './knowledge-policy.ts';
import type {ProductSkillSnapshot} from './product-skill-snapshot.ts';
export type PersonalityRevision={candidate:PersonalitySnapshot;status:'待审核'|'审核未通过';submittedAt:string;note?:string};
export type PersonalityRevisionRecord={candidate:PersonalitySnapshot;status:'已通过'|'审核未通过'|'已撤回'|'已替换';submittedAt:string;reviewedAt:string;note?:string};
export type TrainingProductStatus='草稿'|'待审核'|'审核未通过'|'已发布'|'已下架';
export type CourseAssistantSettings={welcome:string;thinking:boolean;search:boolean;guidance?:Partial<Record<LearningMode,string>>};
export type TrainingProduct={consultationEnabled?:boolean;id:string;name:string;description:string;avatarId:number;skillId:string;price:string;policy?:ServicePolicy;assistantSettings?:CourseAssistantSettings;personality?:PersonalitySnapshot;personalityRevision?:PersonalityRevision;personalityRevisionHistory?:PersonalityRevisionRecord[];skillSnapshot?:ProductSkillSnapshot;knowledgeGrants?:ProductKnowledgeGrant[];knowledgeMountSnapshot?:{id:string;name:string}[];status:TrainingProductStatus;updatedAt:string;reviewNote?:string;versions?:Omit<TrainingProduct,'versions'>[]};
export type TrainingProductInput=Omit<TrainingProduct,'id'|'status'|'updatedAt'>&{id?:string};
export type TrainingOrder={id:string;productId:string;productName:string;price:string;status:'待确认'|'待执行'|'执行中'|'已交付'|'已退款'|'异常待处理'|'已取消';createdAt:string;result?:string;taskId?:string;refundId?:string;buyerId?:string;sellerId?:string;productVersion?:string;input?:string;sourceSessionId?:string;sourceAvatarId?:number;sourceKind?:'资源广场会话'};
function productTime(previous?:string){const last=previous?Date.parse(previous):0;return new Date(Math.max(Date.now(),Number.isFinite(last)?last+1:0)).toISOString()}
function own(s:Store,u:User){const a=activeUser(s,u.id);return isPersonalUser(a)?s.personal[a.id]:undefined}
export function courseAssistantSettings(s:Store,courseId:number,product?:TrainingProductInput):CourseAssistantSettings{
 const course=s.courses.find(c=>c.id===courseId);
 return product?.assistantSettings||{welcome:course?.welcome||'你好，有什么课程问题需要协助？',thinking:course?.thinking??true,search:course?.search??false};
}
function assistantSettingsIssue(settings?:CourseAssistantSettings){
 if(settings&&(!settings.welcome.trim()||settings.welcome.length>500||typeof settings.thinking!=='boolean'||typeof settings.search!=='boolean'))return '请填写 1 至 500 字的欢迎语并检查助教设置。';
 if(settings?.guidance&&Object.entries(settings.guidance).some(([key,value])=>!learningModes.includes(key as LearningMode)||typeof value!=='string'||value.length>500))return '学习场景策略每项最多 500 字。';
}
export function courseAssistantGuidance(s:Store,courseId:number,product:TrainingProductInput,mode:LearningMode){
 return product.assistantSettings?.guidance?.[mode]?.trim()||s.courses.find(c=>c.id===courseId)?.sceneGuidance?.[mode]?.trim()||defaultSceneGuidance[mode];
}
export function productsFor(s:Store,u:User){return own(s,u)?.trainingProducts||[]}
export function validCapability(s:Store,u:User,p:Pick<TrainingProduct,'avatarId'|'skillId'>){const owner=own(s,u);return !!owner?.avatars.some(a=>a.id===p.avatarId)&&skillsFor(s,u).some(k=>k.id===p.skillId&&k.enabled&&k.avatarIds.includes(p.avatarId)&&(k.kind!=='agent'||owner.avatars.some(a=>String(a.id)===k.config)))}
export function trainingPublishIssue(s:Store,u:User,p:TrainingProduct,allowDisabledCategory=false):string|undefined{
 const knowledgeIssue=productKnowledgeIssue(s,u,p);if(knowledgeIssue)return knowledgeIssue;
 if(p.policy?.courseId===undefined&&(p.knowledgeGrants||[]).length&&productKnowledgeOptions(s,u,p).some(o=>p.knowledgeGrants?.some(g=>g.baseId===o.baseId&&(g.entryId==='*'||g.entryId===o.entryId))&&knowledgeBlocked(s,o.entry,true)))return '所选知识资料未通过公开内容安全规则。';
 const avatar=s.personal[u.id]?.avatars.find(a=>a.id===p.avatarId);
 const personality=['草稿','审核未通过','已下架'].includes(p.status)&&avatar?personalitySnapshot(avatar):p.personality||(avatar?personalitySnapshot(avatar):undefined);
 if(personality&&!validPersonality(personality))return '服务人格版本无效，请重新提交。';
 if(p.policy?.courseId!==undefined&&assistantSettingsIssue(p.assistantSettings))return assistantSettingsIssue(p.assistantSettings);
 if(!p.name.trim()||p.name.trim().length>80||!p.description.trim()||p.description.length>1000)return '请补齐服务名称和服务与交付说明';
 if(!validCapability(s,u,p)||avatarBlocked(s,u.id,p.avatarId))return '关联分身或技能已失效';
 const skill=skillsFor(s,u).find(k=>k.id===p.skillId);
 const skillVersion=p.skillSnapshot||snapshotProductSkill(skill);
 if(!skillVersion||!validProductSkillSnapshot(skillVersion,p.skillId))return '当前服务仅支持可执行的指令技能，请选择有效的指令技能并重新提交。';
 if(contentBlocked(s,skillVersion.instruction,'公开发布'))return '技能指令未通过公开内容安全规则。';
 if(!p.policy||!validServicePolicy(s,u,p.policy,allowDisabledCategory))return '业务分类、计费规则或授权范围无效';
 if(p.policy.courseId===undefined&&contentBlocked(s,p.name+' '+p.description,'公开发布'))return '公开内容未通过安全规则';
 if(personality&&(['公开发布','对话输入','对话输出'] as const).some(scope=>contentBlocked(s,[personality.identity,personality.values,personality.style,personality.boundaries].join(' '),scope)))return '人格配置未通过内容安全规则。';
 if(p.policy.courseId!==undefined&&(s.users.filter(v=>isPersonalUser(v)).some(v=>(s.personal[v.id]?.trainingProducts||[]).some(x=>x.id!==p.id&&x.policy?.courseId===p.policy?.courseId&&x.status==='已发布'))))return '该课程已有已发布的课程服务，请先下架原服务';
 return undefined;
}
export function trainingRemovalIssue(s:Store,u:User,id:string):string|undefined{
 if(!productsFor(s,u).some(p=>p.id===id))return '服务不存在或无权访问';
 if(productConsulted(s,u.id,id)||(s.pageVisits||[]).some(v=>v.ownerId===u.id&&v.productId===id)||(s.leads||[]).some(l=>l.ownerId===u.id&&l.productId===id))return '已有商品访问或咨询记录，请保留服务并下架';
 if(serviceProductUsed(s,u.id,id))return '已有会话计量记录，请保留并下架';
 if((s.feedbackCases||[]).some(c=>c.ownerId===u.id&&c.productId===id))return '已有审核申诉记录，请保留服务';
}
export function trainingDraftIssue(s:Store,u:User,d:TrainingProductInput):string|undefined{
 const knowledgeIssue=productKnowledgeIssue(s,u,d);if(knowledgeIssue)return knowledgeIssue;
 const owner=own(s,u),all=productsFor(s,u),old=all.find(x=>x.id===d.id);
 if(!owner||d.id&&(!old||!['草稿','审核未通过','已下架'].includes(old.status)))return '服务不存在或当前状态不可编辑。';
 if(!d.name.trim()||d.name.trim().length>80)return '请输入 1 至 80 字的服务名称。';
 if(all.some(x=>x.id!==d.id&&x.name===d.name.trim()))return '服务名称已存在，请更换名称。';
 if(!d.description.trim()||d.description.trim().length>1000)return '请填写服务与交付说明，最多 1000 字。';
 if(!validCapability(s,u,d))return '请选择本人分身及其已挂载的有效技能。';
 if(d.policy&&!validServicePolicy(s,u,d.policy))return '请检查输入、输出费率及课程授权范围。';
 if(!usesModelRates(d.policy)&&(!/^\d{1,6}(?:\.\d{1,4})?$/.test(d.price.trim())||Number(d.price)<=0))return '费率须大于 0，最多 4 位整数和 4 位小数。';
}
export function trainingDraftSaveIssue(s:Store,u:User,d:TrainingProductInput):string|undefined{
 const knowledgeIssue=productKnowledgeIssue(s,u,d);if(knowledgeIssue)return knowledgeIssue;
 if(d.policy?.courseId!==undefined&&assistantSettingsIssue(d.assistantSettings))return assistantSettingsIssue(d.assistantSettings);
 const owner=own(s,u),all=productsFor(s,u),old=all.find(x=>x.id===d.id);
 if(!owner||d.id&&(!old||!['草稿','审核未通过','已下架'].includes(old.status)))return '服务不存在或当前状态不可编辑。';
 if(!d.name.trim()||d.name.trim().length>80)return '请输入 1 至 80 字的服务名称。';
 if(all.some(x=>x.id!==d.id&&x.name===d.name.trim()))return '服务名称已存在，请更换名称。';
 if(d.description.length>1000)return '服务与交付说明最多 1000 字。';
 if(d.avatarId&&(!owner.avatars.some(a=>a.id===d.avatarId)||avatarBlocked(s,u.id,d.avatarId))||d.skillId&&!validCapability(s,u,d))return '请选择本人有效分身及其挂载技能。';
 const p=d.policy;
 if(p?.pricingMode==='markup'&&p.multiplier&&!validMarkupMultiplier(p.multiplier))return '费率倍数须为 1 至 100，最多 4 位小数。';
 if(p&&(p.category&&!enabledServiceCategories(s).includes(p.category)||p.inputRate&&!validTokenRate(p.inputRate)||p.outputRate&&!validTokenRate(p.outputRate)))return '请检查业务分类及已填写的费率。';
 if(p&&(!Array.isArray(p.freeCourseIds)||p.freeCourseIds.some(id=>!courseIdsForDraft(s,u).includes(id))))return '课程授权已失效。';
 if(p?.courseId!==undefined&&!courseIdsForDraft(s,u).includes(p.courseId))return '课程授权已失效。';
 if(d.price&&!validTokenRate(d.price))return '费率须大于 0，最多 4 位整数和 4 位小数。';
}
export function saveTrainingProduct(s:Store,u:User,d:TrainingProductInput,partial=false):Store{
 if(s.school)return s;
 const owner=own(s,u),all=productsFor(s,u),old=all.find(x=>x.id===d.id),name=d.name.trim(),description=d.description.trim(),price=d.price.trim();
 if(!owner||(partial?trainingDraftSaveIssue(s,u,d):trainingDraftIssue(s,u,d)))return s;
 const prior=old?(({versions,...snapshot})=>snapshot)(old):undefined;
 const item:TrainingProduct={personalityRevisionHistory:old?.personalityRevisionHistory,consultationEnabled:d.policy?.courseId!==undefined?false:(d.consultationEnabled??old?.consultationEnabled??true),id:old?.id||crypto.randomUUID(),name,description,avatarId:d.avatarId,skillId:d.skillId,price:price?Number(price).toFixed(4):'',policy:d.policy,assistantSettings:d.policy?.courseId!==undefined?d.assistantSettings:undefined,knowledgeGrants:d.knowledgeGrants?.map(g=>({...g})),status:'草稿',updatedAt:productTime(old?.updatedAt),versions:prior?[prior,...(old?.versions||[])]:undefined};
 return {...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:old?all.map(x=>x.id===item.id?item:x):[item,...all]}}};
}
function closePendingPersonality(p:TrainingProduct):Partial<TrainingProduct>{
 const r=p.personalityRevision;if(!r)return {};
 return {personalityRevision:undefined,personalityRevisionHistory:[{...r,status:r.status==='待审核'?'已撤回':'审核未通过',reviewedAt:new Date().toISOString()},...(p.personalityRevisionHistory||[])]};
}
function previousVersion(p:TrainingProduct){const {versions,...snapshot}=p;return [snapshot,...(versions||[])]}
/** Update live service knowledge access without changing its published state. */
export function updatePublishedKnowledgeGrants(s:Store,u:User,id:string,grants:ProductKnowledgeGrant[]):Store{
 const actor=activeUser(s,u.id),owner=own(s,u),item=productsFor(s,u).find(p=>p.id===id);
 if(!actor||!owner||!item||item.status!=='已发布'||productKnowledgeIssue(s,actor,{...item,knowledgeGrants:grants}))return s;
 const nextItem={...item,knowledgeGrants:grants.map(g=>({...g})),knowledgeMountSnapshot:productMountedKnowledge(s,actor,item).map(({id,name})=>({id,name})),versions:previousVersion(item),updatedAt:productTime(item.updatedAt)};
 if(trainingPublishIssue(s,actor,nextItem,true))return s;
 return audit({...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:productsFor(s,u).map(p=>p.id===id?nextItem:p)}}},actor,'更新已发布服务知识授权 '+item.name+' · '+id);
}
export function updateCourseAssistant(s:Store,u:User,id:string,name:string,settings:CourseAssistantSettings):Store{
 const actor=activeUser(s,u.id),owner=own(s,u),item=productsFor(s,u).find(p=>p.id===id),courseId=item?.policy?.courseId;
 if(!actor||actor.role!=='教师端'||!owner||!item||item.status!=='已发布'||courseId===undefined||!courseIdsForDraft(s,actor).includes(courseId)||assistantSettingsIssue(settings))return s;
 const nameTrimmed=name.trim();
 if(productsFor(s,u).some(p=>p.id!==id&&p.name===nameTrimmed))return s;
 const nextItem={...item,name:nameTrimmed,assistantSettings:{...settings,welcome:settings.welcome.trim()},versions:previousVersion(item),updatedAt:productTime(item.updatedAt)};
 if(trainingPublishIssue(s,actor,nextItem,true))return s;
 if(item.name===nameTrimmed&&JSON.stringify(courseAssistantSettings(s,courseId,item))===JSON.stringify(nextItem.assistantSettings))return s;
 return audit({...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:productsFor(s,u).map(p=>p.id===id?nextItem:p)}}},actor,'更新课程 AI 助教 '+nameTrimmed);
}
export function changeTrainingProduct(s:Store,u:User,id:string,action:'submit'|'withdraw'|'remove'|'unpublish'):Store{
 if(s.school)return s;
 const owner=own(s,u),all=productsFor(s,u),item=all.find(x=>x.id===id);
 if(!owner||!item)return s;
 const personality=action==='submit'?personalitySnapshot(owner.avatars.find(a=>a.id===item.avatarId)||{}):undefined;
 const skillSnapshot=action==='submit'?snapshotProductSkill(skillsFor(s,u).find(k=>k.id===item.skillId)):undefined;
 const knowledgeMountSnapshot=action==='submit'?productMountedKnowledge(s,u,item).map(({id,name})=>({id,name})):undefined;
 if(action==='submit'&&(!['草稿','审核未通过','已下架'].includes(item.status)||!skillSnapshot||trainingPublishIssue(s,u,{...item,personality,skillSnapshot})))return s;
 if(action==='withdraw'&&item.status!=='待审核')return s;
 if(action==='unpublish'&&item.status!=='已发布')return s;
 if(action==='remove'&&(!['草稿','审核未通过','已下架'].includes(item.status)||trainingRemovalIssue(s,u,id)))return s;
 const next:Store={...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:action==='remove'?all.filter(x=>x.id!==id):all.map(x=>x.id===id?{...x,...((action==='submit'&&['审核未通过','已下架'].includes(x.status)||action==='unpublish')?{versions:previousVersion(x)}:{}),...(action==='unpublish'?closePendingPersonality(x):{}),...(action==='submit'?{reviewNote:undefined,personality,skillSnapshot,knowledgeMountSnapshot}:{}),status:action==='submit'?(x.policy?.courseId!==undefined?'已发布':'待审核'):action==='unpublish'?'已下架':'草稿',updatedAt:productTime(x.updatedAt)}:x)}}};
 return audit(next,activeUser(s,u.id)!,({submit:'提交',withdraw:'撤回',remove:'删除',unpublish:'下架'} as const)[action]+'智能服务 '+item.name+' · '+id);
}

export function reviewTrainingProduct(s:Store,u:User,ownerId:string,id:string,approved:boolean,note:string,expectedVersion?:string):Store{
 if(s.school)return s;
 const actor=activeUser(s,u.id),owner=s.personal[ownerId],p=owner?.trainingProducts?.find(x=>x.id===id);
 const seller=s.users.find(x=>x.id===ownerId&&isPersonalUser(x));
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!seller||!p||p.status!=='待审核'||expectedVersion!==undefined&&p.updatedAt!==expectedVersion||!note.trim()||note.length>1000||approved&&(seller.status!=='启用'||trainingPublishIssue(s,seller,p)))return s;
 return audit({...s,personal:{...s.personal,[ownerId]:{...owner,trainingProducts:owner.trainingProducts!.map(x=>x.id===id?{...x,...(approved&&!x.personality?{personality:personalitySnapshot(s.personal[ownerId].avatars.find(a=>a.id===x.avatarId)||{})}:{}),status:approved?'已发布':'审核未通过',reviewNote:note.trim(),updatedAt:productTime(x.updatedAt)}:x)}}},actor,(approved?'审核发布':'审核驳回')+'智能服务 '+id);
}
export function adminUnpublishTrainingProduct(s:Store,u:User,ownerId:string,id:string,reason:string):Store{
 if(s.school)return s;
 const actor=activeUser(s,u.id),owner=s.personal[ownerId],item=owner?.trainingProducts?.find(p=>p.id===id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!owner||!item||item.status!=='已发布'||!reason.trim()||reason.length>1000)return s;
 return audit({...s,personal:{...s.personal,[ownerId]:{...owner,trainingProducts:owner.trainingProducts!.map(p=>p.id===id?{...p,...closePendingPersonality(p),versions:previousVersion(p),status:'已下架',reviewNote:reason.trim(),updatedAt:productTime(p.updatedAt)}:p)}}},actor,'下架智能服务 '+id+' · '+reason.trim());
}
export function publishedProducts(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 return s.users.filter(v=>v.id!==actor.id&&isPersonalUser(v)).flatMap(v=>(s.personal[v.id]?.trainingProducts||[]).filter(p=>p.status==='已发布'&&validCapability(s,v,p)).map(p=>({ownerId:v.id,product:p})));
}
export function postPoints(s:Store,id:string,amount:number,reason:string,refundParts?:Ledger['walletParts'],options?:{courseId?:number;walletKind?:Ledger['walletKind']}):Store{
 const p=s.personal[id];if(!p)return s;const time=nextLedgerId(p.ledger);
 const walletParts=amount<0?debitParts(p.ledger,-amount):refundParts;
 return {...s,personal:{...s.personal,[id]:{...p,points:roundPoints(p.points+amount),ledger:prependLedger(p.ledger,{id:time,amount,reason,walletParts,...options})}}};
}

export function reviewProductPersonality(s:Store,admin:User,ownerId:string,id:string,approved:boolean,note:string,expectedSubmittedAt:string):Store{
 const actor=activeUser(s,admin.id),seller=s.users.find(u=>u.id===ownerId&&isPersonalUser(u)),owner=s.personal[ownerId];
 const item=owner?.trainingProducts?.find(p=>p.id===id),revision=item?.personalityRevision;
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!seller||!owner||!item||item.status!=='已发布'||revision?.status!=='待审核'||revision.submittedAt!==expectedSubmittedAt||!note.trim()||note.length>1000)return s;
 if(approved&&(seller.status!=='启用'||trainingPublishIssue(s,seller,{...item,personality:revision.candidate})||!validPersonality(revision.candidate)))return s;
 const {versions,...snapshot}=item;
 const record:PersonalityRevisionRecord={...revision,status:approved?'已通过':'审核未通过',reviewedAt:new Date().toISOString(),note:note.trim()};
 const next:TrainingProduct=approved?{...item,personality:revision.candidate,personalityRevision:undefined,personalityRevisionHistory:[record,...(item.personalityRevisionHistory||[])],versions:[snapshot,...(versions||[])],updatedAt:productTime(item.updatedAt)}:{...item,personalityRevision:{...revision,status:'审核未通过',note:note.trim()},updatedAt:productTime(item.updatedAt)};
 return audit({...s,personal:{...s.personal,[ownerId]:{...owner,trainingProducts:owner.trainingProducts!.map(p=>p.id===id?next:p)}}},actor,(approved?'通过':'驳回')+'商品人格变更 '+id+' · '+note.trim());
}
export function withdrawProductPersonality(s:Store,u:User,id:string,expectedSubmittedAt?:string):Store{
 const actor=activeUser(s,u.id),owner=own(s,u),item=owner?.trainingProducts?.find(p=>p.id===id);
 if(!actor||!owner||item?.personalityRevision?.status!=='待审核'||expectedSubmittedAt!==undefined&&item.personalityRevision.submittedAt!==expectedSubmittedAt)return s;
 return audit({...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:owner.trainingProducts!.map(p=>p.id===id?{...p,personalityRevision:undefined,personalityRevisionHistory:[{...p.personalityRevision!,status:'已撤回',reviewedAt:new Date().toISOString()},...(p.personalityRevisionHistory||[])],updatedAt:productTime(p.updatedAt)}:p)}}},actor,'撤回商品人格变更 '+id);
}
