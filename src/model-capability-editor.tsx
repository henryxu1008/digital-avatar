import {modelMedia,mediaLabels,modelTasks,taskLabels,taskDescriptions,taskMedia,modelFeatures,featureLabels} from './model-capabilities';
import type {ModelMedia,ModelTask,ModelFeature} from './model-capabilities';
import './model-capability-editor.css';

export type CapabilityDraft={inputs:ModelMedia[];outputs:ModelMedia[];tasks:ModelTask[];features:ModelFeature[];contextWindow?:number};

function MediaIcon({media}:{media:ModelMedia}){
 const paths:Record<ModelMedia,React.ReactNode>={
  text:<><path d="M4 5h16M12 5v14M8 19h8"/></>,
  image:<><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 5 5"/></>,
  audio:<><path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/></>,
  video:<><rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3z"/></>
 };
 return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[media]}</svg>;
}

export function ModelCapabilityEditor({value,onChange}:{value:CapabilityDraft;onChange:(v:CapabilityDraft)=>void}){
 const required=(direction:'inputs'|'outputs',tasks=value.tasks)=>new Set(tasks.flatMap(t=>taskMedia[t][direction]));
 function toggleTask(task:ModelTask){
  const tasks=modelTasks.filter(t=>t===task?!value.tasks.includes(t):value.tasks.includes(t));
  function updateMedia(direction:'inputs'|'outputs'){
   const previous=required(direction),next=required(direction,tasks);
   return modelMedia.filter(m=>next.has(m)||value[direction].includes(m)&&!previous.has(m));
  }
  onChange({...value,tasks,inputs:updateMedia('inputs'),outputs:updateMedia('outputs'),features:tasks.includes('chat')?value.features:[]});
 }
 function toggleMedia(direction:'inputs'|'outputs',media:ModelMedia){
  if(required(direction).has(media))return;
  onChange({...value,[direction]:modelMedia.filter(m=>m===media?!value[direction].includes(m):value[direction].includes(m))});
 }
 return <section className="model-cap-editor" aria-label="模型能力配置">
  <div className="model-cap-heading"><div><h3>模型能力</h3><p>选择服务实际支持的用途，可多选。</p></div><span className="model-cap-count">已选 {value.tasks.length} 项</span></div>
  <div className="model-cap-tasks" role="group" aria-label="模型用途">
   {modelTasks.map(task=><label key={task} className={'model-cap-task '+(value.tasks.includes(task)?'selected':'')}>
    <input type="checkbox" checked={value.tasks.includes(task)} onChange={()=>toggleTask(task)}/>
    <span><strong>{taskLabels[task]}</strong><small>{taskDescriptions[task]}</small></span>
   </label>)}
  </div>
  <div className="model-cap-media">
   {(['inputs','outputs'] as const).map(direction=><div key={direction}>
    <strong>{direction==='inputs'?'输入类型':'输出类型'}</strong>
    <div className="model-cap-chips" role="group" aria-label={direction==='inputs'?'输入类型':'输出类型'}>
     {modelMedia.map(media=>{
      const locked=required(direction).has(media);
      return <button key={media} type="button" aria-pressed={value[direction].includes(media)} disabled={locked} title={locked?'所选用途需要此类型':undefined} onClick={()=>toggleMedia(direction,media)}><MediaIcon media={media}/>{mediaLabels[media]}</button>;
     })}
    </div>
   </div>)}
   <small>用途所需类型自动选中。向量化和重排序分别输出向量和相关性分数。</small>
  </div>
  <details className="model-cap-advanced"><summary>高级能力与上下文</summary>
   <div className="model-cap-features" role="group" aria-label="高级能力">
    {modelFeatures.map(feature=><label key={feature}><input type="checkbox" disabled={!value.tasks.includes('chat')} checked={value.features.includes(feature)} onChange={e=>onChange({...value,features:modelFeatures.filter(f=>f===feature?e.target.checked:value.features.includes(f))})}/>{featureLabels[feature]}</label>)}
   </div>
   <label className="field">上下文窗口（Token，可选）<input type="number" min="1" max="1000000000" step="1" placeholder="填写供应商公布的上限" value={value.contextWindow??''} onChange={e=>onChange({...value,contextWindow:e.target.value===''?undefined:Number(e.target.value)})}/></label>
  </details>
  <p className="model-cap-note">文本对话可配置对话接口。图片、语音和视频生成可在下方配置媒体接口。其他用途仍需对应接口适配。</p>
 </section>;
}
