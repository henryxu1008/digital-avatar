import {useId,useRef} from 'react';
import {courseDisplayLabel} from './course-display';
import type {Store,User} from './identity';
import {courseIds} from './identity';
import {enabledServiceCategories,serviceCategories,validTokenRate,serviceCost} from './service-policy';
import type {ServicePolicy} from './service-policy';
import {hasPricedModels,validModelPointRates} from './model-point-pricing';
import {configuredModel} from './model-connection';
export const blankPolicy=(store?:Store):ServicePolicy=>({category:store?enabledServiceCategories(store)[0]||'':serviceCategories[0],inputRate:'',outputRate:'',freeCourseIds:[],...(store&&hasPricedModels(store)?{pricingMode:'model' as const}:{})});
export function ServicePolicyFields({store,user,value,onChange,lockedCourseId,publicOnly=false,friendlyPricing=false}:{store:Store;user:User;value:ServicePolicy;onChange:(p:ServicePolicy)=>void;lockedCourseId?:number;publicOnly?:boolean;friendlyPricing?:boolean}){
 const courses=user.role==='教师端'?store.courses.filter(c=>courseIds(store,user).includes(c.id)):[];
 const categories=enabledServiceCategories(store);
 return <><label className="field">业务分类<select required value={categories.includes(value.category)?value.category:''} onChange={e=>onChange({...value,category:e.target.value})}>{!categories.includes(value.category)&&<option value="">请选择启用分类</option>}{categories.map(c=><option key={c}>{c}</option>)}</select></label>
 {!categories.length&&<p role="alert">暂无启用分类，请联系管理员启用分类后再发布服务。</p>}
 {publicOnly?<p className="muted">发布范围 · 公开服务（需管理员审核）</p>:courses.length>0&&<>{lockedCourseId!==undefined?<p className="muted">发布范围 · 课程专属 · {courses.find(c=>c.id===lockedCourseId)?.name||'授权已失效'}</p>:<label className="field">发布范围<select value={value.courseId??''} onChange={e=>onChange({...value,courseId:e.target.value?Number(e.target.value):undefined,freeCourseIds:[]})}><option value="">公开服务（需审核）</option>{courses.map(c=><option key={c.id} value={c.id}>课程专属 · {courseDisplayLabel(store,c)}</option>)}</select></label>}
 </>}
 {friendlyPricing?<FriendlyServicePricing store={store} value={value} onChange={onChange}/>:<>
 <label className="field">计费方式<select value={value.pricingMode||'product'} onChange={e=>onChange({...value,pricingMode:e.target.value as 'model'|'product'})}>
  <option value="product">服务单独定价</option><option value="model" disabled={!hasPricedModels(store)}>使用模型积分费率</option></select></label>
 {!hasPricedModels(store)&&<p className="muted">暂无已启用且配置积分费率的文本模型。管理员可在模型目录完成配置后使用此方式。</p>}
 {value.pricingMode==='model'?<p className="muted">每轮按实际调用模型的积分费率结算，发送前展示当前模型费率。</p>:<>
 <label className="field">输入费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.inputRate&&!validTokenRate(value.inputRate)} value={value.inputRate} onChange={e=>onChange({...value,inputRate:e.target.value})}/></label>
 <label className="field">输出费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.outputRate&&!validTokenRate(value.outputRate)} value={value.outputRate} onChange={e=>onChange({...value,outputRate:e.target.value})}/></label>
 {(value.inputRate&&!validTokenRate(value.inputRate)||value.outputRate&&!validTokenRate(value.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}</>}
 <p className="muted">所有会话按 Token 计费。课程专用积分可用于对应课程，公开服务使用共享积分。</p></>}</>
}

function FriendlyServicePricing({store,value,onChange}:{store:Store;value:ServicePolicy;onChange:(p:ServicePolicy)=>void}){
 const group=useId();
 const inputRef=useRef<HTMLInputElement>(null);
 const model=value.pricingMode==='model',available=hasPricedModels(store);
 const models=store.models.filter(m=>m.enabled&&configuredModel(m)&&validModelPointRates(m.pointRates));
 const valid=validTokenRate(value.inputRate)&&validTokenRate(value.outputRate);
 const example=valid?serviceCost(value,500,1000):undefined;
 return <div className="friendly-pricing">
  <fieldset><legend>积分如何收取</legend><p>每轮对话按提问和回答的文本量扣除积分，内容越长，消耗可能越多。</p>
   <label className={'pricing-choice '+(model?'selected':'')}><input type="radio" name={group} checked={model} disabled={!available&&!model} onChange={()=>onChange({...value,pricingMode:'model'})}/><span><b>跟随平台模型费率</b><small>由平台按实际调用的模型定价，无需自己填写费率。{!available?' 需管理员先配置模型费率。':''}</small></span></label>
   <label className={'pricing-choice '+(!model?'selected':'')}><input type="radio" name={group} checked={!model} onChange={()=>onChange({...value,pricingMode:'product'})}/><span><b>自行设置服务费率</b><small>为提问和回答分别设置积分费率，适合需要自主定价的服务。</small></span></label>
  </fieldset>
  {model?<div className="pricing-explanation"><b>无需填写费率</b><p>实际费率随调用模型确定，使用者发送消息前可查看当前费率。</p>
   {!available&&<p role="alert">当前没有可用的模型费率，请选择自行设置或联系管理员。</p>}
   {!!models.length&&<details><summary>查看平台模型费率</summary>{models.map(m=><p key={m.id}>{m.name} · 提问 {m.pointRates!.inputRate} / 回答 {m.pointRates!.outputRate} 积分每 1000 Token</p>)}</details>}
  </div>:<>
   <div className="pricing-rates">
    <label className="field">提问费率<input ref={inputRef} aria-label="提问费率" inputMode="decimal" maxLength={9} required aria-invalid={!!value.inputRate&&!validTokenRate(value.inputRate)} value={value.inputRate} placeholder="例如 1" onChange={e=>onChange({...value,inputRate:e.target.value})}/><small>每 1000 Token 的积分</small></label>
    <label className="field">回答费率<input aria-label="回答费率" inputMode="decimal" maxLength={9} required aria-invalid={!!value.outputRate&&!validTokenRate(value.outputRate)} value={value.outputRate} placeholder="例如 2" onChange={e=>onChange({...value,outputRate:e.target.value})}/><small>每 1000 Token 的积分</small></label>
   </div>
   {(value.inputRate&&!validTokenRate(value.inputRate)||value.outputRate&&!validTokenRate(value.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}
   <div className="pricing-explanation" aria-live="polite"><b>一轮对话示例</b><p>假设提问 500 Token、回答 1000 Token，{example===undefined?'填写两项费率后显示预计积分。':'约消耗 '+example.toFixed(4)+' 积分。'}</p></div>
   {!value.inputRate&&!value.outputRate&&<div className="pricing-example-action"><button type="button" onClick={()=>{onChange({...value,inputRate:'1',outputRate:'2'});requestAnimationFrame(()=>inputRef.current?.focus())}}>填入示例费率（1 / 2）</button><small>示例值可修改，提交前请确认费率。</small></div>}
  </>}
  <details><summary>Token 是什么？</summary><p>Token 是模型处理文本的计量单位，和字数不完全相同。提问用量还可能包含发送给模型的历史对话、指令和参考资料。示例仅用于理解费率，实际用量以每轮计量为准。</p></details>
  <p className="pricing-wallet">公开服务使用共享积分，结算后按平台分成规则分配收益。</p>
 </div>;
}
