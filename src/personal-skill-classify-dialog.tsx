import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function PersonalSkillClassifyDialog({name,current,categories,onClose,onSave}:{
 name:string;current:string;categories:string[];onClose:()=>void;onSave:(category:string)=>boolean|Promise<boolean>;
}){
 const [category,setCategory]=useState(current);
 const close=()=>{if(category===current||window.confirm('放弃尚未保存的分类修改？'))onClose()};
 const dialog=useDialogKeyboard(true,close);
 return <div className="overlay"><div ref={dialog} className="modal skill-category-dialog" role="dialog" aria-modal="true" aria-label="调整个人分类">
  <div className="modal-head"><div><h2>调整个人分类</h2><p className="muted">{name}</p></div><button aria-label="关闭调整分类" onClick={close}>×</button></div>
  <label className="field">个人分类<select data-dialog-initial-focus value={category} onChange={e=>setCategory(e.target.value)}><option value="">未分类</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
  <p className="muted">仅调整技能库中的分类，技能内容和已关联的服务保持不变。</p>
  <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={category===current} onClick={()=>{onSave(category)}}>保存分类</button></div>
 </div></div>;
}
