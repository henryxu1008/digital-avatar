import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';
import {skillAssetContent,externalizeSkillFiles} from './skill-asset-storage.ts';

export type PackageFile={path:string;encoding:'utf8'|'base64';content:string};
export type PackageVersion={number:number;time:string;files:PackageFile[];slug:string};
export type SkillPackage={slug:string;files:PackageFile[];versions?:PackageVersion[]};
export const packageLimits={files:100,bytes:30*1024*1024,fileBytes:10*1024*1024,zipBytes:10*1024*1024};
export const packageFileContent=(f:PackageFile)=>skillAssetContent(f.content);
export async function storeSkillPackage(p:SkillPackage):Promise<SkillPackage>{
 return {...p,files:await externalizeSkillFiles(p.files)};
}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
export function validPackagePath(p:string){return !!p&&p.length<=180&&!p.startsWith('/')&&!p.includes('\\')&&!/[\x00-\x1f:]/.test(p)&&p.split('/').every(x=>!!x&&x!=='.'&&x!=='..'&&!x.startsWith('.'))}
export function packageSlug(name:string){const slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60).replace(/-+$/,'');return slug||'skill-'+Array.from(encoder.encode(name)).reduce((h,b)=>(Math.imul(h,31)+b)>>>0,0).toString(36)}
function bytes(f:PackageFile):Uint8Array{
 const content=packageFileContent(f);
 if(f.encoding==='utf8')return encoder.encode(content);
 const pad=content.indexOf('=');
 if(f.encoding!=='base64'||content.length%4!==0||/[^A-Za-z0-9+/=]/.test(content)||(pad>=0&&(content.length-pad>2||/[^=]/.test(content.slice(pad)))))throw Error('文件编码无效');
 return Uint8Array.from(atob(content),c=>c.charCodeAt(0));
}
function base64(b:Uint8Array){let s='';for(let i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return btoa(s)}
export function fileFromBytes(path:string,data:Uint8Array):PackageFile{
 try{const content=decoder.decode(data);if(!content.includes('\0'))return {path,encoding:'utf8',content}}catch{/* Binary file */}
 return {path,encoding:'base64',content:base64(data)};
}
export function makeSkillPackage(name:string,description:string,instruction:string,extra:PackageFile[]=[]):SkillPackage{
 const slug=packageSlug(name),main='---\nname: '+slug+'\ndescription: '+JSON.stringify(description||name)+'\n---\n\n'+instruction.trim()+'\n';
 return {slug,files:[{path:'SKILL.md',encoding:'utf8',content:main},...extra.filter(f=>f.path!=='SKILL.md')]};
}
export function readSkillMain(p:SkillPackage):{slug:string;description:string;instruction:string}{
 const f=p.files.find(f=>f.path==='SKILL.md');if(!f||f.encoding!=='utf8')throw Error('缺少文本 SKILL.md');
 const m=packageFileContent(f).replace(/\r\n/g,'\n').match(/^---\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);if(!m)throw Error('SKILL.md 需要 YAML 元数据和正文');
 const field=(key:string)=>{const lines=m[1].split('\n'),i=lines.findIndex(x=>x.startsWith(key+':'));if(i<0)return '';const value=lines[i].slice(key.length+1).trim();if(/^[>|][+-]?$/.test(value)){const block:string[]=[];for(let j=i+1;j<lines.length&&/^\s/.test(lines[j]);j++)block.push(lines[j].trim());return block.join(value[0]==='>'?' ':'\n').trim()}try{const v=JSON.parse(value);return typeof v==='string'?v:value}catch{return value.startsWith("'")&&value.endsWith("'")?value.slice(1,-1).replace(/''/g,"'"):value}};
 const slug=field('name'),description=field('description'),instruction=m[2].trim();
 if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>64||!description||description.length>1024||!instruction||instruction.length>4000)throw Error('请检查 name、description 和正文（正文最多 4000 字）');
 return {slug,description,instruction};
}
export function packageIssue(p:SkillPackage):string{
 try{
  if(!p||!Array.isArray(p.files)||p.files.length>packageLimits.files||!p.files.length)return '技能包文件数量无效';
  const paths=new Set<string>();let total=0;
  for(const f of p.files){if(!validPackagePath(f.path)||paths.has(f.path.toLowerCase())||typeof f.content!=='string')return '文件路径无效或重复';paths.add(f.path.toLowerCase());const n=bytes(f).length;total+=n;if(n>packageLimits.fileBytes)return '单文件超过 10 MB'}
  if([...paths].some(p=>p.split('/').slice(0,-1).some((_,i)=>paths.has(p.split('/').slice(0,i+1).join('/')))))return '文件路径与目录名称冲突';
  if(total>packageLimits.bytes)return '技能包解压后超过 30 MB';
  const main=readSkillMain(p);if(main.slug!==p.slug)return '技能名称标识须与 SKILL.md 中的 name 一致';
  return '';
 }catch(e){return e instanceof Error?e.message:'技能包无效'}
}
export function syncSkillMain(p:SkillPackage,description:string,instruction:string):SkillPackage{
 const f=p.files.find(f=>f.path==='SKILL.md');if(!f||f.encoding!=='utf8')return p;
 const old=readSkillMain(p);if(old.description===description&&old.instruction===instruction.trim())return p;
 const normalized=packageFileContent(f).replace(/\r\n/g,'\n'),match=normalized.match(/^---\n([\s\S]*?)\n---\s*\n/);if(!match)return p;
 const lines=match[1].split('\n');if(old.description!==description){const i=lines.findIndex(x=>x.startsWith('description:'));if(i>=0){let end=i+1;while(end<lines.length&&/^\s/.test(lines[end]))end++;lines.splice(i,end-i,'description: '+JSON.stringify(description||p.slug))}else lines.push('description: '+JSON.stringify(description||p.slug))}
 const main='---\n'+lines.join('\n')+'\n---\n\n'+instruction.trim()+'\n';
 return {...p,files:p.files.map(x=>x.path==='SKILL.md'?{...x,content:main}:x)};
}
export function versionPackage(next:SkillPackage,previous?:SkillPackage):SkillPackage{
 if(!previous)return {...next,versions:[]};
 if(JSON.stringify([next.slug,next.files])===JSON.stringify([previous.slug,previous.files]))return {...next,versions:previous.versions||[]};
 const versions=previous.versions||[],number=(versions[0]?.number||0)+1;
 return {...next,versions:[{number,time:new Date().toISOString(),slug:previous.slug,files:previous.files},...versions].slice(0,3)};
}
export function exportSkillPackage(p:SkillPackage):Uint8Array{
 const issue=packageIssue(p);if(issue)throw Error(issue);
 const zip=zipSync(Object.fromEntries(p.files.map(f=>[p.slug+'/'+f.path,bytes(f)])));
 if(zip.length>packageLimits.zipBytes)throw Error('导出 ZIP 超过 10 MB，请减少附件后重试');
 return zip;
}
export function importSkillPackage(raw:Uint8Array):SkillPackage{
 if(raw.length>packageLimits.zipBytes)throw Error('ZIP 超过 10 MB');
 let total=0,count=0;const seen=new Set<string>();
 const entries=unzipSync(raw,{filter:f=>{
  if(f.name.endsWith('/'))return false;
  if(!validPackagePath(f.name)||seen.has(f.name.toLowerCase())||++count>packageLimits.files||f.originalSize>packageLimits.fileBytes||(total+=f.originalSize)>packageLimits.bytes)throw Error('ZIP 路径重复、无效或解压大小超出限制');seen.add(f.name.toLowerCase());
  return true;
 }});
 const paths=Object.keys(entries);let prefix='';
 if(!paths.includes('SKILL.md')){const roots=new Set(paths.map(x=>x.split('/')[0]));if(roots.size!==1)throw Error('ZIP 应包含一个技能根目录');prefix=[...roots][0]+'/';}
 const files=paths.map(path=>fileFromBytes(path.slice(prefix.length),entries[path]));
 const p:SkillPackage={slug:'',files};p.slug=readSkillMain(p).slug;
 if(prefix&&prefix!==p.slug+'/')throw Error('技能根目录名称须与 SKILL.md 的 name 一致');
 const issue=packageIssue(p);if(issue)throw Error(issue);return p;
}
export function packageFileBytes(f:PackageFile){return bytes(f)}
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
