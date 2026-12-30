import {marketEnabled} from './service-market-route';
import {useState} from 'react';
import {ServiceCategorySelect} from './service-category-select';
import {courseDisplayLabel} from './course-display';
import type {Store,User} from './identity';
import {courseIds} from './identity';
import {enabledServiceCategories,serviceCategories,validTokenRate,validMarkupMultiplier} from './service-policy';
import type {ServicePolicy} from './service-policy';
import {hasPricedModels,validModelPointRates} from './model-point-pricing';
import {configuredModel} from './model-connection';
import {creatorCharge,creatorRawBase,splitCreatorCharge,multiplierForTarget} from './creator-pricing';
import {commissionPolicy} from './settlement-policy';
export const blankPolicy=(store?:Store):ServicePolicy=>({category:store?enabledServiceCategories(store)[0]||'':serviceCategories[0],inputRate:'',outputRate:'',freeCourseIds:[],...(store&&hasPricedModels(store)?{pricingMode:'model' as const}:{})});
export function ServicePolicyFields({store,user,value,onChange,lockedCourseId,publicOnly=false,friendlyPricing=false}:{store:Store;user:User;value:ServicePolicy;onChange:(p:ServicePolicy)=>void;lockedCourseId?:number;publicOnly?:boolean;friendlyPricing?:boolean}){
 const courses=user.role==='教师端'?store.courses.filter(c=>courseIds(store,user).includes(c.id)):[];
 const categories=enabledServiceCategories(store);
 return <>{!marketEnabled&&<ServiceCategorySelect store={store} value={value.category} onChange={category=>onChange({...value,category})}/>}
 {!marketEnabled&&!categories.length&&<p role="alert">暂无启用分类，请联系管理员启用分类后再发布服务。</p>}
 {publicOnly?<p className="muted">发布范围 · 公开服务（需管理员审核）</p>:(!marketEnabled||lockedCourseId!==undefined)&&courses.length>0&&<>{lockedCourseId!==undefined?<p className="muted">发布范围 · 课程专属 · {courses.find(c=>c.id===lockedCourseId)?.name||'授权已失效'}</p>:<label className="field">发布范围<select value={value.courseId??''} onChange={e=>onChange({...value,courseId:e.target.value?Number(e.target.value):undefined,freeCourseIds:[]})}><option value="">公开服务（需审核）</option>{courses.map(c=><option key={c.id} value={c.id}>课程专属 · {courseDisplayLabel(store,c)}</option>)}</select></label>}
 </>}
 {!marketEnabled&&friendlyPricing?<FriendlyServicePricing store={store} value={value} onChange={onChange}/>:<>
 {!marketEnabled&&<label className="field">计费方式<select value={value.pricingMode||'product'} onChange={e=>onChange({...value,pricingMode:e.target.value as 'model'|'product'|'markup',...(e.target.value==='markup'?{multiplier:value.multiplier||'1.1',inputRate:'',outputRate:''}:{})})}>
  <option value="product">服务单独定价</option><option value="model" disabled={!hasPricedModels(store)}>使用模型积分费率</option><option value="markup">平台费率倍数</option></select></label>}
 {!marketEnabled&&!hasPricedModels(store)&&<p className="muted">暂无已启用且配置积分费率的文本模型。管理员可在模型目录完成配置后使用此方式。</p>}
 {value.pricingMode==='markup'?<CreatorMarkupFields store={store} value={value} onChange={onChange}/>:value.pricingMode==='model'?<p className="muted">每轮按实际调用模型的积分费率结算，发送前展示当前模型费率。</p>:<>
 <label className="field">输入费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.inputRate&&!validTokenRate(value.inputRate)} value={value.inputRate} onChange={e=>onChange({...value,inputRate:e.target.value})}/></label>
 <label className="field">输出费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.outputRate&&!validTokenRate(value.outputRate)} value={value.outputRate} onChange={e=>onChange({...value,outputRate:e.target.value})}/></label>
 {(value.inputRate&&!validTokenRate(value.inputRate)||value.outputRate&&!validTokenRate(value.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}</>}
 <p className="muted">所有会话按 Token 计费。课程服务和公开服务均使用账户可用积分。</p></>}</>
}


