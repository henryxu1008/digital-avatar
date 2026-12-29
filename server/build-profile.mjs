import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const filename='deployment-profile.json';
const modes=['campus','remote','demo'];

// Match the first component of an asset path relative to public/ or dist/.
// Use the same boundary for the build and for resolved HTTP filenames.
export const studioVectorAsset=name=>/^studio-vectors[. ]*(?:[\\/]|$)/i.test(name);

// Use Vite's resolved environment, including the selected mode's .env files.
// A later change to the service environment cannot change a built browser.
export function buildProfile(){
 let profile;
 return {
  name:'deployment-profile',apply:'build',
  configResolved({env,base}){
   const mode=env.VITE_TEACHING_MODE||'demo';
   if(!modes.includes(mode))throw Error('VITE_TEACHING_MODE 必须为 campus、remote 或 demo');
   profile={mode,staticPreview:env.VITE_STATIC_PREVIEW==='true',base};
  },
  generateBundle(options,bundle){
   profile.entries=Object.values(bundle).filter(file=>file.type==='chunk'&&file.isEntry).map(file=>file.fileName);
   this.emitFile({type:'asset',fileName:filename,source:JSON.stringify(profile)});
  }
 };
}

export async function readBuildMode(dist=fileURLToPath(new URL('../dist/',import.meta.url)),checkFiles=false){
 const index=checkFiles?await readFile(join(dist,'index.html'),'utf8'):undefined;
 if(checkFiles&&!index.trim())throw Error('前端页面为空');
 let raw;
 try{raw=await readFile(join(dist,filename),'utf8')}
 catch(error){
  // Older bundles cannot be used to opt out of the teaching dependency.
  if(error.code==='ENOENT')return undefined;
  throw error;
 }
 let data;
 try{data=JSON.parse(raw)}catch{}
 if(!modes.includes(data?.mode)||typeof data.staticPreview!=='boolean')
  throw Error('构建模式标记无效，请重新构建');
 if(data.staticPreview)throw Error('静态预览不能用作自托管平台构建');
 if(!['/','./',''].includes(data.base))throw Error('自托管平台需要在根路径构建前端');
 if(!Array.isArray(data.entries)||!data.entries.length||
  data.entries.some(name=>typeof name!=='string'||!/^assets\/[^/\\]+\.js$/.test(name)))
  throw Error('缺少前端入口标记，请重新构建');
 if(checkFiles)for(const name of data.entries){
  const entry=await stat(join(dist,name));
  if(!entry.isFile()||!entry.size||!index.includes(name))throw Error('前端入口与构建标记不一致');
 }
 return data.mode;
}
