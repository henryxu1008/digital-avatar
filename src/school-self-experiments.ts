import {selfPath,selfInput,selfReceipt,selfSnapshot,type SelfInput} from '../shared/self-experiment-api.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {Store} from './identity.ts';
import {type ExperimentTemplate,officialExperimentStatus} from './experiments.ts';
import type {SelfExperimentRun} from './self-experiments.ts';
import {actorKey,request,TeachingError,errorMessage} from './remote-teaching/client.ts';
import {fingerprintOf,reserveOperation} from './operation-receipt.ts';

export async function readSchoolSelf(me:Me,signal:AbortSignal){
 const {projects,runs}=await request(selfPath,selfSnapshot,me,signal);
 const experimentTemplates:ExperimentTemplate[]=[];
 for(const {id,project,revision,used,versions} of projects){
  if(project.lifecycle==='已删除')continue;
  experimentTemplates.push({...project,lifecycle:project.lifecycle,id,schoolOpen:{revision,used},teacherOnly:false,
   enabled:project.lifecycle==='已发布',archived:project.lifecycle==='已归档',
   versions:versions.map(({project,version,publishedAt})=>({...project,version,publishedAt,teacherOnly:false,
    teacherRewardPoints:0,rewardPoints:0}))});
 }
 const selfExperimentRuns:SelfExperimentRun[]=runs.map(r=>({...r,feedback:r.reviews.at(-1)?.feedback,
  completedAt:r.status==='已完成'?r.updatedAt:undefined}));
 return {experimentTemplates,selfExperimentRuns};
}

// A repeat after a lost response must carry the original key and revision.
// The journal stores only the digest, never project, review or result text.
export async function commitSchoolSelf(me:Me,input:SelfInput,refresh=true){
 const body=selfInput.parse(input);
 const at=Date.now(),scope='open:'+actorKey(me)+':'+await fingerprintOf(body);
 const intent=await reserveOperation(scope,at);
 const send=()=>request(selfPath,selfReceipt,me,undefined,{id:intent.id,command:{kind:'selfExperiment',body}});
 try{
  const ack=await send().catch(error=>{
   if(error instanceof TeachingError&&error.status<500)throw error;
   return send();
  });
  if(ack.requestId!==intent.id||input.id&&input.kind!=='claim'&&ack.id!==input.id||
    ack.revision!==(input.kind==='claim'?1:input.expectedRevision+1))throw Error('操作回执与请求不匹配。');
  await intent.confirm();
  if(refresh)window.dispatchEvent(new Event('school-experiments'));
  return ack;
 }catch(error){
  if(error instanceof TeachingError&&[401,403,404].includes(error.status))
   window.dispatchEvent(new Event('school-experiments'));
  throw Error(errorMessage(error));
 }
}

export function openProjectChange(before:Store,after:Store):SelfInput|undefined{
 if(before.school?.role!=='管理端')return;
 const changed=after.experimentTemplates?.find(t=>!before.experimentTemplates?.includes(t));
 const old=before.experimentTemplates?.find(t=>changed?t.id===changed.id:!after.experimentTemplates?.some(n=>n.id===t.id));
 const row=changed??old;
 if(!row||!old?.schoolOpen&&(!changed||changed.teacherOnly||changed.ownerId||changed.courseId!==undefined))return;
 if(old&&!old.schoolOpen||row.teacherOnly)throw Error('已建立的教学项目与自主项目不能相互转换，请另建项目。');
 const {title,guide,acceptance,references}=row;
 return {kind:'project',id:old?.id,expectedRevision:old?.schoolOpen?.revision??0,project:{title,guide,acceptance,references,
  lifecycle:changed?officialExperimentStatus(row):'已删除',openClaimLimit:row.openClaimLimit??0,openRewardPoints:row.openRewardPoints??0}};
}
