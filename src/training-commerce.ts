import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User,Ledger} from './identity.ts';
import {activeUser,isFull,audit,roundPoints,courseIds as courseIdsForDraft,learningModes,defaultSceneGuidance} from './identity.ts';
import type {LearningMode} from './identity.ts';
import {skillsFor} from './student-skills.ts';
import {spendablePoints,sharedDebitParts} from './wallet-allocation.ts';
import {isPersonalUser} from './personal-access.ts';
import {validServicePolicy,validTokenRate,enabledServiceCategories} from './service-policy.ts';
import {contentBlocked} from './content-safety.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import type {ServicePolicy} from './service-policy.ts';
import {personalitySnapshot,validPersonality} from './avatar-personality.ts';
import type {PersonalitySnapshot} from './avatar-personality.ts';
import {productKnowledgeIssue,productKnowledgeOptions} from './product-knowledge.ts';
import type {ProductKnowledgeGrant} from './product-knowledge.ts';
import {snapshotProductSkill,validProductSkillSnapshot} from './product-skill-snapshot.ts';
import type {ProductSkillSnapshot} from './product-skill-snapshot.ts';
export type TrainingProductStatus='草稿'|'待审核'|'审核未通过'|'已发布'|'已下架';
export type CourseAssistantSettings={welcome:string;thinking:boolean;search:boolean;guidance?:Partial<Record<LearningMode,string>>};
export type TrainingProduct={id:string;name:string;description:string;avatarId:number;skillId:string;price:string;policy?:ServicePolicy;assistantSettings?:CourseAssistantSettings;personality?:PersonalitySnapshot;skillSnapshot?:ProductSkillSnapshot;knowledgeGrants?:ProductKnowledgeGrant[];status:TrainingProductStatus;updatedAt:string;reviewNote?:string;versions?:Omit<TrainingProduct,'versions'>[]};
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
export function ordersFor(s:Store,u:User){if(!own(s,u))return [];return [...(s.trainingTransactions||[]).filter(o=>o.buyerId===u.id||o.sellerId===u.id),...(own(s,u)?.trainingOrders||[])]}
export function validCapability(s:Store,u:User,p:Pick<TrainingProduct,'avatarId'|'skillId'>){const owner=own(s,u);return !!owner?.avatars.some(a=>a.id===p.avatarId)&&skillsFor(s,u).some(k=>k.id===p.skillId&&k.enabled&&k.avatarIds.includes(p.avatarId)&&(k.kind!=='agent'||owner.avatars.some(a=>String(a.id)===k.config)))}
export function trainingPublishIssue(s:Store,u:User,p:TrainingProduct,allowDisabledCategory=false):string|undefined{
 const knowledgeIssue=productKnowledgeIssue(s,u,p);if(knowledgeIssue)return knowledgeIssue;
 if(p.policy?.courseId===undefined&&(p.knowledgeGrants||[]).length&&productKnowledgeOptions(s,u,p).some(o=>p.knowledgeGrants?.some(g=>g.baseId===o.baseId&&g.entryId===o.entryId)&&contentBlocked(s,o.entry.content,'公开发布')))return '所选知识资料未通过公开内容安全规则。';
 const avatar=s.personal[u.id]?.avatars.find(a=>a.id===p.avatarId);
 const personality=['草稿','审核未通过','已下架'].includes(p.status)&&avatar?personalitySnapshot(avatar):p.personality;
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
 if(personality&&contentBlocked(s,[personality.identity,personality.values,personality.style,personality.boundaries].join(' '),'公开发布'))return '人格配置未通过内容安全规则。';
 if(p.policy.courseId!==undefined&&(s.users.filter(v=>isPersonalUser(v)).some(v=>(s.personal[v.id]?.trainingProducts||[]).some(x=>x.id!==p.id&&x.policy?.courseId===p.policy?.courseId&&x.status==='已发布'))))return '该课程已有已发布的课程服务，请先下架原服务';
 return undefined;
}
export function trainingRemovalIssue(s:Store,u:User,id:string):string|undefined{
 if(!productsFor(s,u).some(p=>p.id===id))return '服务不存在或无权访问';
 if((s.pageVisits||[]).some(v=>v.ownerId===u.id&&v.productId===id)||(s.leads||[]).some(l=>l.ownerId===u.id&&l.productId===id))return '已有商品访问或咨询记录，请保留服务并下架';
 if((s.serviceUsage||[]).some(x=>x.ownerId===u.id&&x.productId===id))return '已有会话计量记录，请保留并下架';
 if((s.feedbackCases||[]).some(c=>c.ownerId===u.id&&c.productId===id))return '已有审核申诉记录，请保留服务';
 if((s.trainingTransactions||[]).some(o=>o.sellerId===u.id&&o.productId===id)||ordersFor(s,u).some(o=>o.productId===id))return '已有订单记录，请保留服务';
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
 if(d.policy?.pricingMode!=='model'&&(!/^\d{1,6}(?:\.\d{1,4})?$/.test(d.price.trim())||Number(d.price)<=0))return '费率须大于 0，最多 4 位整数和 4 位小数。';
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
 if(p&&(p.category&&!enabledServiceCategories(s).includes(p.category)||p.inputRate&&!validTokenRate(p.inputRate)||p.outputRate&&!validTokenRate(p.outputRate)))return '请检查业务分类及已填写的费率。';
 if(p&&(!Array.isArray(p.freeCourseIds)||p.freeCourseIds.some(id=>!courseIdsForDraft(s,u).includes(id))))return '课程授权已失效。';
 if(p?.courseId!==undefined&&!courseIdsForDraft(s,u).includes(p.courseId))return '课程授权已失效。';
 if(d.price&&!validTokenRate(d.price))return '费率须大于 0，最多 4 位整数和 4 位小数。';
}
export function saveTrainingProduct(s:Store,u:User,d:TrainingProductInput,partial=false):Store{
 const owner=own(s,u),all=productsFor(s,u),old=all.find(x=>x.id===d.id),name=d.name.trim(),description=d.description.trim(),price=d.price.trim();
 if(!owner||(partial?trainingDraftSaveIssue(s,u,d):trainingDraftIssue(s,u,d)))return s;
 const prior=old?(({versions,...snapshot})=>snapshot)(old):undefined;
 const item:TrainingProduct={id:old?.id||crypto.randomUUID(),name,description,avatarId:d.avatarId,skillId:d.skillId,price:price?Number(price).toFixed(4):'',policy:d.policy,assistantSettings:d.policy?.courseId!==undefined?d.assistantSettings:undefined,knowledgeGrants:d.knowledgeGrants?.map(g=>({...g})),status:'草稿',updatedAt:productTime(old?.updatedAt),versions:prior?[prior,...(old?.versions||[])]:undefined};
 return {...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:old?all.map(x=>x.id===item.id?item:x):[item,...all]}}};
}
function previousVersion(p:TrainingProduct){const {versions,...snapshot}=p;return [snapshot,...(versions||[])]}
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
 const owner=own(s,u),all=productsFor(s,u),item=all.find(x=>x.id===id);
 if(!owner||!item)return s;
 const personality=action==='submit'?personalitySnapshot(owner.avatars.find(a=>a.id===item.avatarId)||{}):undefined;
 const skillSnapshot=action==='submit'?snapshotProductSkill(skillsFor(s,u).find(k=>k.id===item.skillId)):undefined;
 if(action==='submit'&&(!['草稿','审核未通过','已下架'].includes(item.status)||!skillSnapshot||trainingPublishIssue(s,u,{...item,personality,skillSnapshot})))return s;
 if(action==='withdraw'&&item.status!=='待审核')return s;
 if(action==='unpublish'&&item.status!=='已发布')return s;
 if(action==='remove'&&(!['草稿','审核未通过','已下架'].includes(item.status)||trainingRemovalIssue(s,u,id)))return s;
 const next:Store={...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:action==='remove'?all.filter(x=>x.id!==id):all.map(x=>x.id===id?{...x,...((action==='submit'&&['审核未通过','已下架'].includes(x.status)||action==='unpublish')?{versions:previousVersion(x)}:{}),...(action==='submit'?{reviewNote:undefined,personality,skillSnapshot}:{}),status:action==='submit'?(x.policy?.courseId!==undefined?'已发布':'待审核'):action==='unpublish'?'已下架':'草稿',updatedAt:productTime(x.updatedAt)}:x)}}};
 return audit(next,activeUser(s,u.id)!,({submit:'提交',withdraw:'撤回',remove:'删除',unpublish:'下架'} as const)[action]+'智能服务 '+item.name+' · '+id);
}

