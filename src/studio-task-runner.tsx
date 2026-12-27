import {useEffect,useLayoutEffect,useRef,type Dispatch,type SetStateAction} from 'react';
import {SESSION_KEY,STORE_KEY,type Store,type User} from './identity';
import {persistEditorStore} from './local-persistence';
import {loadCourseFile} from './course-files';
import {generateStudentStudio} from './student-studio-ai';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {studioTasksFor,startStudioTask,failStudioTask,completeAIStudioCards} from './studio-tasks';
import {runningTask,runEvent,setStudioRun,batchTitles} from './studio-batch-state';
import {runStudioBatch} from './studio-batch-client';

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
  function active(){
   signal.throwIfAborted();
   if(sessionStorage.getItem(SESSION_KEY)!==user.id)throw Error('登录账号已变化，请使用原账号核对。');
   return latest.current.store;
  }
  function current(){
   const store=active();
   return {store,task:runningTask(store,user,id!,attempt!)};
  }
  function commit(value:Store){
   const previous=active();
   if(value===previous)return;
   if(!localStorage.getItem(STORE_KEY))throw Error('本地记录不可用，请刷新后核对。');
   persistEditorStore(value,previous);
   latest.current.store=value;
   setStore(value);
  }
  async function execute(){
   const base=active(),task=studioTasksFor(base,user).find(t=>t.id===id);
   if(!task||task.status==='已完成'||task.status==='失败'||Math.max(1,task.attempts)!==attempt)return;
   if(task.status==='待生成')commit(startStudioTask(base,user,task.id));
   if((task.kind==='自测题'||task.kind==='记忆闪卡')&&current().task.batchVersion!==1)
    throw Error('旧版任务缺少步骤回执，请先核对积分用量，再决定是否重试。');
   const course=current().store.courses.find(c=>c.id===task.courseId)!;
   const files=await Promise.all(task.materials.map(async name=>{
    const asset=course.materialAssets?.[name];
    if(!asset||asset.id!==task.versions[name])throw Error('资料已变更：'+name);
    return {name,assetId:asset.id,sections:(await loadCourseFile(asset)).sections};
   }));
   if(task.kind==='自测题'||task.kind==='记忆闪卡'){
    await runStudioBatch({user,signal,current,commit},files);
   }else{
    const generated=await generateStudentStudio(current().store,user,task.courseId,task.mode,task.kind,files,task.id,signal);
    const live=current().store;
    const completed=completeAIStudioCards(live,user,task.id,generated.output,generated.model.id,generated.result);
    if(completed===live)throw Error('资源未保存，请核对积分和课程授权。');
    commit(completed);
   }
  }
  function failed(error:unknown){
   if(signal.aborted)return;
   const message=error instanceof Error?error.message:'生成失败';
   try{
    const {task,store}=current(),run=task.run;
    const stopped=run&&run.backend!=='queue'?setStudioRun(store,user,task,runEvent(run,'failed',batchTitles(task).length+1)):store;
    commit(failStudioTask(stopped,user,task.id,message));
   }catch{
    // Keep the last durable pending ID intact. Never overwrite another tab
    // or start a new paid request in order to handle a local write failure.
    latest.current.notify('生成记录未保存，请检查本地存储并刷新核对。');
   }
   if(remoteAccountCredits)creditsChanged();
  }
  // Let the owning app persist the initial draft before the first compare-and-save.
  void Promise.resolve().then(()=>navigator.locks?
   navigator.locks.request('studio:'+user.id,{signal},execute):execute()).catch(failed);
  return ()=>controller.abort();
 },[id,attempt,user.id,setStore]);
 return null;
}
