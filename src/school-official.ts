import {libraryGraphSchema,libraryListSchema,libraryPath,libraryVersionsSchema,type LibrarySummary} from '../shared/library-api.ts';
import type {Store} from './identity.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {OfficialKnowledge} from './official-knowledge.ts';
import {fileKind} from './course-file-meta.ts';
import {splitKnowledgeSections} from './personal-knowledge.ts';
import {request} from './remote-teaching/client.ts';
import {mapLimited,scan} from './school-private.ts';
import {uploadOriginal,writeLibrary,type AssetReadback} from './school-assets.ts';

export async function readOfficialLibraries(me:Me,signal:AbortSignal){
 const libraries=await scan<LibrarySummary>(me,libraryPath+'?scope=official',libraryListSchema,signal,r=>r.libraryId);
 return mapLimited(libraries,async (item):Promise<OfficialKnowledge>=>{
  const {libraryId:id,visibility,name,intro,updatedAt,enabled,revision}=item;
  const path=libraryPath+'/'+id;
  const [{model,entries},history]=await Promise.all([
   request(path,libraryGraphSchema,me,signal),me.role==='管理端'?request(path+'/versions?page=1&pageSize=1',libraryVersionsSchema,me,signal):undefined]);
  if(model.revision!==revision||me.role==='管理端'&&(history?.items[0]?.revision!==revision||!item.canEdit))
   throw Error('官方知识库已更新，请重新打开。');
  const updatedBy=history?.items[0].author??'';
  return {id,name,intro,visibility:visibility==='public'?'公开使用':'内部使用',enabled,knowledgeModel:model,
   updatedBy,updatedAt,createdAt:updatedAt,entries:entries.map(({file,...entry})=>{
    const kind=file&&fileKind(file.name);
    if(file&&!kind)throw Error('官方原件类型不受支持。');
    return {...entry,createdAt:updatedAt,updatedAt,updatedBy,hitCount:0,
     sections:splitKnowledgeSections([{label:'正文',text:entry.content}]),
     asset:file&&kind?{id:file.fileId,kind,originalName:file.name,size:file.size,publishedAt:updatedAt,
      school:{me:{school:me.school,userId:me.userId,role:me.role,name:'',courses:[]},resourceId:id,revision,official:true,file}}:undefined};
   })};
 });
}

// Material text displayed by a school admin must be resolved against the same
// current server graph/revision that owns the original, not copied from a past catalog.
export async function readOfficialText(me:Me,library:string,revision:number|undefined,id:string,signal:AbortSignal){
 if(me.role!=='管理端'||revision===undefined)throw Error('官方知识库已更新，请重新打开。');
 const {libraryId,scope,canEdit,model,entries}=await request(libraryPath+'/'+encodeURIComponent(library),libraryGraphSchema,me,signal);
 const found=entries.find(row=>row.id===id);
 if(libraryId!==library||scope!=='official'||!canEdit||model.revision!==revision||!found)throw Error('官方知识库已更新，请重新打开。');
 return found;
}

export async function commitOfficial(before:Store,after:Store,original?:File,reindex?:true){
 const me=before.school;
 if(!me||!before.officialKnowledge||me!==after.school)throw Error('请等待校方资料加载后再操作。');
 const prior=before.officialKnowledge,changed=after.officialKnowledge?.find(r=>!prior.includes(r));
 const old=prior.find(r=>changed?r.id===changed.id:!after.officialKnowledge?.some(n=>n.id===r.id));
 const row=changed??old;
 if(!row||old&&!old.knowledgeModel)throw Error('官方知识库已更新，请重新打开。');
 const readback:AssetReadback={signal:new AbortController().signal};
 const {signal}=readback;
 const entries=[];
 for(const {id,title,enabled,content,asset,indexLimited} of changed?.entries??[]){
  let file=asset?.school?.file;
  if(asset&&!file){
   if(!original||asset.originalName!==original.name||asset.size!==original.size)throw Error('请选择资料原件。');
   const {fileId,name,sha256,size,purpose}=await uploadOriginal(me,original,'knowledge',signal);
   file={fileId,name,sha256,size,purpose};
  }
  entries.push({id,title,enabled,content,file,indexLimited});
 }
 const model=changed?.knowledgeModel;
 await writeLibrary(me,old?.id,{scope:'official',expectedRevision:old?.knowledgeModel?.revision??0,name:row.name,intro:row.intro,
  catalog:true,reindex,visibility:changed?.visibility==='公开使用'?'public':'internal',enabled:!!changed?.enabled,
  archived:changed?undefined:true,entries,entities:model?.entities??[],relations:model?.relations??[]},readback);
 const officialKnowledge=await readOfficialLibraries(me,signal);
 await readback.finish?.();
 return {...before,officialKnowledge};
}
