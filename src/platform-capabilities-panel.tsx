import {useState,useRef,useEffect} from 'react';
import {Cable,Plus,Layers3,Radio,Wrench,Search,Plug,Activity} from 'lucide-react';
import type {Store,User} from './identity';
import {platformSkills,platformSkillIssue,savePlatformSkill,platformSkillUsage,platformSkillOfficialUsage,platformSkillDeletionIssue,removePlatformSkill} from './platform-skills';
import type {PlatformSkill} from './platform-skills';
import {isOfficialSkill,officialSkillExample} from './platform-skill-templates';
import {saveStudio,saveMcp,useSchoolTools,invokeSchoolTool,readTools} from './school-tools';
import {discoverMcpTools,requestMcp,mcpInput,validateMcpInput,mcpResultFailed,saveMcpService,validMcpEndpoint,recordMcpCall} from './platform-mcp';
import type {McpService,McpTool} from './platform-mcp';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';
import {PlatformSkillDraftAssistant} from './platform-skill-draft-assistant';
import type {AssistantActivity} from './platform-skill-draft-assistant';
import {SkillEditorIcon} from './skill-editor-icon';
import {SkillPackageEditor} from './skill-package-editor';
import {makeSkillPackage} from './skill-package';
import {enabledSkillCategories} from './skill-categories';
import './platform-capabilities.css';
import './skill-editor.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:{current:(()=>boolean)|null};editId?:string;onCloseEditor?:()=>void};
const roles=['教师端','学生端'] as const;
const newSkill=():PlatformSkill=>({id:'builtin-'+crypto.randomUUID(),name:'',description:'',category:'教学辅助',instruction:'',fields:[],outputSchema:'{"type":"object"}',roles:[...roles],enabled:true,updatedAt:''});
const newService=():McpService=>({id:'mcp-'+crypto.randomUUID(),name:'',endpoint:'',enabled:false,tools:[],updatedAt:''});
function RoleChecks({value,onChange,describe=false}:{value:PlatformSkill['roles'];onChange:(v:PlatformSkill['roles'])=>void;describe?:boolean}){
 return <div className="cap-role-checks">{roles.map(r=><label key={r} className={value.includes(r)?'checked':''}><input type="checkbox" checked={value.includes(r)} onChange={e=>onChange(e.target.checked?[...value,r]:value.filter(x=>x!==r))}/>{describe?<span><b>{r}</b><small>{r==='教师端'?'备课、教学与课程辅导':'学习、练习与自主探索'}</small></span>:r}</label>)}</div>;
}
function Dialog({title,onClose,children,editor=false}:{title:string;onClose:()=>void;children:React.ReactNode;editor?:boolean}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay"><div ref={ref} className={'modal cap-dialog'+(editor?' skill-editor':'')} role="dialog" aria-modal="true" aria-label={title}>
  <div className="modal-head">{editor?<><div className="skill-editor-heading"><span className="skill-editor-mark"><SkillEditorIcon kind="skill"/></span><div><span className="skill-editor-kicker">平台技能</span><h2>{title}</h2><p>定义技能如何完成任务，并设置可使用的角色。</p></div></div><button className="skill-editor-close" aria-label="关闭" onClick={onClose}>×</button></>:<><h2>{title}</h2><button aria-label="关闭" onClick={onClose}>×</button></>}</div>{children}
 </div></div>;
}
export function PlatformSkillsPanel({store,user,setStore,notify,leaveGuard,editId,onCloseEditor}:Props){
 const [query,setQuery]=useState(''),[status,setStatus]=useState('全部'),[category,setCategory]=useState('全部'),[page,setPage]=useState(1),[draft,setDraft]=useState<PlatformSkill|null>(null),[original,setOriginal]=useState(''),[test,setTest]=useState<PlatformSkill|null>(null),[raw,setRaw]=useState('{}'),[result,setResult]=useState(''),[deleting,setDeleting]=useState<PlatformSkill|null>(null),[deleteError,setDeleteError]=useState('');
 const [assistant,setAssistant]=useState<AssistantActivity>({dirty:false,busy:false});
 const [packageOpen,setPackageOpen]=useState(false);
 const [fillNotice,setFillNotice]=useState(''),[advancedOpen,setAdvancedOpen]=useState(false);

 const [reviewing,setReviewing]=useState(false),[assistantSeed,setAssistantSeed]=useState('');
 const advancedRef=useRef<HTMLDetailsElement>(null);
 const nameRef=useRef<HTMLInputElement>(null);
 const all=platformSkills(store),categories=[...new Set(all.map(k=>k.category))].sort(),shown=all.filter(k=>(status==='全部'||k.enabled===(status==='启用'))&&(category==='全部'||k.category===category)&&[k.name,k.category,k.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(shown.length/12)),current=Math.min(page,pages),rows=shown.slice((current-1)*12,current*12);
 useEffect(()=>{if(editId){if(editId==='new')open({...newSkill(),category:enabledSkillCategories(store)[0]||''});else {const k=all.find(x=>x.id===editId);if(k)open(k);else onCloseEditor?.()}}},[editId]);
 const dirty=!!draft&&(JSON.stringify(draft)!==original||assistant.dirty||assistant.busy);
 useEffect(()=>{
  if(!dirty)return;
  const guard=()=>window.confirm(assistant.busy?'模型正在生成。离开将停止等待，供应商仍可能收取接口费用。是否离开？':'离开将放弃未保存的技能配置和助手草稿。');
  if(leaveGuard)leaveGuard.current=guard;
  return()=>{if(leaveGuard?.current===guard)leaveGuard.current=null};
 },[dirty,leaveGuard,assistant.busy]);
 const open=(k:PlatformSkill)=>{setAssistant({dirty:false,busy:false});setFillNotice('');setReviewing(false);setAssistantSeed('');setAdvancedOpen(false);setDraft(structuredClone(k));setOriginal(JSON.stringify(k))};
 const close=()=>{if((assistant.busy||assistant.dirty||draft&&JSON.stringify(draft)!==original)&&!window.confirm(assistant.busy?'停止等待并放弃当前配置？供应商仍可能收取接口费用。':'放弃未保存的技能配置和助手草稿？'))return;setDraft(null);onCloseEditor?.()};
 const patch=(v:Partial<PlatformSkill>)=>setDraft(d=>d?{...d,...v}:d);
 const filled=(message:string)=>{setFillNotice(message);requestAnimationFrame(()=>nameRef.current?.focus())};
 const issue=draft?platformSkillIssue(store,draft):'';
 const missing=draft?[!draft.name.trim()&&'技能名称',!draft.category.trim()&&'能力分类',!draft.description.trim()&&'用途说明',!draft.instruction.trim()&&'执行说明',!draft.roles.length&&'开放范围'].filter(Boolean):[];
 const advancedIssue=!!issue&&/参数|JSON|输出结构/.test(issue);
 const deleteIssue=deleting?platformSkillDeletionIssue(store,deleting.id):'';
 async function confirmDelete(){
  if(!deleting)return;const next=removePlatformSkill(store,user,deleting.id);
  if(next===store){setDeleteError(platformSkillDeletionIssue(store,deleting.id)||'无权删除此技能。');return}
  if(store.school){
   try{setStore(await saveStudio(store,deleting.id));setDeleting(null);notify('技能已删除')}
   catch(e){setDeleteError(e instanceof Error?e.message:'删除失败')}
   return;
  }
  try{persistEditorStore(next,store)}catch(e){setDeleteError(e instanceof Error?e.message:'删除失败');return}
  setStore(next);setDeleting(null);notify('技能已删除');
 }
 const save=async()=>{if(!draft||!all.some(k=>k.id===draft.id)&&!reviewing)return;
  if(assistant.busy)return;
  if((assistant.dirty)&&!window.confirm('仅保存下方技能表单？尚未填入的助手草稿将丢弃。'))return;
  const old=all.find(k=>k.id===draft.id),removed=old?.roles.filter(r=>!draft.roles.includes(r))||[];
  const official=platformSkillOfficialUsage(store,draft.id);
  if(old&&official.published&&(old.enabled!==draft.enabled||old.instruction!==draft.instruction||JSON.stringify(old.skillPackage)!==JSON.stringify(draft.skillPackage))&&!window.confirm('此技能关联 '+official.published+' 个已发布官方分身。保存后将影响其后续会话，停用会使分身暂不可用。继续？'))return;
  if(removed.length&&!window.confirm('取消向'+removed.join('、')+'开放后，将解除这些角色的分身关联。是否继续？'))return;
  const next=savePlatformSkill(store,user,draft);if(next===store){notify(issue||'未保存，请检查权限和配置');return}
  if(store.school){
   // The original form supplies parameters. Publication still goes through Studio.
   const {blank}=await import('./skill-studio');
   const prior=store.skillStudio?.find(item=>item.id===draft.id);
   const {skillPackage:pkg,fields}=draft;
   const data={...blank(),...prior?.data,name:draft.name,category:draft.category,desc:draft.description,instruction:draft.instruction,
    roles:draft.roles.map(r=>r.slice(0,-1)),fields,param:fields[0]?.name??'',paramType:fields[0]?.type??'string',schema:draft.outputSchema,
    slug:pkg?.slug,main:pkg?.files.find(f=>f.path==='SKILL.md'),extras:pkg?.files.filter(f=>f.path!=='SKILL.md')??[]};
   try{
    const saved=await saveStudio(store,draft.id,{id:draft.id,data,draft:true,history:prior?.history??[],off:prior?.off??false,updated:prior?.updated??''});
    setStore(saved);setDraft(null);onCloseEditor?.();notify('已保存为技能草稿，请调试后再发布。');
   }catch(e){notify(e instanceof Error?e.message:'保存失败')}
   return;
  }
  try{persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'保存失败');return}
  setStore(next);setDraft(null);onCloseEditor?.();notify('内置技能已保存')
 };
 async function toggleSkill(k:PlatformSkill){
  const products=Object.values(store.personal).reduce((n,p)=>n+(p.trainingProducts||[]).filter(x=>x.skillId===k.id&&['待审核','已发布'].includes(x.status)).length,0);
  const official=platformSkillOfficialUsage(store,k.id);
  if(!window.confirm((k.enabled?'停用':'启用')+'此技能？关联分身 '+platformSkillUsage(store,k.id)+' 个，其中已发布官方分身 '+official.published+' 个，审核中或已发布师生服务 '+products+' 个。'+(k.enabled&&(products||official.published)?'停用后相关服务将无法使用。':'')))return;
  const next=savePlatformSkill(store,user,{...k,enabled:!k.enabled});if(next===store){notify('状态未更新，请检查权限和配置');return}
  if(store.school){
   const prior=store.skillStudio?.find(item=>item.id===k.id);
   if(!prior){notify('请重新打开技能管理。');return}
   try{setStore(await saveStudio(store,k.id,{...prior,off:k.enabled}));notify('技能状态已更新')}
   catch(e){notify(e instanceof Error?e.message:'保存失败')}
   return;
  }
  try{persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'保存失败');return}
  setStore(next);notify('技能状态已更新');
 }
 return <div className="cap-workspace cap-skill-workspace">
  {!editId&&<section className="cap-surface cap-skill-catalog"><div className="cap-section-heading"><div><h2>内置技能目录</h2><p>维护任务指引与参数，供师生配置到分身。</p></div><button className="primary" onClick={()=>open(newSkill())}>＋ 新增内置技能</button></div>
   <div className="cap-summary" aria-label="技能统计"><span><strong>{all.length}</strong> 项技能</span><span><strong>{all.filter(k=>k.enabled).length}</strong> 项启用</span><span><strong>{all.reduce((n,k)=>n+platformSkillUsage(store,k.id),0)}</strong> 次分身关联</span></div>
   <details className="cap-usage-guide"><summary>如何开放平台技能</summary><ol><li>平台预设是平台提供的技能之一，可编辑用途和开放角色。</li><li>教师或学生进入「我的分身 → 配置 → 能力配置」，选择适合的技能并保存。</li><li>创建并发布关联技能的服务后，已配置的模型可使用技能指引。参数校验仅检查输入结构。</li><li>需要新技能时，点击「新增内置技能」，由助手起草并检查后保存。取消角色开放前须先处理该角色的审核中或已发布服务。</li></ol></details>
   <div className="cap-filters"><input aria-label="搜索内置技能" placeholder="搜索名称、分类或用途" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/><select aria-label="技能分类" value={category} onChange={e=>{setCategory(e.target.value);setPage(1)}}>{['全部',...categories].map(x=><option key={x} value={x}>{x==='全部'?'全部分类':x}</option>)}</select><select aria-label="技能状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}>{['全部','启用','停用'].map(x=><option key={x} value={x}>{x==='全部'?'全部状态':x}</option>)}</select>
   {(query||category!=='全部'||status!=='全部')&&<button onClick={()=>{setQuery('');setCategory('全部');setStatus('全部');setPage(1)}}>清除筛选</button>}<small>共 {shown.length} 项</small></div>
   <div className="cap-skill-grid">{rows.map(k=><article className="cap-skill-card" key={k.id}>
    <div className="cap-skill-top"><div className="cap-skill-kind"><span className="cap-skill-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z"/><path d="m4 12 8 4.5 8-4.5M4 16.5l8 4.5 8-4.5"/></svg></span><span className="cap-category">{k.category}</span></div><span className={'cap-status '+(k.enabled?'on':'')}>{k.enabled?'已启用':'已停用'}</span></div>
    <div className="cap-skill-title"><h3>{k.name}</h3>{isOfficialSkill(k.id)&&<span className="cap-official">平台预设</span>}</div><p className="cap-skill-description">{k.description}</p>
    <dl className="cap-skill-meta"><div><dt>开放范围</dt><dd>{k.roles.join('、')}</dd></div><div><dt>关联分身</dt><dd>{platformSkillUsage(store,k.id)} 个</dd></div><div><dt>输入参数</dt><dd>{k.fields.length} 项</dd></div></dl>
    <div className="cap-skill-footer"><button className="cap-edit-action" onClick={()=>open(k)}>编辑技能</button>{k.fields.length>0&&<button onClick={()=>{setTest(k);setRaw(JSON.stringify(Object.fromEntries(k.fields.map(f=>[f.name,f.type==='number'?0:f.type==='boolean'?false:''])),null,2));setResult('')}}>校验参数</button>}<button className="cap-state-action" onClick={()=>toggleSkill(k)}>{k.enabled?'停用':'启用'}</button><button className="cap-delete-action" onClick={()=>{setDeleting(k);setDeleteError('')}}>删除</button></div>
   </article>)}</div>
   {!shown.length&&<p className="cap-empty">没有符合条件的技能，请调整筛选条件。</p>}
   {pages>1&&<div className="cap-pagination"><span>第 {current} / {pages} 页</span><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</section>}
  {draft&&<Dialog editor title={all.some(k=>k.id===draft.id)?'编辑内置技能':'新增内置技能'} onClose={close}>
   <div className="skill-editor-body">
   {(all.some(k=>k.id===draft.id)||!reviewing)&&<section className="skill-editor-section skill-editor-sources">
    <div className="skill-section-heading"><h3>技能创建助手</h3><p>描述任务，生成草稿后检查内容和开放范围。</p></div>
    <div className="skill-source-options">
    <PlatformSkillDraftAssistant store={store} user={user} startOpen={!all.some(k=>k.id===draft.id)} initialRequest={assistantSeed} onActivityChange={setAssistant} onApply={d=>{
    if((draft.name||draft.description||draft.instruction)&&!window.confirm('用助手草稿替换名称、用途和执行说明？其他配置将保留。'))return false;
    patch({name:d.name,description:d.description,instruction:d.instruction,...(d.files?.length?{skillPackage:makeSkillPackage(d.name,d.description,d.instruction,d.files.map(f=>({...f,encoding:'utf8' as const})))}:{})});
    setAssistant({dirty:false,busy:false});setReviewing(true);filled('助手草稿已填入，请检查内容并保存。');
    return true;
   }}/>
    </div>
   </section>}
   {(all.some(k=>k.id===draft.id)||reviewing)&&<div className="skill-editor-layout">
   <section className="skill-editor-main">
    <div className="skill-section-heading"><h3>技能内容</h3><p>告诉分身这项技能做什么，以及如何完成。</p></div>
    {fillNotice&&<p className="skill-inline-note" role="status">{fillNotice}</p>}
    {isOfficialSkill(draft.id)&&<p className="skill-inline-note">配置参考：{officialSkillExample(draft.id)}</p>}
   <div className="skill-field-row">
   <label className="field">技能名称<input ref={nameRef} required placeholder="例如：课程案例分析" maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label><label className="field">能力分类<select required value={enabledSkillCategories(store).includes(draft.category)?draft.category:''} onChange={e=>patch({category:e.target.value})}><option value="">请选择启用分类</option>{enabledSkillCategories(store).map(c=><option key={c}>{c}</option>)}</select></label>
   </div>
   <label className="field">用途说明<textarea required rows={3} placeholder="简要说明适合什么场景，能帮助用户完成什么任务。" maxLength={500} value={draft.description} onChange={e=>patch({description:e.target.value})}/></label>
   <label className="field">执行说明<textarea required rows={6} placeholder="例如：先提炼案例背景，再分析核心问题，最后给出有依据的建议。信息不足时先询问用户。" maxLength={12000} value={draft.instruction} onChange={e=>patch({instruction:e.target.value})}/><small>模型会参考这段说明完成任务。可写步骤、输出要求和信息不足时的处理方式。</small></label>
   <button type="button" onClick={()=>setPackageOpen(true)}>编辑技能包文件</button>
   <details ref={advancedRef} className="skill-advanced" open={advancedOpen} onToggle={e=>setAdvancedOpen(e.currentTarget.open)}><summary><span>高级设置</span><small>输入参数与输出格式 · 通常可保留默认值</small></summary>
   <div className="skill-advanced-body">
   <div><div className="cap-toolbar"><strong>输入参数</strong><button onClick={()=>patch({fields:[...draft.fields,{name:'',type:'string',required:true}]})} disabled={draft.fields.length>=20}>＋ 添加参数</button></div>
    <p className="muted">需要校验固定输入时添加参数，最多 20 项。参数名使用英文、数字或下划线，并以英文或下划线开头。</p>
    {draft.fields.map((f,i)=><div className="cap-param" key={i}><input aria-label={'参数名 '+(i+1)} placeholder="英文参数名" maxLength={40} value={f.name} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,name:e.target.value}:x)})}/><select aria-label={'参数类型 '+(i+1)} value={f.type} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,type:e.target.value as typeof f.type}:x)})}><option value="string">文本</option><option value="number">数字</option><option value="boolean">是或否</option></select><label><input type="checkbox" checked={f.required} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,required:e.target.checked}:x)})}/>必填</label><button aria-label={'移除参数 '+(i+1)} onClick={()=>patch({fields:draft.fields.filter((_,j)=>i!==j)})}>移除</button></div>)}</div>
   <label className="field">输出 JSON Schema<textarea value={draft.outputSchema} onChange={e=>patch({outputSchema:e.target.value})}/><small>用于描述输出结构，当前不会强制约束模型回复格式。</small></label>
   </div></details>
   </section>
   <aside className="skill-editor-aside">
    <div className="skill-aside-heading"><span className="skill-source-icon"><SkillEditorIcon kind="scope"/></span><h3>开放范围</h3></div>
    <p>选择哪些角色可以在技能库中使用此技能，至少选择一项。</p>
    <RoleChecks describe value={draft.roles} onChange={roles=>patch({roles})}/>
    <div className="skill-aside-guide"><strong>保存后如何使用</strong><ol><li>技能进入对应角色的技能库。</li><li>师生在分身能力配置中选择技能。</li><li>关联服务发布后可用于服务会话。</li></ol></div>
   </aside>
   </div>}</div>
   <div className="modal-actions">
    <div className="skill-save-status" role="status">{assistant.busy?'助手正在生成，请等待或停止。':missing.length?'待填写 '+missing.join('、'):issue|| (assistant.dirty?'助手草稿尚未填入':JSON.stringify(draft)===original?'暂无修改':'配置已就绪')}
     {advancedIssue&&<button onClick={()=>{setAdvancedOpen(true);requestAnimationFrame(()=>advancedRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'}))}}>查看高级设置</button>}
    </div>
    {reviewing&&!all.some(k=>k.id===draft.id)&&<button onClick={()=>{setAssistantSeed(draft.instruction);setReviewing(false);setAssistant({dirty:false,busy:false})}}>返回创建助手</button>}
    <button onClick={close}>取消</button>{(all.some(k=>k.id===draft.id)||reviewing)&&<button className="primary" disabled={assistant.busy||!!issue||JSON.stringify(draft)===original} onClick={save}>保存技能</button>}
   </div></Dialog>}
  {draft&&packageOpen&&<SkillPackageEditor school={store.school} principalId={user.id} initial={{name:draft.name,description:draft.description,kind:'prompt',config:draft.instruction,skillPackage:draft.skillPackage,fields:draft.fields,outputSchema:draft.outputSchema,avatarIds:[],enabled:draft.enabled}} onClose={()=>setPackageOpen(false)} onSave={input=>{patch({name:input.name,description:input.description,instruction:input.config,skillPackage:input.skillPackage});setPackageOpen(false);return ''}}/>}
  {deleting&&<Dialog title="删除内置技能" onClose={()=>setDeleting(null)}><p>确认删除「{deleting.name}」？</p><p className="muted">删除后将从平台技能目录移除，师生无法再次选择。已有历史版本会保留。</p>
   {isOfficialSkill(deleting.id)&&<p className="cap-form-note">此技能为官方模板，删除后不会自动恢复。</p>}
   {(deleteIssue||deleteError)&&<p className="cap-error" role="alert">{deleteIssue||deleteError}</p>}
   <div className="modal-actions"><button onClick={()=>setDeleting(null)}>取消</button><button className="cap-delete-action" disabled={!!deleteIssue} onClick={confirmDelete}>确认删除</button></div></Dialog>}
  {test&&<Dialog title={'测试 · '+test.name} onClose={()=>setTest(null)}><label className="field">输入 JSON<textarea value={raw} onChange={e=>{setRaw(e.target.value);setResult('')}}/></label><p className="muted">此处校验输入结构。实际对话效果需在挂载后的服务会话中验证。</p>{result&&<p role="status">{result}</p>}<div className="modal-actions"><button onClick={()=>setTest(null)}>关闭</button><button className="primary" onClick={()=>{try{const v=mcpInput(raw);const bad=Object.keys(v).some(k=>!test.fields.some(f=>f.name===k))||test.fields.some(f=>f.required&&!Object.hasOwn(v,f.name)||Object.hasOwn(v,f.name)&&typeof v[f.name]!==f.type);setResult(bad?'参数缺失或类型不匹配。':'输入结构校验通过。')}catch{setResult('请输入有效 JSON 对象。')}}}>校验输入</button></div></Dialog>}
 </div>;
}

export function McpManagementPanel({store,user,setStore,notify}:Props){
 useSchoolTools(store,'mcp',setStore,notify);
 const persistMcp=async(item:McpService,message:string)=>{
  if(busy)return;
  const next=saveMcpService(store,user,item);
  if(next===store){setError('请检查服务名称、地址和工具授权。');return}
  setBusy(true);
  try{
   if(store.school&&!item.endpoint.startsWith('https://'))throw Error('校方工具需要 HTTPS 地址。');
   setStore(store.school?await saveMcp(store,item):next);
   setDraft(null);notify(message);
  }catch(e){const msg=e instanceof Error?e.message:'工具服务未保存。';setError(msg);notify(msg)}
  finally{setBusy(false)}
 };
 const latest=useRef(store);latest.current=store;
 const [logLimit,setLogLimit]=useState(20);
 const [draft,setDraft]=useState<McpService|null>(null),[original,setOriginal]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[query,setQuery]=useState(''),[test,setTest]=useState<{service:McpService;tool:McpTool}|null>(null),[raw,setRaw]=useState('{}'),[result,setResult]=useState('');
 const all=store.mcpServices||[],filtered=all.filter(s=>[s.name,...s.tools.map(t=>t.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const open=(s:McpService)=>{setDraft(structuredClone(s));setOriginal(JSON.stringify(s));setError('')};
 const close=()=>{if(busy)return;if(draft&&JSON.stringify(draft)!==original&&!window.confirm('放弃未保存的 MCP 配置？'))return;setDraft(null)};
 const patch=(v:Partial<McpService>)=>setDraft(d=>d?{...d,...v}:d);
 const toolPatch=(name:string,v:Partial<McpTool>)=>{if(draft)patch({tools:draft.tools.map(t=>t.name===name?{...t,...v}:t)})};
 async function discover(){if(!draft)return;setBusy(true);setError('');try{const found=await discoverMcpTools(draft.endpoint);patch({tools:found.map(t=>{const old=draft.tools.find(x=>x.name===t.name);return old&&old.description===t.description&&old.readOnly===t.readOnly&&JSON.stringify(old.inputSchema)===JSON.stringify(t.inputSchema)?{...t,enabled:old.enabled,roles:old.roles}:t})});notify('已发现 '+found.length+' 个工具，请配置授权后保存')}catch(e){setError(e instanceof Error?e.message:'连接失败，请检查地址、网络和跨域配置。')}finally{setBusy(false)}}
 const save=()=>{if(draft)void persistMcp(draft,'MCP 服务已保存')};
 async function runTest(){if(!test||busy)return;
  const currentService=latest.current.mcpServices?.find(s=>s.id===test.service.id&&s.enabled),currentTool=currentService?.tools.find(t=>t.name===test.tool.name);
  if(!currentService||!currentTool||currentService.endpoint!==test.service.endpoint||JSON.stringify(currentTool.inputSchema)!==JSON.stringify(test.tool.inputSchema)){setResult('服务或工具配置已变更，请关闭后重新打开。');return}
  let input;try{input=validateMcpInput(raw,currentTool.inputSchema)}catch(e){setResult(e instanceof Error?e.message:'请输入有效 JSON 对象。');return}
  if(!window.confirm('将向该 MCP 服务发送输入并调用工具，是否继续？'))return;setBusy(true);setResult('');const start=Date.now();let status:'成功'|'失败'='失败';
  const ref={serviceId:test.service.id,toolName:test.tool.name};
  try{
   const value=store.school?await invokeSchoolTool(store,ref,input):await requestMcp(currentService.endpoint,'tools/call',{name:currentTool.name,arguments:input});setResult(JSON.stringify(value,null,2));status=mcpResultFailed(value)?'失败':'成功'}catch(e){setResult(e instanceof Error?e.message:'调用失败')}
  finally{
   const current=latest.current;
   try{
    const next=current.school?{...current,mcpCallRecords:(await readTools(current.school,'mcp')).records}:recordMcpCall(current,user,ref,undefined,status,Date.now()-start);
    if(next!==current)setStore(next);
   }catch{notify('调用记录未确认，请勿重复调用。')}finally{setBusy(false)}
  }
 }
 return <div className="cap-workspace mcp-console"><header className="mcp-hero"><div className="mcp-hero-main"><span className="mcp-mark"><Cable size={25}/></span><div><span className="mcp-kicker">外部连接</span><h2>MCP 服务与工具</h2><p>管理外部服务、工具授权与调用记录。</p></div></div><button className="primary mcp-connect" onClick={()=>open(newService())}><Plus size={17}/> 接入服务</button></header>
  <div className="mcp-stats" aria-label="服务统计">{[{label:'服务总数',value:all.length,Icon:Layers3},{label:'已启用服务',value:all.filter(s=>s.enabled).length,Icon:Radio},{label:'已开放工具',value:all.filter(s=>s.enabled).reduce((n,s)=>n+s.tools.filter(t=>t.enabled&&t.roles.length).length,0),Icon:Wrench}].map(({label,value,Icon})=><div className="mcp-stat" key={label}><span className="mcp-stat-icon"><Icon size={18}/></span><div><small>{label}</small><strong>{value}</strong></div></div>)}</div>
  <section className="cap-surface mcp-catalog"><div className="mcp-section-head"><div><span className="mcp-section-kicker">连接管理</span><h2>服务目录 <span className="mcp-count">{filtered.length}</span></h2><p>查看服务工具，管理授权并测试调用。</p></div><div className="mcp-search"><Search size={17}/><input aria-label="搜索 MCP 服务" placeholder="搜索服务或工具" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="清除搜索" onClick={()=>setQuery('')}>×</button>}</div></div>
   {filtered.map(s=><article className="cap-service" key={s.id}><div className="cap-toolbar"><div className="cap-service-title"><h3>{s.name}</h3><p>{s.endpoint}</p></div><div className="cap-actions"><span className={'cap-status '+(s.enabled?'on':'')}>{s.enabled?'启用':'停用'}</span><button onClick={()=>open(s)}>配置</button><button onClick={()=>{if(!window.confirm((s.enabled?'停用':'启用')+'此服务？'+(s.enabled?'停用后关联分身将无法使用其工具。':'')))return;void persistMcp({...s,enabled:!s.enabled},'服务状态已更新')}}>{s.enabled?'停用':'启用'}</button></div></div>
    <details className="cap-service-details" open={!!query||undefined}><summary>工具列表 <span>{s.tools.length} 个</span></summary>
    {s.tools.map(t=><div className="cap-tool-row" key={t.name}><span><b>{t.name}</b><small>{t.description||'暂无说明'} · {t.roles.join('、')||'未开放'}</small></span><span className={'cap-status '+(t.enabled?'on':'')}>{t.enabled?'启用':'停用'}</span><button disabled={!s.enabled} onClick={()=>{setTest({service:s,tool:t});setRaw('{}');setResult('')}}>测试调用</button></div>)}
    {!s.tools.length&&<p className="cap-empty">请在配置中连接并发现工具。</p>}</details></article>)}
   {!filtered.length&&<div className="mcp-empty"><span className="mcp-empty-icon">{query?<Search size={24}/>:<Plug size={24}/>}</span><strong>{query?'没有匹配的服务':'尚未接入服务'}</strong><p>{query?'试试其他服务名称或工具名称。':'接入 MCP 服务后，即可发现工具并设置角色授权。'}</p><button onClick={()=>query?setQuery(''):open(newService())}>{query?'清除搜索':'接入第一个服务'}</button></div>}</section>
  <section className="cap-surface mcp-records"><div className="mcp-section-head"><div><span className="mcp-section-kicker">运行监控</span><h2><Activity size={19}/> 调用记录</h2><p>{store.school?'仅列出获得服务端核验回执的调用；不含浏览器自报结果。':'最近 500 条本地记录，包含调用状态和耗时。'}</p></div></div>
   {(store.mcpCallRecords||[]).slice(0,logLimit).map(r=><div className="cap-tool-row" key={r.id}><span><b>{r.ref.toolName}</b><small>{store.users.find(u=>u.id===r.actorId)?.name||r.actorId} · {r.origin==='avatar'?'分身调用':r.origin==='admin'?'管理端测试':store.school?'历史来源未记录':r.avatarId===undefined?'管理端测试':'分身 '+r.avatarId} · {new Date(r.time).toLocaleString('zh-CN')}</small></span><span>{r.durationMs} ms</span><span className={'cap-status '+(r.status==='成功'?'on':'')}>{r.status}</span></div>)}
   {!store.mcpCallRecords?.length&&<div className="mcp-record-empty"><Activity size={16}/> 暂无调用记录</div>}{(store.mcpCallRecords?.length||0)>logLimit&&<button onClick={()=>setLogLimit(n=>n+20)}>显示更多</button>}</section>
  {draft&&<Dialog title="MCP 服务配置" onClose={close}><fieldset disabled={busy} className="cap-form cap-fieldset"><p className="cap-form-note cap-wide">先填写服务地址并发现工具，再逐项设置启用状态与角色授权。</p><label className="field">服务名称<input value={draft.name} maxLength={80} onChange={e=>patch({name:e.target.value})}/></label><label className="field">Streamable HTTP 地址<input value={draft.endpoint} placeholder="https://example.edu/mcp" onChange={e=>{if(draft.tools.length&&!window.confirm('修改地址将清除已发现工具及授权，继续？'))return;patch({endpoint:e.target.value,tools:[]})}}/></label>
   <div className="cap-wide cap-toolbar"><strong>工具授权</strong><button disabled={busy||!validMcpEndpoint(draft.endpoint)} onClick={()=>void discover()}>{busy?'连接中…':'连接并发现工具'}</button></div>
   {draft.tools.map(t=><div className="cap-wide cap-tool-edit" key={t.name}><div className="cap-toolbar"><b>{t.name}</b><label><input type="checkbox" checked={t.enabled} onChange={e=>toolPatch(t.name,{enabled:e.target.checked})}/> 启用工具</label></div><small>{t.description||'暂无说明'} · {t.readOnly?'服务声明为只读':'调用前请确认影响'}</small><div className="cap-role-label">开放给</div><RoleChecks value={t.roles} onChange={roles=>toolPatch(t.name,{roles})}/></div>)}
   <label><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 启用服务</label></fieldset>
   {error&&<p role="alert" className="cap-error">{error}</p>}<p className="muted">浏览器直连仅适用于允许跨域的无凭据服务。生产环境需接入受控服务端及凭据管理。</p>
   <div className="modal-actions"><button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||JSON.stringify(draft)===original||!draft.name.trim()||!validMcpEndpoint(draft.endpoint)} onClick={save}>保存服务</button></div></Dialog>}
  {test&&<Dialog title={'测试工具 · '+test.tool.name} onClose={()=>{if(!busy)setTest(null)}}><label className="field">调用参数 JSON<textarea value={raw} onChange={e=>setRaw(e.target.value)}/></label><details><summary>输入结构</summary><pre>{JSON.stringify(test.tool.inputSchema,null,2)}</pre></details>{result&&<pre role="status">{result}</pre>}<div className="modal-actions"><button disabled={busy} onClick={()=>setTest(null)}>关闭</button><button className="primary" disabled={busy} onClick={()=>void runTest()}>{busy?'调用中…':'确认调用'}</button></div></Dialog>}
 </div>;
}
