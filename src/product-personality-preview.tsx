import {translate as tr} from './i18n';
import {personalityFields} from './personality-fields';
import {providerKey} from './provider-catalog';
import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProduct,TrainingProductInput} from './training-commerce';
import type {MarketEntry,MarketMessage} from './market-conversations';
import {personalitySnapshot} from './avatar-personality';
import type {PersonalitySnapshot} from './avatar-personality';
import {grsaiMarketMessages,grsaiMarketModels} from './grsai-market';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import './product-personality-preview.css';
import type {Dispatch,SetStateAction} from 'react';
import {authorizeToken,tokenQuote,settleToken} from './token-accounting';
import {persistEditorStore} from './local-persistence';

export function PersonalitySummary({personality}:{personality:PersonalitySnapshot}){
 return <div className="personality-summary"><p className="muted">人格版本 · {personality.version}</p>
 <dl>{personalityFields.map(({key,label})=><div key={key}><dt>{tr(label)}</dt><dd>{personality[key]}</dd></div>)}</dl></div>;
}

export function ProductPersonalityPreview({store,user,product,setStore}:{store:Store;user:User;product:TrainingProductInput;setStore:Dispatch<SetStateAction<Store>>}){
 const avatar=store.personal[user.id]?.avatars.find(a=>a.id===product.avatarId);
 const [question,setQuestion]=useState(''),[messages,setMessages]=useState<MarketMessage[]>([]),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const abort=useRef<AbortController|null>(null);
 const latest=useRef(store);latest.current=store;
 useEffect(()=>()=>abort.current?.abort(),[]);
 const signature=JSON.stringify([product.avatarId,product.skillId,product.name,product.description,product.policy,avatar?.identity,avatar?.values,avatar?.style,avatar?.boundaries,store.models,store.modelRouting]);
 useEffect(()=>{abort.current?.abort();abort.current=null;setMessages([]);setBusy(false);setError('');setKey('');setConsent(false)},[signature]);
 if(!avatar)return <p className="muted">选择分身后可查看继承的人格。</p>;
 const personality=personalitySnapshot(avatar);
 const item:TrainingProduct={...product,id:product.id||'preview',status:'草稿',updatedAt:'preview',personality};
 const entry:MarketEntry={key:'preview',name:product.name,intro:avatar.intro,kind:user.role==='教师端'?'教师分身':'学生分身',ownerId:user.id,avatarId:avatar.id,products:[item]};
 const models=grsaiMarketModels(store,{userId:user.id},entry,'课堂答疑');
 const model=models[0],connection=model&&modelConnection(model);
 const billing=model&&tokenQuote(store,user,model.id,'个人');
 const effectiveKey=key||providerKey(user.id,model,false);
 async function test(){
  if(!model||!connection||!billing||!question.trim()||busy||!isLocalConnection(connection)&&(!effectiveKey.trim()||!consent))return;
  const auth=authorizeToken(latest.current,user,model.id,'服务人格测试','个人');
  if(!auth){setError('模型费率或积分余额不可用。');return}
  const controller=new AbortController(),input=question.trim();abort.current=controller;setBusy(true);setError('');
  try{
   const history={id:'preview',principalId:user.id,agentKey:'preview',messages,updatedAt:''};
   const request=grsaiMarketMessages(store,entry,user.id,input,'课堂答疑',history,undefined,undefined,model.id);
   const result=await requestModelConnection(connection,model.name,effectiveKey,request,controller.signal,true);
   if(!controller.signal.aborted){
    const current=latest.current,next=settleToken(current,user,auth,result);
    if(next===current){setError('本轮未结算，请检查模型配置和积分余额。');return}
    persistEditorStore(next,current);setStore(next);
    setMessages(old=>[...old,{id:crypto.randomUUID(),role:'用户',text:input},{id:crypto.randomUUID(),role:'分身',text:result.text}].slice(-12) as MarketMessage[]);setQuestion('')
   }
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'测试失败，请检查模型配置。')}
  finally{if(!controller.signal.aborted)setBusy(false);if(abort.current===controller)abort.current=null}
 }
 return <details className="personality-preview"><summary>查看继承人格与测试对话</summary>
 <PersonalitySummary personality={personality}/>
 <p className="muted">测试使用当前分身人格和所选技能。每轮按模型实际 Token 用量扣除个人积分。</p>
 {!models.length||!billing?<p className="muted">暂无已配置积分费率的适用模型，请联系管理员。</p>:<>
 <p className="muted">输入 {billing.rates.inputRate} / 输出 {billing.rates.outputRate} 积分 / 1000 Token · 余额 {billing.balance?.toFixed(4)}</p>
 <p className="muted">测试对话由平台自动匹配已开放的模型。</p>
 {connection&&!isLocalConnection(connection)&&<><label className="field">API Key<input type="password" autoComplete="off" value={key} placeholder={effectiveKey&&!key?"使用供应商密钥":""} onChange={e=>setKey(e.target.value)} disabled={busy}/></label>
 <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/> 同意将人格、服务说明和测试问题发送至所选模型服务，可能产生供应商费用。</label></>}
 {!!messages.length&&<div className="personality-test-log" role="log" aria-label="人格测试会话">{messages.map(m=><p key={m.id} role={m.role==='分身'?'status':undefined}><b>{m.role}</b> · {m.text}</p>)}<button type="button" disabled={busy} onClick={()=>setMessages([])}>清空测试会话</button></div>}
 <label className="field">测试问题<textarea maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="例如：请用一个案例解释本课程的核心概念。" disabled={busy}/></label>
 <button type="button" disabled={busy||!question.trim()||!billing.balance||!!connection&&!isLocalConnection(connection)&&(!effectiveKey.trim()||!consent)} onClick={()=>void test()}>{busy?'正在测试…':'发送测试'}</button>
 {error&&<p role="alert">{error}</p>}</>}
 </details>;
}
