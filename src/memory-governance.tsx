import {useEffect,useState} from 'react';
import {persistResourceEdit} from './local-persistence';
import {readResource} from './resource-reader';
import {useMemoryDialog} from './memory-dialog';
import type {Store,User} from './identity';
import {studentsFor} from './identity';
import {memoryEnginePreference,saveMemoryEnginePreference,memoryGovernanceRows,memoryGovernanceStudents,governMemory,matchesMemoryText} from './avatar-memory';
import type {MemoryEnginePreference} from './avatar-memory';
import {declaredTasks,validCapabilities} from './model-capabilities';
import {validModelName} from './model-connection';
export function MemoryGovernance({store,user,setStore,notify,initialOfficialServiceId,hideEngineConfig=false}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;initialOfficialServiceId?:string;hideEngineConfig?:boolean}){
 const [saving,setSaving]=useState(false);
 const saved=memoryEnginePreference(store,user);
 const [config,setConfig]=useState<MemoryEnginePreference>(saved||{backend:'pgvector',vectorModel:''}),[student,setStudent]=useState(''),[studentQuery,setStudentQuery]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1),[request,setRequest]=useState<{id:string;action:'view'|'delete';reason:string}|null>(null),[detail,setDetail]=useState<{id:string;title:string;content:string;reason:string;originalTitle:string;originalContent:string;updatedAt:string}|null>(null);
 const [pending,setPending]=useState<{student:string;id:string;reason:string;auditId:string}>();
 const vectorModels=store.models.filter(model=>model.enabled&&validCapabilities(model)&&declaredTasks(model).includes('embedding')&&validModelName(model.name));
 useEffect(()=>{if(config.vectorModel||vectorModels.length!==1)return;setConfig(current=>current.vectorModel?current:{...current,vectorModel:vectorModels[0].name})},[config.vectorModel,vectorModels.length,vectorModels[0]?.id,vectorModels[0]?.name]);
 const configDirty=!!saved&&(config.backend!==saved.backend||config.vectorModel.trim()!==saved.vectorModel);
 const detailDirty=!!detail&&(detail.title.trim()!==detail.originalTitle||detail.content.trim()!==detail.originalContent);
 const closeDetail=()=>{if(!detailDirty||window.confirm('尚有未保存的修改，确认放弃？'))setDetail(null)};
 
 const students=saved?memoryGovernanceStudents(store,user):[],shownStudents=students.filter(s=>s.id===student||[s.name,s.id].join(' ').toLowerCase().includes(studentQuery.trim().toLowerCase())),rows=student?memoryGovernanceRows(store,user,student).filter(m=>[m.title,m.scope,m.source].join(' ').includes(query.trim())):[];
 const count=Math.max(1,Math.ceil(rows.length/10)),current=Math.min(page,count),selected=rows.find(m=>m.id===request?.id),liveDetail=rows.find(m=>m.id===detail?.id),detailStale=!!detail&&!!liveDetail&&(liveDetail.updatedAt!==detail.updatedAt||liveDetail.title!==detail.originalTitle||!matchesMemoryText(liveDetail,detail.originalContent));
 useEffect(()=>{if(student&&!students.some(s=>s.id===student)){setStudent('');setRequest(null);setDetail(null);setPage(1);notify('该学生已不在授权范围内')}else if(request&&!selected){setRequest(null);notify('该记忆已不存在或权限已失效')}else if(detail&&!liveDetail){setDetail(null);notify('该记忆已不存在或权限已失效')}},[student,students.map(s=>s.id).join('|'),request?.id,selected?.id,detail?.id,liveDetail?.id]);
 // Commit the view audit first. A stale approval never authorizes a later
 // version, another student, or a response after an account switch.
 useEffect(()=>{
  if(!pending)return;
  const item=student===pending.student&&rows.find(m=>m.id===pending.id);
  if(!item||!saved||store.audits[0]?.id!==pending.auditId){setPending(undefined);notify('该记忆已不存在或权限已失效');return}
  let active=true;
  void readResource(store,item).then(m=>{
   if(!active)return;
   setPending(undefined);
   setDetail({id:m.id,title:m.title,content:m.content,reason:pending.reason,originalTitle:m.title,originalContent:m.content,updatedAt:m.updatedAt});
  },e=>{if(active){setPending(undefined);notify(e instanceof Error?e.message:'该记忆已不存在或权限已失效')}});
  return ()=>{active=false};
 },[pending,store,user.id,student,query]);
 useMemoryDialog(saved&&request&&selected?'request:'+request.id:saved&&detail&&liveDetail?'detail:'+detail.id:'',()=>{if(saving)return;if(detail)closeDetail();else setRequest(null)});
 if(!saved)return null;
 if(initialOfficialServiceId||hideEngineConfig)return <section className="profile-panel" aria-label="官方分身记忆"><h2>官方分身记忆</h2><p className="muted">未向运营人员开放访客私人对话或记忆。此处没有可治理的官方分身互动记录。</p></section>;
 const commit=async(next:Store,msg:string)=>{
  if(saving)return false;
  if(next===store){notify('操作未保存，请核对权限及必填项');return false}
  setSaving(true);
  try{
   const compact=await persistResourceEdit(next,store);
   setStore(compact);notify(msg);return true;
  }catch(e){notify(e instanceof Error?e.message:'操作未保存，请核对权限及必填项');return false}
  finally{setSaving(false)}
 };
 return <div className="memory-workspace" aria-busy={saving} onClickCapture={e=>{if(saving){e.preventDefault();e.stopPropagation()}}}><section className="profile-panel"><h2>记忆引擎配置</h2><p className="muted">当前运行：本地受控规则。以下配置仅保存目标后端，不表示正式服务已接入或已切换；正式切换需要数据迁移、索引重建和一致性验证。</p><div className="memory-meta"><label className="field">目标记忆后端<select aria-label="目标记忆后端" value={config.backend} onChange={e=>setConfig({...config,backend:e.target.value as MemoryEnginePreference['backend']})}><option>pgvector</option><option>独立记忆服务</option></select></label><label className="field">向量模型<select aria-label="向量模型" value={config.vectorModel} onChange={e=>setConfig({...config,vectorModel:e.target.value})}><option value="">选择模型管理中已启用的向量模型</option>{config.vectorModel&&!vectorModels.some(model=>model.name===config.vectorModel)&&<option value={config.vectorModel} disabled>{config.vectorModel}（模型管理中不可用）</option>}{vectorModels.map(model=><option key={model.id} value={model.name}>{model.provider} · {model.name}</option>)}</select></label></div>{!vectorModels.length&&<p className="muted">模型管理中尚无已启用、声明支持「向量化」能力的模型，请先添加并启用向量模型。</p>}{vectorModels.length>1&&!config.vectorModel&&<p className="muted">检测到多个可用向量模型，请选择一个；只配置一个时会自动选中。</p>}<div className="actions"><button className="primary" disabled={saving||!configDirty||!vectorModels.some(model=>model.name===config.vectorModel)} onClick={()=>commit(saveMemoryEnginePreference(store,user,config),'配置已保存，未切换运行服务')}>保存配置</button></div></section>
 <section className="table-wrap memory-records"><div className="course-list-toolbar"><h2>记忆记录治理</h2><div className="course-filters">{students.length>10&&<input aria-label="搜索授权学生" placeholder="搜索姓名或学号" value={studentQuery} onChange={e=>setStudentQuery(e.target.value)}/>}<select aria-label="治理学生" value={student} onChange={e=>{setStudent(e.target.value);setQuery('');setPage(1);setDetail(null);setRequest(null)}}><option value="">选择授权学生</option>{shownStudents.map(s=><option key={s.id} value={s.id}>{s.name}（{s.id}）</option>)}</select><input disabled={!student} aria-label="搜索治理记录" placeholder="搜索标题或类型" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></div></div><p className="muted">仅完整管理权限可访问授权学生记录。查看正文、编辑或删除须填写治理原因并记录审计；不自动展示记忆正文。</p><div className="memory-table-scroll"><table><thead><tr><th>记忆标题</th><th>类型</th><th>来源</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{rows.slice((current-1)*10,current*10).map(m=><tr key={m.id}><td>{m.title}</td><td>{m.scope}</td><td>{m.source||'手动录入'}</td><td>{new Date(m.updatedAt).toLocaleString('zh-CN')}</td><td><div className="actions">{(['view','delete'] as const).map((action,i)=><button className={action==='delete'?'memory-danger':undefined} key={action} disabled={!!pending} onClick={()=>setRequest({id:m.id,action,reason:''})}>{['查看','删除'][i]}</button>)}</div></td></tr>)}</tbody></table>{!rows.length&&<div className="empty">{student?'暂无匹配记录':'请先选择授权学生'}</div>}</div><div className="study-pagination"><small>共 {rows.length} 条</small>{count>1&&<div><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {count}</span><button disabled={current>=count} onClick={()=>setPage(current+1)}>下一页</button></div>}</div></section>
 {request&&selected&&<div className="overlay"><div className="modal memory-modal" role="dialog" aria-modal="true" aria-label="授权记忆治理"><div className="modal-head"><h2>记忆治理确认</h2><button aria-label="关闭治理确认" onClick={()=>setRequest(null)}>×</button></div><p>{request.action==='delete'?'删除':'查看与必要时更正'}「{selected.title}」</p>{request.action==='delete'&&<p className="muted">删除后不再召回，原始学习记录不受影响。</p>}<label className="field">治理原因<textarea data-memory-focus aria-label="治理原因" maxLength={200} readOnly={saving} value={request.reason} onChange={e=>setRequest({...request,reason:e.target.value})}/></label><div className="modal-actions"><button onClick={()=>setRequest(null)}>取消</button><button className={request.action==='delete'?"primary memory-danger-solid":"primary"} disabled={saving||!request.reason.trim()} onClick={async()=>{const action=request.action==='delete'?'delete':'view';const next=governMemory(store,user,student,selected.id,action,request.reason);if(await commit(next,'已记录治理审计')){if(request.action!=='delete')setPending({student,id:selected.id,reason:request.reason,auditId:next.audits[0].id});setRequest(null)}}}>确认</button></div></div></div>}
 {detail&&liveDetail&&<div className="overlay"><div className="modal memory-modal" role="dialog" aria-modal="true" aria-label="记忆治理详情"><div className="modal-head"><h2>查看与更正记忆</h2><button aria-label="关闭治理详情" onClick={closeDetail}>×</button></div><label className="field">标题<input data-memory-focus aria-label="标题" maxLength={120} readOnly={saving} value={detail.title} onChange={e=>setDetail({...detail,title:e.target.value})}/></label><label className="field">内容<textarea aria-label="内容" maxLength={4000} readOnly={saving} value={detail.content} rows={5} onChange={e=>setDetail({...detail,content:e.target.value})}/></label><p className="muted">仅在确有错误时更正，保存会记录治理原因及审计。</p>{detailStale&&<p role="alert" className="memory-warning">记录已更新，请关闭后重新查看。</p>}<div className="modal-actions"><button onClick={closeDetail}>关闭</button>{detailDirty&&<button className="primary" disabled={saving||detailStale||!detail.title.trim()||!detail.content.trim()} onClick={async()=>{if(await commit(governMemory(store,user,student,detail.id,'edit',detail.reason,detail),'已保存并记录审计'))setDetail(null)}}>保存更正</button>}</div></div></div>}
 </div>
}