function CreatorMarkupFields({store,value,onChange}:{store:Store;value:ServicePolicy;onChange:(p:ServicePolicy)=>void}){
 const models=store.models.filter(m=>m.enabled&&configuredModel(m)&&validModelPointRates(m.pointRates));
 const [modelId,setModelId]=useState<number>();
 const [target,setTarget]=useState('');
 const [inputTokens,setInputTokens]=useState('500'),[outputTokens,setOutputTokens]=useState('1000');
 const model=models.find(m=>m.id===modelId)||models[0], rates=model?.pointRates;
 const valid=validMarkupMultiplier(value.multiplier);
 const validCount=(v:string)=>/^\d{1,7}$/.test(v)&&Number(v)<=1000000;
 const validUsage=validCount(inputTokens)&&validCount(outputTokens)&&Number(inputTokens)+Number(outputTokens)>0;
 const base=rates&&validUsage?creatorRawBase(rates,Number(inputTokens),Number(outputTokens)):undefined;
 const quote=valid&&rates&&validUsage?creatorCharge(value,rates,Number(inputTokens),Number(outputTokens)):undefined;
 const split=quote?splitCreatorCharge(store,value,quote.points,quote.basePoints,'preview-buyer','preview-author'):undefined;
 const rate=commissionPolicy(store).rate;
 const targetValid=/^\d{1,8}(?:\.\d{1,4})?$/.test(target)&&Number(target)>0;
 const result=targetValid&&base!==undefined?multiplierForTarget(base,Number(target),rate):undefined;
 return <div className="creator-pricing">
  <label className="field">服务费率倍数
   <input inputMode="decimal" maxLength={8} aria-invalid={!!value.multiplier&&!valid} value={value.multiplier||''} placeholder="例如 1.1" onChange={e=>onChange({...value,multiplier:e.target.value})}/>
   <small>1 倍为平台基础费率，1.1 倍表示在基础费率上加价 10%。可填写 1 至 100，最多 4 位小数。</small>
  </label>
  {!valid&&<p role="alert">请输入 1 至 100 的倍数，最多 4 位小数。</p>}
  <div className="creator-pricing-preview">
   <div className="creator-pricing-heading"><b>收益试算</b><span>官方抽成 {rate}%</span></div>
   <p>平台对加价部分抽成。试算模型和用量仅用于预览，不改变服务调用配置。</p>
   {!models.length?<p role="alert">暂无已配置费率的可用模型，请联系管理员配置后再试算或发布。</p>:<>
    {models.length>1?<label className="field">试算模型<select value={model?.id??''} onChange={e=>setModelId(Number(e.target.value))}>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>:<p>试算模型 · {model?.name}</p>}
    <small>平台费率 · 提问 {rates?.inputRate} / 回答 {rates?.outputRate} 积分 / 1000 Token</small>
    <details className="creator-usage"><summary>调整试算用量</summary>
     <div className="pricing-rates">
      <label className="field">提问 Token<input inputMode="numeric" maxLength={7} value={inputTokens} onChange={e=>setInputTokens(e.target.value)}/></label>
      <label className="field">回答 Token<input inputMode="numeric" maxLength={7} value={outputTokens} onChange={e=>setOutputTokens(e.target.value)}/></label>
     </div>
     {(inputTokens!=='500'||outputTokens!=='1000')&&<button type="button" onClick={()=>{setInputTokens('500');setOutputTokens('1000')}}>恢复示例用量</button>}
    </details>
    <p>当前试算 · 提问 {inputTokens||'—'} / 回答 {outputTokens||'—'} Token</p>
    {!validUsage&&<p role="alert">用量须为 0 至 1,000,000 的整数，提问和回答至少一项大于 0。</p>}
    {quote&&split&&<div className="creator-pricing-grid" aria-live="polite">
     <div><small>平台基础费</small><b>{quote.basePoints.toFixed(4)}</b></div>
     <div><small>使用者支付</small><b>{quote.points.toFixed(4)}</b></div>
     <div><small>官方抽成</small><b>{split.commission.toFixed(4)}</b></div>
     <div className="creator-pricing-income"><small>创作者预计收益</small><b>{split.authorShare.toFixed(4)}</b></div>
    </div>}
    {quote&&split&&<p>加价 {Math.max(0,quote.points-quote.basePoints).toFixed(4)} 积分 · 平台合计留存 {split.platformRetained.toFixed(4)} 积分</p>}
    {valid&&(Number(value.multiplier)===1||rate===100)&&<p>当前规则下创作者预计收益为 0。{rate===100?'官方抽成比例为 100%。':'可提高倍数获取加价收益。'}</p>}
    <details className="creator-target"><summary>按目标收益反算倍数</summary>
     <label className="field">本次示例期望收益（积分）<input inputMode="decimal" maxLength={13} value={target} placeholder="例如 0.05" onChange={e=>setTarget(e.target.value)}/></label>
     <button type="button" disabled={!result||result===value.multiplier} onClick={()=>result&&onChange({...value,multiplier:result})}>{result===value.multiplier&&result?'已应用建议倍数':'应用 '+(result?result+' 倍':'建议倍数')}</button>
     {target&&!result&&<small>{rate===100?'官方抽成 100% 时无法获得加价收益。':!validUsage?'请先填写有效试算用量。':'请输入有效目标；超出 100 倍范围时无法反算。'}</small>}
    </details>
   </>}
   <small>单位为积分。实际按调用模型及 Token 用量结算，抽成比例以结算时的平台规则为准。本人使用自己的服务不产生创作者收益。</small>
  </div>
 </div>;
}

