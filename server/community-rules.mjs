import {createHash,timingSafeEqual} from 'node:crypto';
import {publicOutlineContent} from '../shared/studio-outline.mjs';
const fail=(status,message)=>Object.assign(Error(message),{status});
const id=v=>typeof v==='string'&&/^[-\w.:]{1,128}$/.test(v);
const text=(v,max)=>typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const canReview=a=>a?.role==='管理端'&&Array.isArray(a.permissions)&&a.permissions.some(p=>p==='content:review'||p==='*');
export {fail,id,text,canReview,sourceKey,publicRow};
 function sourceKey(owner,b){
  return createHash('sha256').update(JSON.stringify([owner,b.sourceId,b.kind,b.courseId||null,b.content])).digest('hex');
 }
 function publicRow(w){return {...w,content:publicOutlineContent(w.content,w.kind),sourceId:'',snapshotId:undefined,history:[],reviewReason:undefined,reviewedAt:undefined,reviewerId:undefined}}
export function checkRegistry(env,req,b){
  const key=env.LEARNING_SOURCE_REGISTRY_KEY,auth=req.headers.authorization||'',provided=auth.startsWith('Bearer ')?auth.slice(7):'';
  const digest=v=>createHash('sha256').update(v).digest();
  if(!key||key.length<32||!provided||!timingSafeEqual(digest(key),digest(provided)))throw fail(401,'需要可信学习服务凭据。');
  if(!b||!id(b.ownerId)||!id(b.sourceId)||!text(b.kind,80)||!text(b.content,100000)||
   b.courseId!==undefined&&(!Number.isSafeInteger(b.courseId)||b.courseId<1)||
   typeof b.enabled!=='boolean'||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)throw fail(400,'学习来源无效。');
}
export function snapshotInput(a,b){
    if(!['学生端','教师端'].includes(a.role)||!id(b.sourceId)||!text(b.content,100000)||!text(b.kind,80)||
     b.sourceType!==undefined&&!['学习产物','学习笔记','附件'].includes(b.sourceType)||
     b.sourceFileNames!==undefined&&(!Array.isArray(b.sourceFileNames)||b.sourceFileNames.length>5||b.sourceFileNames.some(x=>!text(x,200)))||
     b.courseId!==undefined&&(!Number.isSafeInteger(b.courseId)||b.courseId<1))throw fail(400,'快照内容无效。');
    const data={sourceId:b.sourceId,content:b.content,kind:b.kind,...(b.sourceType?{sourceType:b.sourceType}:{}),...(b.sourceFileNames?.length?{sourceFileNames:b.sourceFileNames}:{}),...(b.courseId?{courseId:b.courseId}:{})};
    return data;
}
export function publicationChange(actor,b,w,time,snap,safe,verified){
   if(b.action==='submit'||b.action==='draft'){
    const draft=b.action==='draft';
    if(!['学生端','教师端'].includes(actor.role)||w&&w.ownerId!==actor.sub)throw fail(403,'无提交权限。');
    if(w&&(!(draft?['草稿']:['草稿','审核未通过','已撤回']).includes(w.status)||b.expectedRevision!==w.serverRevision))throw fail(409,'作品状态已变化，请刷新。');
    if(!w&&b.expectedRevision!==0)throw fail(409,'作品版本无效。');
    const x=b.work;
    if(!snap||!x||snap.sourceId!==x.sourceId||snap.sourceType!==x.sourceType||JSON.stringify(snap.sourceFileNames||[])!==JSON.stringify(x.sourceFileNames||[])||snap.content!==x.content||snap.kind!==x.kind||snap.courseId!==x.courseId)throw fail(403,'请先保存本人学习内容快照。');
    if(!draft&&b.consent!==true||!x||!id(x.sourceId)||!text(x.title,80)||!text(x.description,1000)||!text(x.content,100000)||
     x.courseId!==undefined&&(!Number.isSafeInteger(x.courseId)||x.courseId<1)||x.kind!==undefined&&!text(x.kind,80))throw fail(400,'作品内容或授权无效。');
    const candidate={id:b.id,ownerId:actor.sub,sourceId:x.sourceId,...(x.sourceType?{sourceType:x.sourceType}:{}),...(x.sourceFileNames?.length?{sourceFileNames:x.sourceFileNames}:{}),snapshotId:snap.id,title:x.title.trim(),description:x.description.trim(),content:x.content,
     ...(x.kind?{kind:x.kind}:{}),...(x.courseId?{courseId:x.courseId}:{}),status:'待审核',
     history:[...(w?.history||[]),{status:'待审核',time}]};
    if(draft)return change({...candidate,status:'草稿',history:[]},'保存个人草稿');
    if(!safe(candidate))throw fail(422,'作品未通过公开内容安全规则。');
    return change(candidate,'提交公开审核');
   }else if(b.action==='withdraw'){
    if(!w||w.ownerId!==actor.sub||!['学生端','教师端'].includes(actor.role))throw fail(403,'无撤回权限。');
    if(!['待审核','已公开'].includes(w.status)||b.expectedRevision!==w.serverRevision)throw fail(409,'作品状态已变化，请刷新。');
    return change({...w,status:'已撤回',history:[...w.history,{status:'已撤回',time}]},'撤回公开');
   }else if(b.action==='review'){
    if(!canReview(actor))throw fail(403,'无作品审核权限。');
    if(!w||w.status!=='待审核'||b.expectedRevision!==w.serverRevision)throw fail(409,'作品状态已变化，请刷新。');
    if(typeof b.approved!=='boolean'||!text(b.reason,1000))throw fail(400,'请填写审核意见。');
    if(b.approved&&(!verified(w)||!safe(w)))throw fail(422,'作品未通过公开内容安全规则。');
    const status=b.approved?'已公开':'审核未通过',reason=b.reason.trim();
    return change({...w,status,reviewReason:reason,reviewedAt:time,reviewerId:actor.sub,history:[...w.history,{status,time,reason}]},status);
   }
   throw fail(400,'操作无效。');
   function change(work,action){
    return {work,action};
   }
}
