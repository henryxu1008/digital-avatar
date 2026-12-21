export const runtimeCatalog=[
 {key:'modelTimeoutSeconds',name:'模型请求超时',group:'模型调用',unit:'秒',type:'integer',min:15,max:120,step:1,defaultValue:65,description:'浏览器等待单次模型请求的最长时间。启用故障转移时，等待时间取两个超时设置中的较短值。'},
 {key:'attachmentLimitMB',name:'对话附件大小',group:'对话与资源',unit:'MB',type:'integer',min:1,max:10,step:1,defaultValue:10,description:'每个对话附件的大小上限，最高不超过 10 MB。课程资料使用独立限制。'},
 {key:'directoryPageSize',name:'资源广场每页数量',group:'对话与资源',unit:'项',type:'integer',min:6,max:48,step:1,defaultValue:12,description:'资源广场每页展示的服务数量。搜索与分类结果同样分页。'}
] as const;
export type RuntimeKey=typeof runtimeCatalog[number]['key'];
export type RuntimeValues=Record<RuntimeKey,number>;
export type RuntimeVersion={version:number;values:RuntimeValues;time?:string;actorId?:string;reason:string;rollbackFrom?:number};
export type RuntimeConfig={versions:RuntimeVersion[];activeVersion:number};
export const defaultRuntimeValues=():RuntimeValues=>Object.fromEntries(runtimeCatalog.map(p=>[p.key,p.defaultValue])) as RuntimeValues;
export function validRuntimeConfig(config?:RuntimeConfig):boolean{
 if(config===undefined)return true;
 return !!config&&Array.isArray(config.versions)&&config.versions.length>0&&
  config.versions.every(v=>!!v&&Number.isSafeInteger(v.version)&&v.version>0&&!!v.values&&
   typeof v.values==='object'&&Object.keys(v.values).every(k=>runtimeCatalog.some(p=>p.key===k))&&
   runtimeIssues(v.values).length===0&&typeof v.reason==='string'&&
   (v.time===undefined||typeof v.time==='string'&&Number.isFinite(Date.parse(v.time)))&&
   (v.actorId===undefined||typeof v.actorId==='string'))&&
  new Set(config.versions.map(v=>v.version)).size===config.versions.length&&config.versions.some(v=>v.version===config.activeVersion);
}
export function runtimeConfigFor(config?:RuntimeConfig):RuntimeConfig{
 return config&&validRuntimeConfig(config)?config:{activeVersion:1,versions:[{version:1,values:defaultRuntimeValues(),reason:'初始配置'}]};
}
export function sameRuntimeValues(a:RuntimeValues,b:RuntimeValues){return runtimeCatalog.every(p=>a[p.key]===b[p.key])}
export function catalogRuntimeValues(values:RuntimeValues):RuntimeValues{
 return Object.fromEntries(runtimeCatalog.map(p=>[p.key,values[p.key]])) as RuntimeValues;
}
export function runtimeValues(config?:RuntimeConfig):RuntimeValues{
 const c=runtimeConfigFor(config),values=c.versions.find(v=>v.version===c.activeVersion)?.values;
 return values&&runtimeIssues(values).length===0?{...values}:defaultRuntimeValues();
}
export function runtimeIssues(values:RuntimeValues):RuntimeKey[]{
 return runtimeCatalog.filter(p=>!Number.isInteger(values[p.key])||values[p.key]<p.min||values[p.key]>p.max).map(p=>p.key);
}
// Browser consumers use the active snapshot. Server integrations must implement their own configuration distribution.
let activeValues=defaultRuntimeValues();
export function applyRuntimeSettings(config?:RuntimeConfig){activeValues=runtimeValues(config)}
export function liveRuntimeValues():RuntimeValues{return {...activeValues}}