function LegacyPricingPreview({store,value}:{store:Store;value:ServicePolicy}){
 const models=store.models.filter(m=>m.enabled&&configuredModel(m)&&validModelPointRates(m.pointRates));
 const [modelId,setModelId]=useState<number>();
 const model=models.find(m=>m.id===modelId)||models[0];
 const rates=value.pricingMode==='model'?model?.pointRates:validModelPointRates(value)?value:undefined;
 const quote=rates?creatorCharge(value,rates,500,1000):undefined;
 const split=quote?splitCreatorCharge(store,value,quote.points,quote.basePoints,'preview-buyer','preview-author'):undefined;
 return <div className="creator-pricing-preview">
  <div className="creator-pricing-heading"><b>原规则收益试算</b><span>官方抽成 {commissionPolicy(store).rate}%</span></div>
  <p>按总扣费抽成。示例使用提问 500 Token、回答 1000 Token。</p>
  {value.pricingMode==='model'&&models.length>1&&<label className="field">试算模型<select value={model?.id??''} onChange={e=>setModelId(Number(e.target.value))}>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
  {quote&&split?<div className="creator-pricing-grid" aria-live="polite">
   <div><small>使用者支付</small><b>{quote.points.toFixed(4)}</b></div>
   <div><small>官方抽成</small><b>{split.commission.toFixed(4)}</b></div>
   <div className="creator-pricing-income"><small>创作者预计收益</small><b>{split.authorShare.toFixed(4)}</b></div>
  </div>:<p>填写有效费率或配置可用模型后显示试算。</p>}
  <small>单位为积分。本人使用自己的服务不产生创作者收益。</small>
 </div>;
}

function FriendlyServicePricing({store,value,onChange}:{store:Store;value:ServicePolicy;onChange:(p:ServicePolicy)=>void}){
 const markup=value.pricingMode==='markup';
 const [previous,setPrevious]=useState<ServicePolicy>();
 const useMarkup=()=>{setPrevious(value);onChange({...value,pricingMode:'markup',multiplier:value.multiplier||'1.1',inputRate:'',outputRate:''})};
 const restore=()=>{if(!previous)return;onChange({...value,pricingMode:previous.pricingMode,multiplier:previous.multiplier,inputRate:previous.inputRate,outputRate:previous.outputRate});setPrevious(undefined)};
 return <div className="friendly-pricing">
  <fieldset><legend>服务定价</legend><p>根据平台模型费率设置售价，查看官方抽成后的预计收益。</p>
   {markup?<div className="pricing-choice selected"><span><b>平台费率倍数</b><small>按实际调用模型的基础费率加价，收益自动计算。</small>{previous&&<button type="button" onClick={restore}>恢复原计费规则</button>}</span></div>:
    <div className="pricing-choice selected"><span><b>当前计费规则</b><small>{value.pricingMode==='model'?'按平台模型费率计费，沿用原有分成规则。':'分别设置提问和回答费率，沿用原有分成规则。'}</small>
     <button type="button" onClick={useMarkup}>改用平台费率倍数</button></span></div>}
  </fieldset>
  {markup?<CreatorMarkupFields store={store} value={value} onChange={onChange}/>:<>
   {value.pricingMode!=='model'&&<div className="pricing-rates">
    <label className="field">提问费率<input inputMode="decimal" maxLength={9} value={value.inputRate} onChange={e=>onChange({...value,inputRate:e.target.value})}/><small>积分 / 1000 Token</small></label>
    <label className="field">回答费率<input inputMode="decimal" maxLength={9} value={value.outputRate} onChange={e=>onChange({...value,outputRate:e.target.value})}/><small>积分 / 1000 Token</small></label>
   </div>}
   <LegacyPricingPreview store={store} value={value}/>
   <p className="muted">选择平台费率倍数可查看加价及抽成后的收益。原有规则保持不变，切换后保存才会生效。</p>
  </>}
  <details><summary>Token 是什么？</summary><p>Token 是模型处理文本的计量单位。实际用量也可能包含历史对话、指令和参考资料。</p></details>
  <p className="pricing-wallet">公开服务使用账户可用积分。</p>
 </div>;
}
