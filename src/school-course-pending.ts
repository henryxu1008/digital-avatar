import type {Me} from '../shared/teaching-api.ts';

type Scope=Pick<Me,'school'|'role'|'userId'>;
type Pointer={id:string;at:number;action?:string};
const activeIds=new WeakMap<AbortSignal,string>();
const ttl=24*60*60*1000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Hints only, scoped even when two school issuers reuse a student ID. A tab
// never stores a prompt, answer, file, bearer or pricing decision here.
export const coursePointerKey=(me:Scope,course:number)=>'campus:course-turn:v1:'+encodeURIComponent(JSON.stringify([me.school,me.userId,me.role]))+':'+course;
export function rememberCourseTurn(me:Scope,course:number,id:string,action?:string,signal?:AbortSignal){
 if(!uuid.test(id)||signal?.aborted)return;
 if(signal)activeIds.set(signal,id);
 try{sessionStorage.setItem(coursePointerKey(me,course),JSON.stringify({id,at:Date.now(),...(action?{action}:{})}))}catch{/* storage may be disabled */}
}
export function pendingCourseTurn(me:Scope,course:number):Pointer|undefined{
 const key=coursePointerKey(me,course);
 try{
  const raw=sessionStorage.getItem(key);if(!raw)return;
  const p=JSON.parse(raw);
  if(typeof p.id!=='string'||!uuid.test(p.id)||!Number.isFinite(p.at)||p.at>Date.now()||Date.now()-p.at>ttl){
   sessionStorage.removeItem(key);return;
  }
  // The claim can only acknowledge this actor's opaque, exact paid-action key.
  if(p.action){const [prefix,school,role,owner,kind,digest]=JSON.parse(p.action);
   if(prefix!=='school-paid-v1'||school!==me.school||role!==me.role||owner!==me.userId||kind!=='course-ai-chat'||!/^[0-9a-f]{64}$/.test(digest))return;
  }
  return p;
 }catch{return}
}
export function forgetCourseTurn(me:Scope,course:number,id:string){
 try{if(pendingCourseTurn(me,course)?.id===id)sessionStorage.removeItem(coursePointerKey(me,course))}catch{/* optional */}
}
export function stopCourseObservation(me:Scope|undefined,course:number,signal?:AbortSignal){
 const id=signal&&activeIds.get(signal);
 if(me&&id)forgetCourseTurn(me,course,id);
}
// Calls never overlap. A failed read can never become a send. After two
// minutes the normal history/receipt controls remain available on focus.
export function observeCourseReceipt(read:(signal:AbortSignal)=>Promise<boolean>,signal:AbortSignal){
 let timer:ReturnType<typeof setTimeout>|undefined,delay=800,deadline=Date.now()+120000;
 const next=async()=>{
  if(signal.aborted)return;
  try{if(await read(signal))return}catch{/* transient transport or old server */}
  if(signal.aborted||Date.now()>=deadline)return;
  timer=setTimeout(()=>void next(),delay);delay=Math.min(10000,delay*2);
 };
 signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});void next();
}
