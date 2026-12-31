import type {Store} from './identity.ts';
import type {MarketConversation,MarketEntry,MarketPrincipal} from './market-conversations.ts';
import type {MarketActor,MarketCall,MarketProduct,MarketAvatar,MarketModel} from './service-market-client.ts';

export type WorkspaceCall=MarketCall&{createdAt:string;answer?:string;total?:number;preferenceRevision?:number;title?:string|null;archivedAt?:string|null};
type Charge=Pick<WorkspaceCall,'id'|'version'|'requestId'|'taskId'|'conversationId'|'createdAt'>&{points:number};
export type WorkspaceState={categories?:import('../shared/service-categories.ts').CategorySnapshot;actor?:MarketActor;items:MarketProduct[];mine?:MarketProduct[];reviews?:MarketProduct[];
 avatars?:MarketAvatar[];models?:MarketModel[];calls:WorkspaceCall[];charges:Charge[];
 counts:Record<string,number>;paused:boolean;commissionRate?:number};
export type Workspace={state:WorkspaceState;visitor:boolean;entries:MarketEntry[];sessions:MarketConversation[];balance?:number};
export const workspaceKey=(p:{id:string;version:number})=>'unified:'+p.id+':'+p.version;
export function workspaceHref(key:string){
 const [,service,version]=/^unified:((?:personal|official)-[0-9a-f-]{36}):([1-9]\d*)$/.exec(key)??[];
 return service?'/?'+new URLSearchParams({service,version}):undefined;
}

// Keep server responses outside the local Store and its persistence journal.
// A Store copied by a demo action cannot authorize a real purchase.
const projection=new WeakMap<Store,Workspace>();
export const marketWorkspace=(s:Store)=>projection.get(s);
export function workspacePrincipal(view:Workspace,p:MarketPrincipal){
 const a=view.state.actor;
 return a&&(view.visitor?'visitorId' in p&&a.role==='访客端'&&a.sub===p.visitorId:
  'userId' in p&&a.sub===p.userId&&(a.role==='学生端'||a.role==='教师端'))?a:undefined;
}
export function projectMarket(source:Store,state:WorkspaceState,visitor:boolean,balance?:number):Store{
 const actor=state.actor;
 if(actor&&visitor!==(actor.role==='访客端'))throw Error('市场账号已变更，请重新登录。');
 const entries=state.items.filter(p=>p.state==='live'&&!state.paused).map((p):MarketEntry=>({
  key:workspaceKey(p),ownerId:p.ownerId,name:p.name,intro:p.description,
  providerName:p.avatarName,kind:p.ownerId==='platform'?'智能体':p.ownerRole==='学生端'?'学生分身':'教师分身',
  products:[{id:p.id,name:p.name,description:p.description,avatarId:0,skillId:p.id,
   status:'已发布',price:p.inputRate,updatedAt:String(p.version),consultationEnabled:false,
   policy:{category:p.category??'',pricingMode:'product',inputRate:p.inputRate,outputRate:p.outputRate,freeCourseIds:[]}}]
 }));
 const allowed=new Set(entries.map(e=>e.key));
 const rooms=new Map<string,MarketConversation>();
 const principalId=actor&&(visitor?'visitor:'+actor.sub:actor.sub);
 if(principalId)for(const row of [...state.calls].reverse()){
  const agentKey=workspaceKey(row);
  if(row.status==='revoked'||!allowed.has(agentKey))continue;
  const room:MarketConversation=rooms.get(row.conversationId)??{
   id:row.conversationId,agentKey,principalId,messages:[],updatedAt:row.createdAt,title:row.title??undefined,archivedAt:row.archivedAt??undefined};
  room.messages.push({id:row.requestId,role:'用户',text:row.question});
  if(row.status==='completed'&&typeof row.answer==='string'){
   room.messages.push({id:row.taskId,role:'分身',text:row.answer,usageId:row.requestId});
  }
  room.updatedAt=row.createdAt;
  rooms.set(room.id,room);
 }
 const sessions=Array.from(rooms.values()).sort((x,y)=>y.updatedAt.localeCompare(x.updatedAt));
 const view:Store={...source,...(state.categories?{serviceCategoryRevision:1,serviceCategorySettings:state.categories.rows}:{})};
 projection.set(view,{state,visitor,entries,sessions,balance});
 return view;
}
export function workspaceCharges(view:Workspace,principalId:string,charges:Charge[]=view.state.charges){
 const {actor,items}=view.state;
 if(!actor||principalId!==(view.visitor?'visitor:'+actor.sub:actor.sub))return [];
 const labels=new Map(items.map(p=>[workspaceKey(p),p.name]));
 return charges.map(row=>({id:row.requestId,sessionId:row.conversationId,productId:row.id,
  productName:labels.get(workspaceKey(row))||'历史服务',points:row.points,time:row.createdAt}));
}
