import {persistEditorStore} from './local-persistence';
import {useEffect, useRef, useState} from 'react';
import type {Store,User} from './identity';
import {STORE_KEY,loadStore} from './identity';
import {skillsFor,saveSkill,removeSkill,testSkillInput,skillDeletionBlock,skillBackends,skillConfigError,skillAvailability,bindSkill} from './student-skills';
import type {SkillInput,StudentSkill,SkillKind,SkillBackend} from './student-skills';
import './student-skills.css';
import {SkillCreationAssistant} from './skill-creation-assistant';
import {creationAllowed} from './skill-creation-policy';
import {settleCreation} from './skill-creation-billing';
import {useSkillDialog} from './skill-dialog';
import {officialSkillExample} from './platform-skill-templates';
import {SkillPackageEditor} from './skill-package-editor';
import {importSkillPackage,readSkillMain,packageLimits} from './skill-package';
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onAvatars:(avatarId?:number)=>void;onNavigate:(page:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const kinds:SkillKind[]=['builtin','prompt','HTTPAPI','script','agent'];
const labels:Record<SkillKind,string>={builtin:'平台技能',prompt:'指令技能',HTTPAPI:'HTTP API',script:'脚本技能',agent:'智能体技能'};
const blank=():SkillInput=>({name:'',description:'',kind:'prompt',fields:[],outputSchema:'{"type":"object"}',config:'',avatarIds:[],enabled:true});
export function StudentSkillsPanel({store,user,setStore,notify,onAvatars,onNavigate,leaveGuard}:Props){
 const skills=skillsFor(store,user),avatars=store.personal[user.id]?.avatars||[];
 const [query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[detail,setDetail]=useState(''),[draft,setDraft]=useState<SkillInput|null>(null),[remove,setRemove]=useState(''),[raw,setRaw]=useState('{}'),[receipt,setReceipt]=useState<ReturnType<typeof testSkillInput>|null>(null);
 const [scope,setScope]=useState('全部'),[page,setPage]=useState(1),[tab,setTab]=useState('基本配置'),[values,setValues]=useState<Record<string,string>>({}),[advanced,setAdvanced]=useState(false),[avatarQuery,setAvatarQuery]=useState(''),[avatarPage,setAvatarPage]=useState(1),[targetQuery,setTargetQuery]=useState(''),[formError,setFormError]=useState('');
 const [creator,setCreator]=useState(false),[editorAdvanced,setEditorAdvanced]=useState(false);
 const [packageEdit,setPackageEdit]=useState<SkillInput|null>(null);const packageImport=useRef<HTMLInputElement>(null);
 async function importPackage(file:File|undefined){
  if(!file)return;try{
   if(file.size>packageLimits.zipBytes)throw Error('ZIP 超过 512 KB');
   const skillPackage=importSkillPackage(new Uint8Array(await file.arrayBuffer())),main=readSkillMain(skillPackage);
   if(main.description.length>500)throw Error('平台技能用途最多 500 字');
   setDetail('');setPackageEdit({...blank(),name:main.slug,description:main.description,config:main.instruction,skillPackage});
  }catch(e){notify(e instanceof Error?e.message:'导入失败')}finally{if(packageImport.current)packageImport.current.value=''}
 }
 function closePackage(){const id=packageEdit?.id;setPackageEdit(null);if(id)open(id)}
 const [newSkillId,setNewSkillId]=useState(''),[eligibleQuery,setEligibleQuery]=useState(''),[eligiblePage,setEligiblePage]=useState(1);
 const originalDraft = useRef<SkillInput | null>(null);
 function beginDraft(input: SkillInput) {
   originalDraft.current = input;
   setEditorAdvanced(input.fields.length>0||input.outputSchema!=='{"type":"object"}');
   setTargetQuery('');setFormError('');
   setDetail('');
   setRemove('');
   setDraft(input);
 }
 function canLeaveDraft() {
   return JSON.stringify(draft) === JSON.stringify(originalDraft.current)
     || window.confirm('放弃未保存的技能修改？');
 }
 const closeDraft = () => { if (canLeaveDraft()) {if(draft?.id)open(draft.id);else setDraft(null)} };
 const dirty=!!draft&&JSON.stringify(draft)!==JSON.stringify(originalDraft.current);
 useEffect(()=>{if(!dirty)return;const guard=()=>window.confirm('放弃未保存的技能修改？');if(leaveGuard)leaveGuard.current=guard;const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',before);return()=>{if(leaveGuard?.current===guard)leaveGuard.current=null;window.removeEventListener('beforeunload',before)}},[dirty,leaveGuard]);
 const pendingDelete = skills.find(skill => skill.id === remove && skill.kind !== 'builtin');
 const selected=skills.find(k=>k.id===detail);
 useSkillDialog(packageEdit?'':creator?'creator':pendingDelete?'delete:'+pendingDelete.id:draft?'edit:'+(draft.id||'new'):selected?'detail:'+selected.id:'',()=>{if(creator){document.querySelector<HTMLButtonElement>('[aria-label="关闭技能创建助手"]')?.click()}else if(pendingDelete){setRemove('');open(pendingDelete.id)}else if(draft)closeDraft();else setDetail('')});
 const shown=skills.filter(k=>(scope==='全部'||(scope==='平台提供'?k.kind==='builtin':k.kind!=='builtin'))&&(kind==='全部'||k.kind===kind)&&[k.name,k.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(shown.length/10)),current=Math.min(page,pages);
 useEffect(()=>{if(page>pages)setPage(pages)},[page,pages]);
 const open=(id:string,t='基本配置')=>{setDetail(id);setTab(t);setRaw('{}');setValues({});setAdvanced(false);setReceipt(null);setAvatarQuery('');setAvatarPage(1);setEligibleQuery('');setEligiblePage(1);setDraft(null)};
 function markCreated(next:Store){
  const previous=new Set(skills.map(k=>k.id));
  const created=skillsFor(next,user).find(k=>!previous.has(k.id));
  if(created)setNewSkillId(created.id);
 }
 const commit=(next:Store,msg:string)=>{if(next===store){notify('未保存，请检查权限、参数及必填项');return false}try{const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(store)&&JSON.stringify(loadStore())!==JSON.stringify(store)){setStore(loadStore());setDraft(null);setRemove('');setDetail('');notify('数据已在其他页面更新，请重新打开后操作');return false}persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'存储失败，本次修改未保存');return false}setStore(next);setReceipt(null);notify(msg);return true};
 const patch=(d:Partial<SkillInput>)=>{setFormError('');setDraft(v=>v?{...v,...d}:v)};
 const edit = (skill: StudentSkill) => beginDraft({...skill, fields: skill.fields.map(field => ({...field}))});
 const linkedAvatars = avatars.filter(avatar => selected?.avatarIds.includes(avatar.id));
 const availability=selected?skillAvailability(store,user,selected):'已停用';
 const eligibleAvatars=selected&&availability==='已启用'&&['prompt','builtin'].includes(selected.kind)?avatars.filter(a=>!selected.avatarIds.includes(a.id)&&bindSkill(store,user,selected.id,a.id,true)!==store):[];
 const matchedEligible=eligibleAvatars.filter(a=>a.name.toLowerCase().includes(eligibleQuery.trim().toLowerCase()));
 const eligiblePages=Math.max(1,Math.ceil(matchedEligible.length/8)),eligibleCurrent=Math.min(eligiblePage,eligiblePages);
 const matchedAvatars=linkedAvatars.filter(a=>a.name.toLowerCase().includes(avatarQuery.trim().toLowerCase()));
 const avatarPages=Math.max(1,Math.ceil(matchedAvatars.length/8)),avatarCurrent=Math.min(avatarPage,avatarPages);
 useEffect(()=>{if(avatarPage>avatarPages)setAvatarPage(avatarPages)},[avatarPage,avatarPages]);
 function formInput(fields:StudentSkill['fields']){
 const input:Record<string,unknown>=Object.create(null);
 for(const f of fields){const v=values[f.name];if(v!==undefined&&v!=='')input[f.name]=f.type==='number'?Number(v):f.type==='boolean'?v==='true':v}
 return input;
 }
 function switchInputMode(next:boolean){
 if(!selected||next===advanced)return;
 if(next){setRaw(JSON.stringify(formInput(selected.fields),null,2))}
 else{try{const input=JSON.parse(raw);if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!selected.fields.some(f=>f.name===key)))throw Error();
 const converted:Record<string,string>=Object.create(null);for(const f of selected.fields){if(!Object.hasOwn(input,f.name))continue;const v=input[f.name];if(typeof v!==f.type||f.type==='number'&&!Number.isFinite(v))throw Error();converted[f.name]=String(v)}setValues(converted)
 }catch{setReceipt({ok:false,message:'JSON 中含有无效或未定义参数，请修正后再切换表单输入'});return}}
 setAdvanced(next);setReceipt(null)
 }
 const deletionBlock=selected?skillDeletionBlock(store,user,selected.id):'';
 const draftReferences=(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.skillId===draft?.id);
 const selectedReferences=(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.skillId===selected?.id);
 useEffect(()=>{if(detail&&!selected){setDetail('');notify('该技能已不存在或权限已失效')}if(remove&&!pendingDelete){setRemove('');notify('该技能已不存在或权限已失效')}if(draft?.id&&!skills.some(k=>k.id===draft.id)){setDraft(null);notify('该技能已不存在或权限已失效')}},[detail,selected?.id,remove,pendingDelete?.id,draft?.id,skills.map(k=>k.id).join('|')]);
 return <div className="note-workspace skill-workspace">
 {packageEdit&&<SkillPackageEditor key={packageEdit.id||'new'} principalId={user.id} initial={packageEdit} onClose={closePackage} onSave={input=>{
  const issue=skillConfigError(store,user,input);if(issue)return issue;
  const next=saveSkill(store,user,input);if(!commit(next,'技能包已保存'))return '技能包保存失败，请检查配置或存储空间。';
  if(!input.id){markCreated(next);setQuery('');setKind('全部');setScope('我创建的');setPage(1)}
  setPackageEdit(null);if(input.id)open(input.id);return '';
 }}/>}
 <div className="skill-package-toolbar"><button type="button" onClick={()=>packageImport.current?.click()}>导入技能包 ZIP</button><input ref={packageImport} hidden type="file" accept=".zip,application/zip" onChange={e=>void importPackage(e.target.files?.[0])}/><small>支持导入和编辑包含 SKILL.md 的技能包。</small></div>
 {newSkillId&&skills.some(k=>k.id===newSkillId)&&<div className="skill-next-step" role="status"><div><strong>技能已保存</strong><span>选择分身并保存能力配置。对外提供会话时，还需创建技能商品并提交审核。</span></div><button onClick={()=>{open(newSkillId,'使用情况');setNewSkillId('')}}>选择分身</button><button aria-label="关闭保存提示" onClick={()=>setNewSkillId('')}>×</button></div>}
 <section className="table-wrap skill-library"><div className="course-list-toolbar"><div className="knowledge-add-types">{['全部','平台提供','我创建的'].map(t=><button key={t} className={scope===t?'selected':''} aria-pressed={scope===t} onClick={()=>{setScope(t);setKind('全部');setPage(1)}}>{t}</button>)}</div><div className="course-filters">{scope!=='平台提供'&&<select aria-label="技能类型筛选" value={kind} onChange={e=>{setKind(e.target.value);setPage(1)}}><option value="全部">全部类型</option>{kinds.filter(k=>scope==='全部'||k!=='builtin').map(k=><option key={k} value={k}>{k==='builtin'?'平台技能':labels[k]}</option>)}</select>}<input aria-label="搜索技能" placeholder="搜索名称或用途" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{(query||kind!=='全部'||scope!=='全部')&&<button onClick={()=>{setQuery('');setKind('全部');setScope('全部');setPage(1)}}>清除筛选</button>}<button onClick={()=>beginDraft(blank())}>手动创建</button>{creationAllowed(store,user.id)&&<button className="primary" onClick={()=>setCreator(true)}>技能创建助手</button>}</div></div>
 <p className="muted">平台技能按管理员设置的角色范围提供。已停用技能仍显示状态，无法新增关联。可在「我的分身 → 能力配置」选择并保存。</p>
 <div className="skill-card-grid" role="list" aria-label="技能列表">
 {shown.slice((current-1)*10,current*10).map(k=><article key={k.id} className="skill-card" role="listitem" aria-label={k.name}>
  <div className="skill-card-top"><span className="skill-kind">{k.kind==='builtin'?'平台提供':labels[k.kind]+' · 本人创建'}</span><span className={'skill-state '+(skillAvailability(store,user,k)==='已启用'?'is-enabled':'is-unavailable')}>{skillAvailability(store,user,k)}</span></div>
  <div className="skill-card-content"><h3 title={k.name}>{k.name}</h3><p title={k.description||'未填写用途'}>{k.description||'未填写用途'}</p></div>
  <div className="skill-card-meta"><div><span>使用分身</span>{k.avatarIds.length?<button className="skill-usage-link" onClick={()=>open(k.id,'使用情况')}>{k.avatarIds.length} 个分身</button>:<strong>未使用</strong>}</div><div><span>更新时间</span><strong>{k.updatedAt?new Date(k.updatedAt).toLocaleDateString('zh-CN'):'—'}</strong></div></div>
  <div className="skill-card-footer"><button className="skill-card-view" aria-label={'查看技能 '+k.name} onClick={()=>open(k.id)}>查看详情</button></div>
 </article>)}
 </div>
 {!shown.length&&<div className="empty">{query||kind!=='全部'?'未找到匹配技能，请调整筛选条件。':scope==='我创建的'?(creationAllowed(store,user.id)?'还没有自建技能，可点击“技能创建助手”或“手动创建”。':'还没有自建技能，可点击“手动创建”。'):'暂无技能。'}</div>}
 <div className="knowledge-pagination"><span>共 {shown.length} 项 · 第 {current} / {pages} 页</span>{pages>1&&<div className="actions"><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div></section>
 {creator&&<SkillCreationAssistant store={store} user={user} onNavigate={onNavigate} leaveGuard={leaveGuard} onCharge={(auth,messages,result)=>{const next=settleCreation(store,auth,messages,result);if(next===store)return {error:'计费条件或余额已变化，或模型未返回有效用量。本次未扣平台积分，请检查后重试。'};if(!commit(next,'AI 技能生成积分已结算'))return {error:'用量记录保存失败，本次未扣平台积分。'};return {points:next.skillCreationUsage?.find(x=>x.id===auth.id)?.points}}} onClose={()=>setCreator(false)} onSave={input=>{const issue=skillConfigError(store,user,input);if(issue)return issue;const next=saveSkill(store,user,input);if(!commit(next,'指令技能已保存'))return '保存失败，请检查当前账号或重新打开页面。';markCreated(next);setCreator(false);setQuery('');setKind('全部');setScope('我创建的');setPage(1);return ''}}/>}
 {pendingDelete && <div className="overlay">
   <section className="modal skill-modal skill-delete-modal" role="dialog" aria-modal="true" aria-label="删除技能确认">
     <h2>删除技能</h2>
     <p>确定删除“{pendingDelete.name}”？删除后无法恢复。</p>
     {pendingDelete.avatarIds.length>0&&<p className="notice">将同时解除与 {pendingDelete.avatarIds.length} 个分身的技能关联。</p>}
     {!!store.personal[user.id]?.trainingProducts?.some(p=>p.skillId===pendingDelete.id)&&<p className="muted">草稿、审核未通过或已下架商品需重新选择有效技能。已有历史记录保留。</p>}
     <div className="modal-actions">
       <button data-skill-focus onClick={() => {setRemove('');open(pendingDelete.id)}}>取消</button>
       <button onClick={() => {
         if (commit(removeSkill(store, user, pendingDelete.id), '技能已删除')) {
           setRemove('');
           setDetail('');
           setDraft(null);
         }
       }}>确认删除</button>
     </div>
   </section>
 </div>}
 {draft&&!pendingDelete&&<div className="overlay"><section className="modal knowledge-wide-modal skill-modal skill-instruction-editor" role="dialog" aria-modal="true" aria-label="技能配置"><div className="modal-head"><div><span className="creator-eyebrow">技能配置</span><h2>{draft.id?'编辑技能':'新建指令技能'}</h2></div><button aria-label="关闭技能配置" onClick={closeDraft}>×</button></div><form onSubmit={e=>{e.preventDefault();const error=skillConfigError(store,user,draft);if(error){setFormError(error);if(/参数|JSON|结构/.test(error))setEditorAdvanced(true);return}if(!draft.enabled&&skills.find(k=>k.id===draft.id)?.enabled&&draftReferences.some(p=>['待审核','已发布'].includes(p.status))&&!window.confirm('停用后关联的待审核和已发布商品将无法使用。确定停用？'))return;const next=saveSkill(store,user,draft);if(next===store){setFormError('技能配置未保存：请检查分身循环调用或权限变化');return}if(commit(next,'技能配置已保存')){if(!draft.id){markCreated(next);setQuery('');setKind('全部');setScope('我创建的');setPage(1);setDraft(null)}else open(draft.id)}}}>
 <label className="field">技能名称<input data-skill-focus required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label><label className="field">技能用途<textarea maxLength={500} value={draft.description} onChange={e=>patch({description:e.target.value})}/></label>
 {draft.id&&draft.kind!=='prompt'?<label className="field">原技能类型<select disabled={!!draftReferences.length||!!draft.avatarIds.some(id=>avatars.some(a=>a.id===id))} value={draft.kind} onChange={e=>patch({kind:e.target.value as SkillKind,config:e.target.value==='HTTPAPI'?'GET ':'',backend:e.target.value==='script'?'Python':undefined})}>{[draft.kind,'prompt' as const].map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>:<p className="skill-instruction-note">指令型技能 · 通过对话模型处理任务，适合知识讲解、练习设计与文本整理。</p>}{['HTTPAPI','script','agent'].includes(draft.kind)&&<p className="notice">此历史类型仅支持配置和输入校验，暂不能用于资源广场的商品会话。可在解除引用后改为指令技能。</p>}{draft.id&&(draftReferences.length>0||draft.avatarIds.some(id=>avatars.some(a=>a.id===id)))&&<p className="muted">此技能已有分身或商品引用。已送审和已发布商品保留提交时的指令。更新商品指令需下架后重新提交。更换技能类型须先解除关联。</p>}
 {draft.kind==='agent'?<><label className="field">搜索目标分身<input placeholder="搜索本人分身" value={targetQuery} onChange={e=>setTargetQuery(e.target.value)}/></label><label className="field">目标分身<select required value={draft.config} onChange={e=>patch({config:e.target.value})}><option value="">请选择本人分身</option>{avatars.filter(a=>String(a.id)===draft.config).concat(avatars.filter(a=>String(a.id)!==draft.config&&a.name.toLowerCase().includes(targetQuery.trim().toLowerCase()))).slice(0,20).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}{draft.config&&!avatars.some(a=>String(a.id)===draft.config)&&<option value={draft.config}>目标分身已失效，请重新选择</option>}</select></label>{avatars.length>20&&<p className="muted">最多显示20个匹配分身，可通过搜索缩小范围。</p>}</>:draft.kind==='prompt'?<label className="field">执行指令<textarea required maxLength={4000} rows={7} value={draft.config} onChange={e=>patch({config:e.target.value})}/></label>:draft.kind==='HTTPAPI'?<><label className="field">请求方法<select value={draft.config.split(' ')[0]||'GET'} onChange={e=>patch({config:e.target.value+' '+draft.config.split(' ').slice(1).join(' ')})}>{['GET','POST','PUT','PATCH','DELETE'].map(m=><option key={m}>{m}</option>)}</select></label><label className="field">实验接口路径<input required placeholder="/demo/course-materials" value={draft.config.split(' ').slice(1).join(' ')} onChange={e=>patch({config:(draft.config.split(' ')[0]||'GET')+' '+e.target.value})}/></label><p className="muted">仅允许实验相对路径，不配置真实密钥或访问外部网络。</p></>:<><label className="field">执行环境<select value={draft.backend||'Python'} onChange={e=>patch({backend:e.target.value as SkillBackend})}>{skillBackends.map(b=><option key={b}>{b}</option>)}</select></label><label className="field">示例脚本（仅保存，不执行）<textarea required maxLength={4000} value={draft.config} onChange={e=>patch({config:e.target.value})}/></label></>}

 <details className="skill-editor-advanced" open={editorAdvanced} onToggle={e=>setEditorAdvanced(e.currentTarget.open)}><summary>高级配置 <small>输入参数与输出结构</small></summary>
 <div className="course-list-toolbar"><h3>输入参数</h3><button type="button" disabled={draft.fields.length>=20} onClick={()=>patch({fields:[...draft.fields,{name:'',type:'string',required:true}]})}>＋ 参数</button></div>
 {draft.fields.map((f,i)=><div className="course-filters skill-param-row" key={i}><input aria-label={'参数名称 '+(i+1)} placeholder="参数名" value={f.name} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,name:e.target.value}:x)})}/><select aria-label={'参数类型 '+(i+1)} value={f.type} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,type:e.target.value as 'string'|'number'|'boolean'}:x)})}>{['string','number','boolean'].map(t=><option key={t}>{t}</option>)}</select><label className="source"><input type="checkbox" checked={f.required} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,required:e.target.checked}:x)})}/>必填</label><button type="button" onClick={()=>patch({fields:draft.fields.filter((_,j)=>j!==i)})}>删除参数</button></div>)}
 <label className="field">输出结构（JSON Schema，object）<textarea value={draft.outputSchema} onChange={e=>patch({outputSchema:e.target.value})}/></label><small>仅记录结构说明，不强制约束模型回复。</small></details><label className="source"><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/>启用</label>{draftReferences.length>0&&<p className="notice">此技能被 {draftReferences.length} 个技能商品引用。停用后相关商品不能作为有效能力提交审核；历史订单不变。</p>}{formError&&<p className="notice" role="alert">{formError}</p>}<div className="actions"><button type="button" onClick={closeDraft}>取消</button><button className="primary" type="submit" disabled={!!draft.id&&!dirty}>保存配置</button></div></form></section></div>}
 {selected&&<div className="overlay"><section className="modal knowledge-wide-modal skill-modal" role="dialog" aria-modal="true" aria-label="技能详情"><div className="modal-head"><h2>{selected.name}</h2><button data-skill-focus aria-label="关闭技能详情" onClick={()=>setDetail('')}>×</button></div><p>{selected.description}</p><div className="knowledge-add-types">{['基本配置',...(selected.kind==='prompt'&&!selected.fields.length?[]:['参数校验']),'使用情况'].map(t=><button key={t} className={tab===t?'selected':''} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
 {tab==='基本配置'&&officialSkillExample(selected.id)&&<p className="notice">使用示例，{officialSkillExample(selected.id)}</p>}
 {tab==='基本配置'&&selected.kind==='prompt'&&<button type="button" onClick={()=>{const input={...selected};setDetail('');setPackageEdit(input)}}>编辑技能包文件</button>}
 {tab==='基本配置'&&<><p>{labels[selected.kind]} · {selected.kind==='builtin'?'平台提供，只读':'本人创建'} · {availability}</p><h3>输入要求</h3>{selected.fields.length?<table><thead><tr><th>参数名称</th><th>类型</th><th>是否必填</th></tr></thead><tbody>{selected.fields.map(f=><tr key={f.name}><td>{f.name}</td><td>{f.type}</td><td>{f.required?'必填':'选填'}</td></tr>)}</tbody></table>:<p>无预定义输入参数</p>}<h3>输出结构</h3><pre>{selected.outputSchema}</pre>{selected.kind==='prompt'&&<p className="muted">挂载到分身并发布商品后，商品会话将使用送审时的指令版本。</p>}{selected.kind!=='builtin'&&<><h3>执行配置</h3>{selected.kind==='script'&&<p>执行环境：{selected.backend||'Python（默认）'}</p>}<pre>{selected.kind==='agent'?avatars.find(a=>String(a.id)===selected.config)?.name||'目标分身已失效':selected.config}</pre></>}</>}
 {tab==='参数校验'&&<><p className="notice">此处仅校验输入格式，不运行技能、不扣积分、不生成产物。</p><form onSubmit={e=>{e.preventDefault();setReceipt(testSkillInput(store,user,selected.id,advanced?raw:JSON.stringify(formInput(selected.fields))))}}>
 <label className="source"><input disabled={availability!=='已启用'} type="checkbox" checked={advanced} onChange={e=>switchInputMode(e.target.checked)}/>高级输入（JSON）</label>{advanced?<label className="field">测试参数<textarea disabled={availability!=='已启用'} maxLength={20000} value={raw} onChange={e=>{setRaw(e.target.value);setReceipt(null)}}/></label>:selected.fields.length?selected.fields.map(f=><label className="field" key={f.name}>{f.name}（{f.required?'必填':'选填'}）{f.type==='boolean'?<select disabled={availability!=='已启用'} required={f.required} value={values[f.name]||''} onChange={e=>{setValues({...values,[f.name]:e.target.value});setReceipt(null)}}><option value="">请选择</option><option value="true">是</option><option value="false">否</option></select>:<input disabled={availability!=='已启用'} required={f.required} type={f.type==='number'?'number':'text'} step="any" value={values[f.name]||''} onChange={e=>{setValues({...values,[f.name]:e.target.value});setReceipt(null)}}/>}</label>):<p className="muted">此技能没有预定义参数，可直接校验空输入或使用高级输入。</p>}<button className="primary" disabled={availability!=='已启用'}>校验输入</button>{availability!=='已启用'&&<p>{availability==='目标失效'?'目标分身已失效，请重新编辑配置。':'技能已停用，请先在配置中启用。'}</p>}</form>{receipt&&<div className="notice" role="status"><b>{receipt.ok?'输入校验通过':'输入校验失败'}</b><p>{receipt.message}</p>{receipt.result&&<pre>{JSON.stringify(receipt.result,null,2)}</pre>}</div>}</>}
 {tab === '使用情况' && <>
   <h3>使用分身</h3>
   {!['prompt','builtin'].includes(selected.kind)&&<p className="notice">此历史类型无法用于商品会话。已有配置可以保留或解除，新增使用请创建指令技能。</p>}
   {linkedAvatars.length>8&&<input aria-label="搜索使用分身" placeholder="搜索分身名称" value={avatarQuery} onChange={e=>{setAvatarQuery(e.target.value);setAvatarPage(1)}}/>}
   {matchedAvatars.slice((avatarCurrent-1)*8,avatarCurrent*8).map(avatar => <div className="course-list-toolbar" key={avatar.id}>
     <span>{avatar.name}{availability!=='已启用'&&<small className="muted"> · {availability}</small>}</span>
     <button aria-label={`配置${avatar.name}的能力`} onClick={() => onAvatars(avatar.id)}>前往能力配置</button>
   </div>)}
   {linkedAvatars.length>0&&matchedAvatars.length===0&&<p className="muted">未找到匹配的分身</p>}
   {avatarPages>1&&<div className="knowledge-pagination"><span>共 {matchedAvatars.length} 个 · 第 {avatarCurrent} / {avatarPages} 页</span><div className="actions"><button disabled={avatarCurrent<=1} onClick={()=>setAvatarPage(avatarCurrent-1)}>上一页</button><button disabled={avatarCurrent>=avatarPages} onClick={()=>setAvatarPage(avatarCurrent+1)}>下一页</button></div></div>}
   {linkedAvatars.length === 0 && <p className="muted">{availability==='目标失效'?'目标分身已失效，请重新配置。':availability==='已停用'?'技能已停用，启用后才可新增关联。':!['prompt','builtin'].includes(selected.kind)?'历史类型无法用于商品会话。':!avatars.length?'创建分身后，可在能力配置中选择此技能。':eligibleAvatars.length?'尚未关联分身，可在分身的能力配置中选择此技能。':'当前没有可关联的分身（不能形成自调用或循环调用）。'}</p>}
   {availability==='已启用'&&eligibleAvatars.length>0&&<><h3>可配置的分身</h3>
    {eligibleAvatars.length>8&&<input aria-label="搜索可配置分身" placeholder="搜索分身名称" value={eligibleQuery} onChange={e=>{setEligibleQuery(e.target.value);setEligiblePage(1)}}/>}
    {matchedEligible.slice((eligibleCurrent-1)*8,eligibleCurrent*8).map(a=><div className="course-list-toolbar" key={a.id}><span>{a.name}</span><button aria-label={'配置'+a.name+'的能力'} onClick={()=>onAvatars(a.id)}>配置能力</button></div>)}
    {!matchedEligible.length&&<p className="muted">没有匹配的分身。</p>}
    {eligiblePages>1&&<div className="knowledge-pagination"><span>共 {matchedEligible.length} 个 · 第 {eligibleCurrent} / {eligiblePages} 页</span><div className="actions"><button disabled={eligibleCurrent===1} onClick={()=>setEligiblePage(eligibleCurrent-1)}>上一页</button><button disabled={eligibleCurrent===eligiblePages} onClick={()=>setEligiblePage(eligibleCurrent+1)}>下一页</button></div></div>}
   </>}
   {availability==='已启用'&&!avatars.length&&<button onClick={()=>onAvatars()}>前往创建分身</button>}
   {selectedReferences.length>0&&<><h3>技能商品引用</h3><p className="muted">共 {selectedReferences.length} 个，商品配置在运营实训中管理。</p><div className="skill-reference-list">{selectedReferences.map(p=><div className="course-list-toolbar" key={p.id}><span>{p.name}</span><small>{p.status}</small></div>)}</div></>}
 </>}
 {selected.kind!=='builtin'&&deletionBlock&&<div className="notice" role="status"><p>{deletionBlock}</p><button onClick={()=>{setDetail('');onNavigate('技能商品')}}>前往技能商品</button></div>}<div className="modal-actions">{selected.kind!=='builtin'&&<><button disabled={!!deletionBlock} title={deletionBlock||'删除技能'} onClick={()=>{setDetail('');setRemove(selected.id)}}>删除</button><button className="primary" onClick={()=>edit(selected)}>编辑配置</button></>}</div></section></div>}
 </div>
}
