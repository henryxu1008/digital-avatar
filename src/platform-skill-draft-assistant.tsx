import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {creationMessages,directInstructionDraft,parseInstructionDraft} from './skill-creation';
import type {InstructionDraft} from './skill-creation';
import {creationPolicy} from './skill-creation-policy';
import {contentBlocked} from './content-safety';
import {platformDraftModel,platformDraftSignature} from './platform-skill-draft';
import type {GrsaiResult} from './grsai-client';

export type AssistantActivity={dirty:boolean;busy:boolean};
type Props={store:Store;user:User;startOpen?:boolean;initialRequest?:string;onApply:(d:InstructionDraft)=>boolean;
 onActivityChange:(state:AssistantActivity)=>void;
 onRecord:(modelId:number,request:string,result:GrsaiResult,signature:string)=>string};

export function PlatformSkillDraftAssistant({store,user,startOpen=false,initialRequest='',onApply,onRecord,onActivityChange}:Props){
 const [expanded,setExpanded]=useState(startOpen),[request,setRequest]=useState(initialRequest),[key,setKey]=useState('');
 const [preview,setPreview]=useState<InstructionDraft|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null),record=useRef(onRecord);record.current=onRecord;
 const route=platformDraftModel(store,user),model=route.model,connection=model&&modelConnection(model);
 const needsKey=!!connection&&!isLocalConnection(connection);
 const dirty=!!request.trim()||!!preview;
 useEffect(()=>{onActivityChange({dirty,busy})},[dirty,busy,onActivityChange]);
 useEffect(()=>()=>controller.current?.abort(),[]);
 function apply(){if(preview&&onApply(preview)){setExpanded(false);setKey('');setRequest('');setError('');setPreview(null)}}
 function direct(){
  if(preview&&!window.confirm('按原指令生成将替换当前预览，是否继续？'))return;
  try{if(contentBlocked(store,request,'对话输入'))throw Error('指令未通过内容安全规则。');
   setPreview(directInstructionDraft(request));setError('');
  }catch(e){setError(e instanceof Error?e.message:'无法创建草稿。')}
 }
 async function generate(){
  if(controller.current||!model||!connection||!request.trim()||needsKey&&!key.trim())return;
  if(contentBlocked(store,request,'对话输入')){setError('指令未通过内容安全规则。');return}
  if(!window.confirm((preview?'重新生成将替换当前预览。':'')+'将调用模型，供应商可能收取接口费用。是否继续？'))return;
  const signature=platformDraftSignature(store,user);
  const abort=new AbortController();controller.current=abort;setBusy(true);setError('');
  setPreview(null);
  try{
   const result=await requestModelConnection(connection,model.name,key,creationMessages(request,creationPolicy(store)),abort.signal,true);
   if(abort.signal.aborted)return;
   const draft=parseInstructionDraft(result.text);
   if(contentBlocked(store,result.text,'对话输出'))throw Error('草稿未通过内容安全规则。');
   const issue=record.current(model.id,request,result,signature);if(issue)throw Error(issue);
   setPreview(draft);setKey('');
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'生成失败，请重试。')}
  finally{if(controller.current===abort){controller.current=null;setBusy(false)}}
 }
 return <div className="cap-wide cap-draft-assistant">
  {!startOpen&&<button type="button" aria-expanded={expanded} onClick={()=>{if(!busy){setExpanded(!expanded);setError('')}}}>技能创建助手{!expanded&&dirty?' · 有未填入的草稿':''}</button>}
  {expanded&&<div className="cap-draft-body">
   <p className="muted">描述任务，生成名称、用途和执行说明。确认后仍可在下方编辑开放范围与参数，保存后才会发布到目录。</p>
   <label className="field">技能创建指令<textarea maxLength={4000} rows={4} disabled={busy} value={request} onChange={e=>{setRequest(e.target.value);setPreview(null);setError('')}} placeholder="例如：根据课程知识点生成练习题，并附参考答案和解析。"/></label>
   {model&&connection?<><p className="muted">生成模型：{model.name}。管理端调用不扣师生积分，供应商可能收取接口费用。</p>
    {needsKey&&<label className="field">模型 API Key（仅本次使用）<input type="password" autoComplete="off" disabled={busy} value={key} onChange={e=>setKey(e.target.value)}/><small>成功生成后清除密钥，重新生成时需再次输入。</small></label>}</>:<p className="muted">{route.error} 也可按原指令生成草稿。</p>}
   {error&&<p role="alert" className="cap-error">{error}</p>}
   {preview&&<div className="cap-draft-preview"><strong>草稿预览 · {preview.name}</strong><p>{preview.description}</p><p>{preview.instruction}</p>
    <button type="button" className="primary" onClick={apply}>填入技能表单</button></div>}
   <div className="cap-toolbar"><button type="button" disabled={busy||!request.trim()} onClick={direct}>按原指令生成草稿</button>
    {busy?<button type="button" onClick={()=>{controller.current?.abort();setError('已停止等待，供应商仍可能收取接口费用。')}}>停止等待</button>:
     <button type="button" className="primary" disabled={!model||!connection||!request.trim()||needsKey&&!key.trim()} onClick={()=>void generate()}>AI 生成草稿</button>}</div>
  </div>}
 </div>;
}