export function reviewTrainingProduct(s:Store,u:User,ownerId:string,id:string,approved:boolean,note:string):Store{
 const actor=activeUser(s,u.id),owner=s.personal[ownerId],p=owner?.trainingProducts?.find(x=>x.id===id);
 const seller=s.users.find(x=>x.id===ownerId&&isPersonalUser(x));
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!seller||!p||p.status!=='待审核'||!note.trim()||note.length>1000||approved&&(seller.status!=='启用'||trainingPublishIssue(s,seller,p)))return s;
 return audit({...s,personal:{...s.personal,[ownerId]:{...owner,trainingProducts:owner.trainingProducts!.map(x=>x.id===id?{...x,status:approved?'已发布':'审核未通过',reviewNote:note.trim(),updatedAt:productTime(x.updatedAt)}:x)}}},actor,(approved?'审核发布':'审核驳回')+'智能服务 '+id);
}
export function adminUnpublishTrainingProduct(s:Store,u:User,ownerId:string,id:string,reason:string):Store{
 const actor=activeUser(s,u.id),owner=s.personal[ownerId],item=owner?.trainingProducts?.find(p=>p.id===id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!owner||!item||item.status!=='已发布'||!reason.trim()||reason.length>1000)return s;
 return audit({...s,personal:{...s.personal,[ownerId]:{...owner,trainingProducts:owner.trainingProducts!.map(p=>p.id===id?{...p,versions:previousVersion(p),status:'已下架',reviewNote:reason.trim(),updatedAt:productTime(p.updatedAt)}:p)}}},actor,'下架智能服务 '+id+' · '+reason.trim());
}
export function publishedProducts(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 return s.users.filter(v=>v.id!==actor.id&&isPersonalUser(v)).flatMap(v=>(s.personal[v.id]?.trainingProducts||[]).filter(p=>p.status==='已发布'&&validCapability(s,v,p)).map(p=>({ownerId:v.id,product:p})));
}
// New purchases are recorded as metered conversation usage.
export function createTrainingOrder(s:Store,_u:User,_ownerId:string,_productId:string,_input:string,_requestId:string):Store{return s}
export function postPoints(s:Store,id:string,amount:number,reason:string,refundParts?:Ledger['walletParts'],options?:{courseId?:number;walletKind?:Ledger['walletKind']}):Store{
 const p=s.personal[id];if(!p)return s;const time=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 const walletParts=amount<0?sharedDebitParts(p.ledger,-amount):refundParts;
 return {...s,personal:{...s.personal,[id]:{...p,points:roundPoints(p.points+amount),ledger:[{id:time,amount,reason,walletParts,...options},...p.ledger]}}};
}
function orderRefundParts(s:Store,buyerId:string,id:string){
 return s.personal[buyerId]?.ledger.find(l=>l.reason==='模拟订单扣款 · '+id&&l.amount<0)?.walletParts;
}
function hasOrderDebit(s:Store,buyerId:string,id:string,amount:number){
 return s.personal[buyerId]?.ledger.some(l=>l.reason==='模拟订单扣款 · '+id&&Math.abs(l.amount+amount)<0.00001);
}
export function actTrainingOrder(s:Store,u:User,id:string,action:'confirm'|'cancel'|'deliver'|'fail'):Store{
 const actor=activeUser(s,u.id),o=s.trainingTransactions?.find(x=>x.id===id);
 if(!isPersonalUser(actor)||!o)return s;
 const buyer=activeUser(s,o.buyerId||null),seller=activeUser(s,o.sellerId||null);
 const amount=Number(o.price);if(!Number.isFinite(amount)||amount<=0)return s;
 let next=s,patch:Partial<TrainingOrder>;
 if(action==='cancel'&&o.buyerId===actor.id&&o.status==='待确认')patch={status:'已取消'};
 else if((action==='deliver'||action==='fail')&&o.sellerId===actor.id&&o.status==='待执行'){
  if(!buyer||!seller||!s.personal[buyer.id]||!s.personal[seller.id]||!hasOrderDebit(s,buyer.id,id,amount))return s;
  const p=s.personal[seller.id].trainingProducts?.find(x=>x.id===o.productId);
  if(action==='deliver'&&(!p||p.status!=='已发布'||p.updatedAt!==o.productVersion||!validCapability(s,seller,p)))return s;
  next=postPoints(s,action==='deliver'?seller.id:buyer.id,amount,(action==='deliver'?'模拟订单结算 · ':'模拟订单退款 · ')+id,action==='fail'?orderRefundParts(s,buyer.id,id):undefined);
  patch=action==='deliver'?{status:'已交付',result:'【本地模拟交付】'+o.input}:{status:'已退款',refundId:'refund-'+id,result:'模拟履约失败，积分已退回买方。'};
 }else return s;
 return audit({...next,trainingTransactions:(s.trainingTransactions||[]).map(x=>x.id===id?{...x,...patch}:x)},actor,'模拟订单 '+id+' · '+action);
}
export function refundStalledTrainingOrder(s:Store,u:User,id:string,reason:string):Store{
 const actor=activeUser(s,u.id),o=s.trainingTransactions?.find(x=>x.id===id);
 if(!actor||!canManageAdminPage(s,actor,'订单管理')||!o||o.status!=='待执行'||!o.buyerId||!s.personal[o.buyerId]||!reason.trim()||reason.length>1000)return s;
 const amount=Number(o.price);if(!Number.isFinite(amount)||amount<=0||!hasOrderDebit(s,o.buyerId,id,amount))return s;
 const next=postPoints(s,o.buyerId,amount,'模拟订单人工退款 · '+id,orderRefundParts(s,o.buyerId,id));
 return audit({...next,trainingTransactions:(s.trainingTransactions||[]).map(x=>x.id===id?{...x,status:'已退款',refundId:'refund-'+id,result:'人工退款：'+reason.trim()}:x)},actor,'模拟订单人工退款 '+id+' · '+reason.trim());
}
