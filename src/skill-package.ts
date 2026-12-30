import {skillAssetContent,externalizeSkillFiles} from './skill-asset-storage.ts';
import {skillPackageCodec,type SkillPackage} from '../shared/skill-package.ts';
export {validPackagePath,packageLimits,packageSlug,fileFromBytes,makeSkillPackage,versionPackage} from '../shared/skill-package.ts';
export type {PackageFile,PackageVersion,SkillPackage} from '../shared/skill-package.ts';

export const {readSkillMain,packageIssue,syncSkillMain,exportSkillPackage,importSkillPackage,packageFileBytes,packageFileContent}
 =skillPackageCodec(skillAssetContent);

export async function storeSkillPackage(p:SkillPackage):Promise<SkillPackage>{
 return {...p,files:await externalizeSkillFiles(p.files)};
}
export type PackageRuntime={instruction:string;references:{path:string;content:string}[]};
export function packageRuntime(p:SkillPackage):PackageRuntime|undefined{
 if(packageIssue(p))return;
 return {instruction:readSkillMain(p).instruction,references:p.files.filter(f=>f.path.startsWith('references/')&&f.encoding==='utf8'&&/\.(md|txt)$/i.test(f.path)).map(f=>({path:f.path,content:f.content}))};
}
export function runtimeText(runtime:PackageRuntime,query?:string):string{
 const {instruction,references}=runtime;
 if(query===undefined)return [instruction,...references.map(f=>'参考资料 '+f.path+'\n'+skillAssetContent(f.content).slice(0,11000))].join('\n\n').slice(0,11000);
 const tokens=(s:string)=>{const words=s.toLowerCase().match(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu)||[];return new Set(words.flatMap(w=>/[\p{Script=Han}]/u.test(w)&&w.length>2?Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)):[w]))};
 const terms=tokens(query);
 const ranked=references.map(f=>{const words=tokens(f.path+' '+skillAssetContent(f.content).slice(0,100000));return {f,score:[...terms].filter(t=>words.has(t)).length+(instruction.includes(f.path)?1:0)}}).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
 return [instruction,...ranked.map(({f})=>'参考资料 '+f.path+'\n'+skillAssetContent(f.content).slice(0,11000))].join('\n\n').slice(0,11000);
}
export function packageRuntimeText(p:SkillPackage,query?:string):string{
 const runtime=packageRuntime(p);return runtime?runtimeText(runtime,query):'';
}
