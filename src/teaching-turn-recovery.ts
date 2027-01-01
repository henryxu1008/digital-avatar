import type {TeacherTaskPrepRef,TeacherTaskPrepStage} from '../shared/teacher-tasks.ts';
import type {TeachingTurnInput,TeachingCoverageScope,TeachingContinuationContext,PrepDraftContext} from './teaching-intelligence.ts';

// The question shown in a QA draft is the student's original question. The
// gateway input also includes the teacher's instruction, so retain both.
type TeachingContext={
 prepDraft?:PrepDraftContext;prepRef?:TeacherTaskPrepRef;prepStage?:TeacherTaskPrepStage;coverageScope?:TeachingCoverageScope;studyInsightData?:Record<string,unknown>;
 recentContext?:(TeachingContinuationContext&{continueRequested?:boolean})[];
};
export type TeachingRequest = Omit<TeachingTurnInput,'result'> & TeachingContext & {userId:string;prompt:string};
export type PendingTeachingRequest = TeachingRequest & {revision:number;startedAt:number;attempt:number};
type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;

export const teachingRequestKey=(userId:string,courseId:number)=>
 'digital-avatar:teaching-request:v1:'+encodeURIComponent(userId)+':'+courseId;

export function teachingInput(request:Pick<TeachingRequest,'prompt'|'mode'|'hits'>&TeachingContext){
 const {mode,hits,coverageScope,studyInsightData,prepDraft,recentContext,prepStage,prepRef}=request;
 const materials=coverageScope?[...new Set(hits.map(hit=>hit.material))]:undefined;
 return JSON.stringify({question:request.prompt,mode,...(prepStage?{prepStage}:{}),...(prepRef?{prepRef}:{}),
  ...(coverageScope?{coverageScope}:{}),...(mode==='学情分析'&&studyInsightData?{studyInsightData}:{}),
  sources:hits.map((h,i)=>({id:'D'+(i+1),material:materials?'资料'+(materials.indexOf(h.material)+1):h.material,section:h.label,text:h.excerpt})),
  ...(recentContext?.length?{recentContext:recentContext.slice(-3)}:{}),
  ...(mode==='备课'&&prepDraft?{...(prepDraft.lessonDraft?{currentLessonDraft:prepDraft.lessonDraft.slice(0,20000)}:{}),previousReview:prepDraft.review.slice(0,8000)}:{})
 });
}

// Match the gateway's receipt digest. Reading a receipt never uploads a prior
// question, student work, course excerpt or stale class summary a second time.
export async function teachingReceiptQuery(request:Pick<PendingTeachingRequest,'id'|'modelId'|'revision'|'courseId'|'mode'|'prompt'|'hits'>&TeachingContext){
 const {id,modelId,revision,courseId}=request;
 const body=JSON.stringify(['course-ai-teaching',modelId,revision,courseId,teachingInput(request)]);
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 return {id,modelId,revision,courseId,digest};
}

export function pendingTeachingRequest(storage:StorageLike,userId:string,courseId:number):PendingTeachingRequest|null{
 const raw=storage.getItem(teachingRequestKey(userId,courseId));
 if(raw===null)return null;
 let r:PendingTeachingRequest|undefined;
 try{r=JSON.parse(raw)}catch{/* Never interpret a damaged journal as an empty slot. */}
 if(!r||r.userId!==userId||r.courseId!==courseId||typeof r.id!=='string'||!/^[-\w]{16,80}$/.test(r.id)||
  !Number.isSafeInteger(r.startedAt)||!Number.isSafeInteger(r.modelId)||!Number.isSafeInteger(r.revision)||!Number.isSafeInteger(r.attempt)||r.attempt<1||
  typeof r.modelFingerprint!=='string'||!['备课','出题','答疑','批阅','学情分析','实验验收'].includes(r.mode)||
  (r.mode==='实验验收'?(!r.experiment?.runId||!r.experiment.submittedAt||r.hits?.length||r.studyInsightKind!==undefined):r.experiment!==undefined)||
  typeof r.prompt!=='string'||!r.prompt.trim()||typeof r.question!=='string'||!r.question.trim()||
  (r.qaRequest?r.mode!=='答疑'||r.qaRequest.question!==r.question||!Array.isArray(r.qaRequest.requestIds):r.question!==r.prompt)||
  !Array.isArray(r.hits)||r.hits.some(h=>!h||[h.assetId,h.material,h.label,h.excerpt].some(v=>typeof v!=='string')))
  throw Error('上次教学请求记录损坏，请先核对积分用量。');
 return r;
}

// Only an explicit retry of the same request after an "unknown" lookup can
// reuse an ID. The gateway's Redis receipt lives for 24 hours from settlement.
export function reserveTeachingRequest(storage:StorageLike,request:TeachingRequest,revision:number,retry:PendingTeachingRequest|null,now=Date.now()){
 const {userId,courseId}=request,previous=pendingTeachingRequest(storage,userId,courseId);
 if(!previous&&!retry){
  storage.setItem(teachingRequestKey(userId,courseId),JSON.stringify({...request,revision,startedAt:now,attempt:1}));
  return;
 }
 if(!previous||!retry||previous.id!==request.id||!sameAttempt(previous,retry))throw Error('教学请求状态已变化，请核对上次请求后再发送。');
 if(now<previous.startedAt||now-previous.startedAt>=86400000)throw Error('已超出回执保留时间，请核对积分用量，避免重复扣费。');
 if(previous.modelId!==request.modelId||previous.modelFingerprint!==request.modelFingerprint||previous.revision!==revision||
  previous.studyInsightKind!==request.studyInsightKind||previous.question!==request.question||
  previous.homeworkWorkId!==request.homeworkWorkId||JSON.stringify(previous.studyInsightTarget)!==JSON.stringify(request.studyInsightTarget)||
  JSON.stringify(previous.experiment)!==JSON.stringify(request.experiment)||
  JSON.stringify(previous.qaRequest)!==JSON.stringify(request.qaRequest)||JSON.stringify(previous.hits)!==JSON.stringify(request.hits)||
  teachingInput(previous)!==teachingInput(request))
  throw Error('问题、模型或资料已变化，请先处理上次教学请求。');
 // Invalidate any other tab's "unknown" observation. The original receipt
 // expiry and billing ID do not change when retrying delivery.
 storage.setItem(teachingRequestKey(userId,courseId),JSON.stringify({...previous,attempt:previous.attempt+1}));
}

export function sameAttempt(current:PendingTeachingRequest|null,reviewed:PendingTeachingRequest){
 return current?.id===reviewed.id&&current.attempt===reviewed.attempt;
}

export function clearTeachingRequest(storage:StorageLike,request:TeachingRequest){
 const {id,userId,courseId}=request;
 if(pendingTeachingRequest(storage,userId,courseId)?.id===id)storage.removeItem(teachingRequestKey(userId,courseId));
}

// Critical sections only cover local reads/writes, never network latency.
export async function withTeachingLock<T>(userId:string,courseId:number,write:()=>T):Promise<T>{
 if(navigator.locks)return navigator.locks.request(teachingRequestKey(userId,courseId),write);
 return write();
}
