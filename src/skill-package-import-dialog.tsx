import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {importSkillPackage,readSkillMain,packageLimits,storeSkillPackage} from './skill-package';
import type {SkillPackage} from './skill-package';

export function SkillPackageImportDialog({categories,onClose,onManage,onImport}:{
 categories:string[];onClose:()=>void;onManage:()=>void;
 onImport:(pkg:SkillPackage,category:string)=>void;
}){
 const [category,setCategory]=useState(''),[file,setFile]=useState<File|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const dialog=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 async function submit(){
  if(busy||!file||!categories.includes(category))return;
  setBusy(true);setError('');
  try{
   if(file.size>packageLimits.zipBytes)throw Error('ZIP 文件超过允许大小。');
   const pkg=importSkillPackage(new Uint8Array(await file.arrayBuffer()));
   readSkillMain(pkg);
   if(!categories.includes(category))throw Error('分类已停用，请重新选择。');
   onImport(await storeSkillPackage(pkg),category);
  }catch(e){setError(e instanceof Error?e.message:'导入失败，请检查 ZIP 文件。');setBusy(false)}
 }
 return <div className="overlay"><div ref={dialog} className="modal skill-category-dialog" role="dialog" aria-modal="true" aria-label="导入技能包">
  <div className="modal-head"><div><h2>导入技能包</h2><p className="muted">选择平台分类和 ZIP 文件，导入后可继续编辑并调试发布。</p></div><button aria-label="关闭导入" disabled={busy} onClick={onClose}>×</button></div>
  <label className="field">技能分类<select data-dialog-initial-focus value={category} disabled={busy||!categories.length} onChange={e=>{setCategory(e.target.value);setError('')}}><option value="">请选择启用分类</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
  {!categories.length&&<p className="muted">暂无启用分类。<button onClick={onManage}>前往分类管理</button></p>}
  <label className="field">技能包 ZIP<input type="file" accept=".zip,application/zip" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]||null);setError('')}}/><small>包含 SKILL.md，ZIP 最大 10 MB，解压后最多 30 MB、100 个文件，单文件最多 10 MB。</small></label>
  {error&&<p className="consult-error" role="alert">{error}</p>}
  <div className="modal-actions"><button disabled={busy} onClick={onClose}>取消</button><button className="primary" disabled={busy||!file||!categories.includes(category)} onClick={()=>void submit()}>{busy?'正在读取…':'导入并编辑'}</button></div>
 </div></div>;
}
