import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {courseAssistantSettings,updateCourseAssistant} from './training-commerce';
import type {CourseAssistantSettings,TrainingProduct} from './training-commerce';
import {courseWebSearchPolicy} from './model-routing';
import {learningModes,defaultSceneGuidance} from './identity';
import './course-assistant-settings.css';

export function AssistantFields({value,onChange,store,courseId}:{value:CourseAssistantSettings;onChange:(v:CourseAssistantSettings)=>void;store:Store;courseId:number}){
 const policy=courseWebSearchPolicy(store,courseId);
 return <fieldset className="assistant-settings-fields">
  <legend>课程 AI 助教设置</legend>
  <label className="field">欢迎语<textarea required maxLength={500} value={value.welcome} onChange={e=>onChange({...value,welcome:e.target.value})}/></label>
  <label><input type="checkbox" checked={value.thinking} onChange={e=>onChange({...value,thinking:e.target.checked})}/> 启用深度思考</label>
  <label><input type="checkbox" checked={value.search} disabled={!policy.allowed&&!value.search} onChange={e=>onChange({...value,search:e.target.checked})}/> 允许联网检索</label>
  <small className="muted">{policy.reason}{!policy.allowed&&value.search?'，当前配置不会启用联网':''}。</small>
  <details><summary>学习场景策略</summary>
   {learningModes.map(mode=><label key={mode} className="field">{mode}
    <textarea maxLength={500} value={value.guidance?.[mode]||''} placeholder={store.courses.find(c=>c.id===courseId)?.sceneGuidance?.[mode]||defaultSceneGuidance[mode]}
     onChange={e=>onChange({...value,guidance:{...value.guidance,[mode]:e.target.value}})}/>
   </label>)}
   <small className="muted">留空使用课程默认策略。修改后随助教版本保存。</small>
  </details>
  <small className="muted">开关随商品版本保存。当前本地演示未接入模型或联网服务，暂不执行深度思考和联网检索。</small>
 </fieldset>;
}

export function PublishedAssistantEditor({store,user,product,onSave,onClose}:{store:Store;user:User;product:TrainingProduct;onSave:(s:Store)=>boolean;onClose:()=>void}){
 const courseId=product.policy!.courseId!;
 const [name,setName]=useState(product.name),[settings,setSettings]=useState(()=>courseAssistantSettings(store,courseId,product));
 const close=()=>{if((name!==product.name||JSON.stringify(settings)!==JSON.stringify(courseAssistantSettings(store,courseId,product)))&&!window.confirm('放弃尚未保存的助教设置？'))return;onClose()};
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay" onClick={close}><div ref={ref} className="modal training-modal" role="dialog" aria-modal="true" aria-label="课程 AI 助教设置" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>课程 AI 助教设置</h2><button aria-label="关闭" onClick={close}>×</button></div>
  <form onSubmit={e=>{e.preventDefault();if(onSave(updateCourseAssistant(store,user,product.id,name,settings)))onClose()}}>
   <label className="field">助教名称<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
   <AssistantFields value={settings} onChange={setSettings} store={store} courseId={courseId}/>
   <p className="muted">名称与商品名称同步。保存后新消息使用新版本，历史记录保留。</p>
   <div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={!name.trim()||!settings.welcome.trim()||name.trim()===product.name&&JSON.stringify(settings)===JSON.stringify(courseAssistantSettings(store,courseId,product))}>保存设置</button></div>
  </form>
 </div></div>;
}
