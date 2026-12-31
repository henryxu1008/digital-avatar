import {useEffect,useLayoutEffect,useRef,type Dispatch,type SetStateAction} from 'react';
import {confirmAction} from './school-paid-action';
import {flushSync} from 'react-dom';
import {SESSION_KEY,type Store,type User} from './identity';
import {flushLearningWrites,isCurrentStore} from './local-persistence';
import {loadCourseSections} from './course-files';
import {sampleQuizFile} from './student-quiz-ai';
import {prepareOutline,sampleOutline} from './studio-outline-input';
import {generateStudentStudio} from './student-studio-ai';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {studioTasksFor,startStudioTask,failStudioTask,completeAIStudioCards,type StudioTask} from './studio-tasks';
import {runningTask,runEvent,setStudioRun,batchTitles} from './studio-batch-state';
import {runStudioBatch,runStudioDocument,runStudioCardDeck} from './studio-batch-client';
import {isCardDeckPlan} from '../shared/studio-batch.mjs';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
export function StudioTaskRunner({store,user,setStore,notify}:Props){
 const latest=useRef({store,notify});
 // A wallet refresh can suspend or be discarded. Async replies must only
 // compare against a committed snapshot, never a render in progress.
 useLayoutEffect(()=>{latest.current={store,notify}},[store,notify]);
 // Only drive one task per wallet. The oldest task keeps its place when
 // another task is created or an unrelated part of the store changes.
 const next=studioTasksFor(store,user).filter(t=>t.status==='待生成'||t.status==='生成中').at(-1);
 const id=next?.id,attempt=next&&Math.max(1,next.attempts);
 useEffect(()=>{
  if(!id||!attempt)return;
  const controller=new AbortController(),{signal}=controller;
  let expected:StudioTask|undefined;
  function active(){
   signal.throwIfAborted();
   if(store.school?latest.current.store.school!==store.school||store.school.userId!==user.id:sessionStorage.getItem(SESSION_KEY)!==user.id)throw Error('登录账号已变化，请使用原账号核对。');
   return latest.current.store;
  }
  function current(){
   const store=active();
   const task=runningTask(store,user,id!,attempt!);
   // A different tab can advance the very same attempt while a write or a
   // request is pending. Never replace its checkpoint with our older one.
   if(task!==expected&&JSON.stringify(task)!==JSON.stringify(expected))throw Error('生成记录已变化，请刷新后核对。');
   return {store,task};
  }
  function checkedStore(){
   const snapshot=active();
   if(!snapshot.school&&!isCurrentStore(snapshot))throw Error('本地记录不可用，请刷新后核对。');
   return snapshot;
  }
  async function beforeSend(){
   if(!store.school)await flushLearningWrites();
   checkedStore();
   current();
  }
  async function commit(value:Store){
   if(value===checkedStore())return;
   const previouslyQueued=expected?.run?.queued;
   expected=value.personal[user.id].studioTasks?.find(t=>t.id===id);
   // The root enqueues the transition in its layout effect. Wait for the
   // actual transaction too. A newer render may arrive while it is pending.
   flushSync(()=>setStore(value));
   if(value.school){
    // A locally prepared plan is not a server admission. Only acknowledge
    // the first validated worker view of this particular campus request.
    if(!previouslyQueued&&expected?.schoolIntent&&expected.run?.queued&&!expected.run.restored&&
     expected.status!=='失败'&&latest.current.store.school===value.school)latest.current.notify('已提交生成任务');
    if(expected?.schoolIntent&&expected.status==='已完成')await confirmAction(expected.schoolIntent,expected.id);
   }else await flushLearningWrites();
  }
  async function execute(){
   if(!store.school)await flushLearningWrites();
   const base=checkedStore(),task=studioTasksFor(base,user).find(t=>t.id===id);
   if(!task||task.status==='已完成'||task.status==='失败'||Math.max(1,task.attempts)!==attempt)return;
   expected=task;
   if(task.status==='待生成')await commit(startStudioTask(base,user,task.id));
   if((task.kind==='自测题'||task.kind==='记忆闪卡')&&current().task.batchVersion!==1)
    throw Error('旧版任务缺少步骤回执，请先核对积分用量，再决定是否重试。');
   const ctx={user,signal,current,commit,beforeSend};
   if(task.run?.backend==='queue'&&(task.run.restored||(task.templateVersion===2||isCardDeckPlan(task))&&(task.run.queued||attempt===1))){
    await runStudioBatch(ctx,[]);
    return;
   }
   const course=current().store.courses.find(c=>c.id===task.courseId)!;
   const files:ReturnType<typeof sampleQuizFile>[]=[];
   let plan:Awaited<ReturnType<typeof prepareOutline>>|undefined;
   let configuration:Awaited<ReturnType<typeof runStudioDocument>>;
   if(task.templateVersion===2){
    const sample=await sampleOutline(course,task,signal);
    const live=current();
    plan=await prepareOutline(live.store,user,live.task,sample);
    configuration=await runStudioDocument(ctx,plan);
    if(!configuration)return;
   }else{
    const focus=task.kind==='自测题'||task.kind==='记忆闪卡'?task.goal:undefined;
    for(const name of task.materials){
     signal.throwIfAborted();
     const asset=course.materialAssets?.[name];
     if(!asset||asset.id!==task.versions[name])throw Error('资料已变更：'+name);
     files.push(sampleQuizFile({name,assetId:asset.id,sections:await loadCourseSections(asset)},focus));
    }
   }
   if(task.kind==='自测题'||task.kind==='记忆闪卡'){
    await runStudioBatch(ctx,files);
   }else if(store.school&&isCardDeckPlan(task)){
    await runStudioCardDeck(ctx,files);
   }else{
    if(store.school)throw Error('当前任务需要平台生成队列和作品归档。');
    const generated=await generateStudentStudio(current().store,user,task.courseId,task.mode,task.kind,files,task.id,signal,beforeSend,plan,configuration);
    const live=current().store;
    const completed=completeAIStudioCards(live,user,task.id,generated.output,generated.model.id,generated.result,remoteAccountCredits);
    if(completed===live)throw Error('资源未保存，请核对积分和课程授权。');
    await commit(completed);
    if(remoteAccountCredits)creditsChanged();
   }
  }
  async function failed(error:unknown){
   if(signal.aborted)return;
   const message=error instanceof Error?error.message:'生成失败';
   try{
    const {task,store}=current(),run=task.run;
    const stopped=run&&run.backend!=='queue'?setStudioRun(store,user,task,runEvent(run,'failed',batchTitles(task).length+1)):store;
    await commit(failStudioTask(stopped,user,task.id,message));
   }catch{
    // Keep the last durable pending ID intact. Never overwrite another tab
    // or start a new paid request in order to handle a local write failure.
    latest.current.notify('生成记录未保存，请检查本地存储并刷新核对。');
   }
   if(remoteAccountCredits)creditsChanged();
  }
  // Keep ownership through the failure save so a waiting tab cannot race it.
  const drive=()=>execute().catch(failed);
  void Promise.resolve().then(()=>navigator.locks?
   navigator.locks.request('studio:'+user.id,{signal},drive):drive()).catch(failed);
  return ()=>controller.abort();
 },[id,attempt,user.id,setStore]);
 return null;
}
