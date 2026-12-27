import {appHref,relativePath} from './app-paths.ts';
import {firstPage,parseRoute,roles,type Role} from './navigation.ts';
import {pagePath,parsePagePath,parseRoleSlug,roleSlug} from './semantic-paths.ts';
import {parsePublic,publicHash,type PublicRoute} from './consultation.ts';
import {parseServiceShare,serviceShareHash} from './product-attribution.ts';

const visitorPages=new Map([
 ['资源广场','/visitor'],['公开作品','/visitor/works'],['我的会话','/visitor/chats'],
 ['服务记录','/visitor/records'],['我的账户','/visitor/account']
]);
export const visitorHref=(page='资源广场')=>appHref(visitorPages.get(page)??'/visitor');
export const loginHref=(role:Role)=>appHref('/login/'+roleSlug[role]);
export const workspaceHref=(role:Role,page=firstPage(role))=>appHref(pagePath(role,page));
export const avatarHref=(owner:string,id:number,ticket?:string)=>
 appHref(publicHash(owner,id).slice(1))+(ticket?'#ticket='+encodeURIComponent(ticket):'');
export const serviceHref=(key:string)=>appHref(serviceShareHash(key).slice(1));

export type AppRoute={
 href:string;
 home?:true;
 login?:Role;
 workspace?:{role:Role;page:string};
 avatar?:PublicRoute;
 service?:string;
 visitor?:string;
};

function legacyLogin(hash:string){
 if(!hash.startsWith('#/login/'))return null;
 try{const name=decodeURIComponent(hash.slice(8));return roles.find(r=>r===name)??null}catch{return null}
}

// Decode old links even when pasted into a tab already at a semantic path.
// Return only paths derived from known pages. Access is checked separately.
export function resolveAddress({pathname,search,hash}:Pick<URL,'pathname'|'search'|'hash'>):AppRoute{
 const path=relativePath(pathname)?.replace(/\/$/,'')??null;
 const legacy=hash.startsWith('#/');
 const empty=path===''||path==='/index.html';
 const fallback={href:pathname+search+hash};
 if(!legacy&&empty)return {href:appHref('/')+search,home:true};
 if(path===null)return fallback;
 const role=!legacy&&parseRoleSlug(path.slice(1));
 const workspace=legacy?parseRoute(hash):role?{role,page:firstPage(role)}:parsePagePath(path);
 if(workspace)return {workspace,href:workspaceHref(workspace.role,workspace.page)+search};
 const login=legacy?legacyLogin(hash):path==='/login'?'学生端':path.startsWith('/login/')?parseRoleSlug(path.slice(7)):null;
 if(login)return {login,href:loginHref(login)+search};
 const visitor=[...visitorPages].find(([,url])=>url===(legacy?hash.slice(1):path))?.[0];
 if(visitor)return {visitor,href:visitorHref(visitor)+search};
 const input=legacy?hash:'#'+path;
 const service=parseServiceShare(input);
 if(service&&service!=='.'&&service!=='..')return {service,href:serviceHref(service)+search};
 // Keep private grants in the fragment, never in a request path or query.
 const avatar=parsePublic(input);
 if(avatar&&avatar.ownerId!=='.'&&avatar.ownerId!=='..'&&(legacy||!avatar.ticket)){
  if(!legacy&&hash.startsWith('#ticket=')){
   try{avatar.ticket=decodeURIComponent(hash.slice(8))}catch{return fallback}
  }
  const {ownerId,avatarId,ticket}=avatar;
  return {avatar,href:avatarHref(ownerId,avatarId)+search+(ticket?'#ticket='+encodeURIComponent(ticket):'')};
 }
 return fallback;
}
