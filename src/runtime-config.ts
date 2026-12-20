import {activeUser,audit} from './identity.ts';
import type {Store,User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {runtimeConfigFor,runtimeIssues,validRuntimeConfig,runtimeValues,sameRuntimeValues,catalogRuntimeValues} from './runtime-settings.ts';
import type {RuntimeValues,RuntimeConfig} from './runtime-settings.ts';

export function publishRuntimeConfig(store:Store,user:User,values:RuntimeValues,reason:string,expectedVersion:number,rollbackFrom?:number):Store{
 const actor=activeUser(store,user.id),config=runtimeConfigFor(store.runtimeConfig);
 if(!actor||!canManageAdminPage(store,actor,'全局配置')||!validRuntimeConfig(store.runtimeConfig)||config.activeVersion!==expectedVersion||runtimeIssues(values).length||!reason.trim()||reason.trim().length>200)return store;
 if(sameRuntimeValues(runtimeValues(config),values))return store;
 if(rollbackFrom!==undefined&&!config.versions.some(v=>v.version===rollbackFrom&&sameRuntimeValues(v.values,values)))return store;
 const version=Math.max(...config.versions.map(v=>v.version))+1;
 if(!Number.isSafeInteger(version))return store;
 const entry={version,values:catalogRuntimeValues(values),time:new Date().toISOString(),actorId:actor.id,reason:reason.trim(),...(rollbackFrom!==undefined?{rollbackFrom}:{})};
 const next:RuntimeConfig={activeVersion:version,versions:[entry,...config.versions]};
 return audit({...store,runtimeConfig:next},actor,(rollbackFrom?'回滚':'发布')+'运行配置 v'+version+' · '+reason.trim());
}

// Preserve the original invalid record before restoring a usable baseline.
export function recoverRuntimeConfig(store:Store,user:User,reason:string):Store{
 const actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,'全局配置')||validRuntimeConfig(store.runtimeConfig)||!reason.trim()||reason.trim().length>200)return store;
 const time=new Date().toISOString(),runtimeConfig=runtimeConfigFor();
 runtimeConfig.versions[0]={...runtimeConfig.versions[0],time,actorId:actor.id,reason:'恢复默认配置 · '+reason.trim()};
 return audit({...store,runtimeConfig,runtimeConfigRecovery:[...(Array.isArray(store.runtimeConfigRecovery)?store.runtimeConfigRecovery:[]),{time,actorId:actor.id,config:store.runtimeConfig}]},actor,'恢复损坏的运行配置 · '+reason.trim());
}
