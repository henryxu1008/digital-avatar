import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProduct,TrainingProductInput} from './training-commerce';
import type {MarketEntry,MarketMessage} from './market-conversations';
import {personalitySnapshot} from './avatar-personality';
import type {PersonalitySnapshot} from './avatar-personality';
import {grsaiMarketMessages,grsaiMarketModels} from './grsai-market';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import './product-personality-preview.css';

export function PersonalitySummary({personality}:{personality:PersonalitySnapshot}){
 return <div className="personality-summary"><p className="muted">人格版本 · {personality.version}</p>
 <dl>{([['身份设定',personality.identity],['价值观',personality.values],['沟通风格',personality.style],['行为边界',personality.boundaries]]).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>;
}

export function ProductPersonalityPreview({store,user,product}:{store:Store;user:User;product:TrainingProductInput}){
 const avatar=store.personal[user.id]?.avatars.find(a=>a.id===product.avatarId);
 const [question,setQuestion]=useState(''),[messages,setMessages]=useState<MarketMessage[]>([]),[modelId,setModelId]=useState(0),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 const signature=JSON.stringify([product.avatarId,product.skillId,product.name,product.description,product.policy,avatar?.identity,avatar?.values,avatar?.style,avatar?.boundaries]);
 useEffect(()=>{abort.current?.abort();abort.current=null;setMessages([]);setBusy(false);setError('')},[signature]);
 if(!avatar)return <p className="muted">选择分身后可查看继承的人格。</p>;
 const personality=personalitySnapshot(avatar);
 const item:TrainingProduct={...product,id:product.id||'preview',status:'草稿',updatedAt:'preview',personality};
 const entry:MarketEntry={key:'preview',name:product.name,intro:avatar.intro,kind:user.role==='教师端'?'教师分身':'学生分身',ownerId:user.id,avatarId:avatar.id,products:[item]};
 const models=grsaiMarketModels(store,{userId:user.id},entry,'课堂答疑');
 const model=models.find(m=>m.id===modelId)||models[0],connection=model&&modelConnection(model);
 async function test(){
  if(!model||!connection||!question.trim()||busy||!isLocalConnection(connection)&&(!key.trim()||!consent))return;
  const controller=new AbortController(),input=question.trim();abort.current=controller;setBusy(true);setError('');
  try{
   const history={id:'preview',principalId:user.id,agentKey:'preview',messages,updatedAt:''};
   const request=grsaiMarketMessages(store,entry,user.id,input,'课堂答疑',history,undefined,undefined,model.id);
   const result=await requestModelConnection(connection,model.name,key,request,controller.signal,false);
   if(!controller.signal.aborted){setMessages(old=>[...old,{id:crypto.randomUUID(),role:'用户',text:input},{id:crypto.randomUUID(),role:'分身',text:result.text}].slice(-12) as MarketMessage[]);setQuestion('')}
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'测试失败，请检查模型配置。')}
  finally{if(!controller.signal.aborted)setBusy(false);if(abort.current===controller)abort.current=null}
 }
 return <details className="personality-preview"><summary>查看继承人格与测试对话</summary>
 <PersonalitySummary personality={personality}/>
 <p className="muted">测试使用当前分身人格和所选技能，不创建订单，不扣平台积分。</p>
 {!models.length?<p className="muted">暂无适用模型。请检查管理员模型配置及技能类型。</p>:<>
 <label className="field">测试模型<select value={model?.id||''} onChange={e=>{setModelId(+e.target.value);setConsent(false);setKey('');setMessages([])}} disabled={busy}>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
 {connection&&!isLocalConnection(connection)&&<><label className="field">API Key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} disabled={busy}/></label>
 <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/> 同意将人格、商品说明和测试问题发送至所选模型服务，可能产生供应商费用。</label></>}
 {!!messages.length&&<div className="personality-test-log" role="log" aria-label="人格测试会话">{messages.map(m=><p key={m.id} role={m.role==='分身'?'status':undefined}><b>{m.role}</b> · {m.text}</p>)}<button type="button" disabled={busy} onClick={()=>setMessages([])}>清空测试会话</button></div>}
 <label className="field">测试问题<textarea maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="例如：请用一个案例解释本课程的核心概念。" disabled={busy}/></label>
 <button type="button" disabled={busy||!question.trim()||!!connection&&!isLocalConnection(connection)&&(!key.trim()||!consent)} onClick={()=>void test()}>{busy?'正在测试…':'发送测试'}</button>
 {error&&<p role="alert">{error}</p>}</>}
 </details>;
}
