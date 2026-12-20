import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {routingFor} from './model-routing.ts';
import {automaticTextModels} from './smart-model-routing.ts';
import {supportsText} from './model-capabilities.ts';
import {configuredModel,modelConnection} from './model-connection.ts';
import {contentBlocked} from './content-safety.ts';
import type {GrsaiResult} from './grsai-client.ts';

// Platform administrators use the platform's configured general model.
// Personal wallets and teacher/student model allowlists do not apply to this tool.
export function platformDraftModel(s:Store,u:User){
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'技能管理'))return {error:'无技能管理权限。'};
 const r=routingFor(s);
 const id=r.automaticRouting?automaticTextModels(s,'general',false,false,r.smartRouting?.preferLowCost??true)[0]?.id:r.scenes['通用对话']??r.defaultModelId;
 const model=s.models.find(m=>m.id===id&&m.enabled&&supportsText(m)&&configuredModel(m));
 const connection=model&&modelConnection(model);
 return model&&connection?{model,connection}:{error:'请先在模型路由中配置可用的通用对话模型。'};
}
export function platformDraftSignature(s:Store,u:User){
 const route=platformDraftModel(s,u),m=route.model;
 return m?JSON.stringify([m.id,m.name,m.provider,route.connection,s.skillCreationPolicy?.revision??0]):'';
}
export function recordPlatformDraft(s:Store,u:User,modelId:number,request:string,result:GrsaiResult,signature:string):Store{
 const route=platformDraftModel(s,u),actor=activeUser(s,u.id);
 if(!actor||!signature||platformDraftSignature(s,u)!==signature||route.model?.id!==modelId||!request.trim()||request.length>4000||!result.text.trim()||
  contentBlocked(s,request,'对话输入')||contentBlocked(s,result.text,'对话输出')||
  !Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||
  !Number.isSafeInteger(result.outputTokens)||result.outputTokens<0)return s;
 return audit(s,actor,'平台技能草稿生成 · '+route.model.name+' · 输入 '+result.inputTokens+' / 输出 '+result.outputTokens+' Token');
}
