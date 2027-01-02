import {commitPrivate} from './school-private-save.ts';
import {persistEditorStore} from './local-persistence';
import {useEffect, useRef, useState} from 'react';
import type {Store,User} from './identity';
import {currentProject,isCurrentStore} from './local-persistence';
import {skillsFor,saveSkill,removeSkill,testSkillInput,skillDeletionBlock,skillBackends,skillConfigError,skillAvailability,bindSkill} from './student-skills';
import type {SkillInput,StudentSkill,SkillKind,SkillBackend} from './student-skills';
import './student-skills.css';
import {PersonalSkillStudio} from './personal-skill-studio';
import {useSkillDialog} from './skill-dialog';
import {officialSkillExample} from './platform-skill-templates';
import {skillCategorySettings} from './skill-categories';
import {classifyPersonalSkill,personalSkillCategories} from './personal-skill-categories';
import {PersonalSkillCategoryManager} from './personal-skill-category-manager';
import {PersonalSkillClassifyDialog} from './personal-skill-classify-dialog';
import {SkillPackageEditor} from './skill-package-editor';
import {importSkillPackage,readSkillMain,packageLimits,storeSkillPackage} from './skill-package';
import {Trash2, Layers3, Plus, Upload, Search, PackageOpen, RotateCcw} from 'lucide-react';
import {SkillLibraryHeader} from './skill-library-header';
import {SkillDetailConfig,SkillDetailPackage} from './skill-detail-content';
type Props={store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;notify:(s:string)=>void;onAvatars:(avatarId?:number)=>void;onNavigate:(page:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
const kinds:SkillKind[]=['builtin','prompt','HTTPAPI','script','agent'];
const labels:Record<SkillKind,string>={builtin:'平台技能',prompt:'指令技能',HTTPAPI:'HTTP API',script:'脚本技能',agent:'智能体技能'};
const blank=():SkillInput=>({name:'',description:'',kind:'prompt',fields:[],outputSchema:'{"type":"object"}',config:'',avatarIds:[],enabled:true});
export function StudentSkillsPanel({store,user,setStore,notify,onAvatars,onNavigate,leaveGuard}:Props){
 const skills=skillsFor(store,user),avatars=store.personal[user.id]?.avatars||[];
 const [query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[detail,setDetail]=useState(''),[draft,setDraft]=useState<SkillInput|null>(null),[remove,setRemove]=useState(''),[raw,setRaw]=useState('{}'),[receipt,setReceipt]=useState<ReturnType<typeof testSkillInput>|null>(null);
 const [scope,setScope]=useState('全部'),[page,setPage]=useState(1),[tab,setTab]=useState('技能配置'),[values,setValues]=useState<Record<string,string>>({}),[advanced,setAdvanced]=useState(false),[avatarQuery,setAvatarQuery]=useState(''),[avatarPage,setAvatarPage]=useState(1),[targetQuery,setTargetQuery]=useState(''),[formError,setFormError]=useState('');
 const [category,setCategory]=useState('全部');
 const [personalCategory,setPersonalCategory]=useState('全部'),[categoryManager,setCategoryManager]=useState(false);
 const [classifying,setClassifying]=useState('');
 const personalCategories=personalSkillCategories(store,user);
 useEffect(()=>{if(scope==='平台提供'||kind==='builtin'||personalCategory!=='全部'&&personalCategory!=='未分类'&&!personalCategories.includes(personalCategory)){setPersonalCategory('全部');setPage(1)}},[scope,kind,personalCategory,personalCategories.join('|')]);
 const visibleCategories=new Set(skills.filter(k=>k.kind==='builtin'&&k.category).map(k=>k.category!));
 const categories=[...new Set([...skillCategorySettings(store).map(c=>c.name),...visibleCategories])].filter(c=>visibleCategories.has(c));
 useEffect(()=>{if(scope==='我创建的'||kind!=='全部'&&kind!=='builtin'||category!=='全部'&&!categories.includes(category)){setCategory('全部');setPage(1)}},[scope,kind,category,categories.join('|')]);
 const [studioInitial,setStudioInitial]=useState<SkillInput|null>(null);
 const [studioOpen,setStudioOpen]=useState(false),[editorAdvanced,setEditorAdvanced]=useState(false);
 const [packageEdit,setPackageEdit]=useState<SkillInput|null>(null);const packageImport=useRef<HTMLInputElement>(null);
 const [importing,setImporting]=useState(false),[importError,setImportError]=useState('');
 const searchInput=useRef<HTMLInputElement>(null);
 async function importPackage(file:File|undefined){
  if(!file||importing)return;setImporting(true);setImportError('');try{
   if(file.size>packageLimits.zipBytes)throw Error('ZIP 超过 10 MB');
   const skillPackage=await storeSkillPackage(importSkillPackage(new Uint8Array(await file.arrayBuffer()))),main=readSkillMain(skillPackage);
   if(main.description.length>500)throw Error('技能用途最多 500 字');
   importedOriginal.current=file;setDetail('');setPackageEdit({...blank(),name:main.slug,description:main.description,config:main.instruction,skillPackage});
  }catch(e){setImportError(e instanceof Error?e.message:'导入失败，请检查 ZIP 文件后重试。')}finally{setImporting(false);if(packageImport.current)packageImport.current.value=''}
 }
 function closePackage(){importedOriginal.current=undefined;const id=packageEdit?.id;setPackageEdit(null);if(id)open(id)}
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
 useEffect(()=>{if(!dirty)return;const guard=()=>window.confirm('放弃未保存的技能修改？');if(leaveGuard)leaveGuard.current=guard;return()=>{if(leaveGuard?.current===guard)leaveGuard.current=null}},[dirty,leaveGuard]);
 const pendingDelete = skills.find(skill => skill.id === remove && skill.kind !== 'builtin');
 const selected=skills.find(k=>k.id===detail);
 useSkillDialog(packageEdit||studioOpen?'':pendingDelete?'delete:'+pendingDelete.id:draft?'edit:'+(draft.id||'new'):selected?'detail:'+selected.id:'',()=>{if(pendingDelete){setRemove('');open(pendingDelete.id)}else if(draft)closeDraft();else setDetail('')});
 const shown=skills.filter(k=>(scope==='全部'||(scope==='平台提供'?k.kind==='builtin':k.kind!=='builtin'))&&(kind==='全部'||k.kind===kind)&&(category==='全部'||k.kind==='builtin'&&k.category===category)&&(personalCategory==='全部'||k.kind!=='builtin'&&(k.category||'未分类')===personalCategory)&&[k.name,k.description,k.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(shown.length/10)),current=Math.min(page,pages);
 useEffect(()=>{if(page>pages)setPage(pages)},[page,pages]);
 const open=(id:string,t='技能配置')=>{setDetail(id);setTab(t);setRaw('{}');setValues({});setAdvanced(false);setReceipt(null);setAvatarQuery('');setAvatarPage(1);setEligibleQuery('');setEligiblePage(1);setDraft(null)};
 function markCreated(next:Store){
  const previous=new Set(skills.map(k=>k.id));
  const created=skillsFor(next,user).find(k=>!previous.has(k.id));
  if(created)setNewSkillId(created.id);
 }
 const importedOriginal=useRef<File|undefined>(undefined),saving=useRef(false);
 const persist=async(next:Store,msg:string,original?:File)=>{
  if(!store.school)return commit(next,msg)?next:undefined;
  if(saving.current)return;
  saving.current=true;
  try{
   const result=await commitPrivate(store,next,'skill',undefined,original);
   setStore(result.apply);setReceipt(null);notify(msg);return result.next;
  }catch(e){notify(e instanceof Error?e.message:'技能未保存。')}
  finally{saving.current=false}
 };
 const commit=(next:Store,msg:string)=>{if(store.school){notify('当前学校账户不支持此操作。');return false}if(next===store){notify('未保存，请检查权限、参数及必填项');return false}try{if(!isCurrentStore(store)){setStore(currentProject());setDraft(null);setRemove('');setDetail('');notify('数据已在其他页面更新，请重新打开后操作');return false}persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'存储失败，本次修改未保存');return false}setStore(next);setReceipt(null);notify(msg);return true};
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
 if(studioOpen)return <PersonalSkillStudio store={store} user={user} initial={studioInitial||undefined} leaveGuard={leaveGuard} onBack={()=>{setStudioOpen(false);if(studioInitial?.id)open(studioInitial.id);setStudioInitial(null)}} onSave={async input=>{
  const issue=skillConfigError(store,user,input);if(issue)return issue;
  const previous=skills.find(k=>k.id===input.id);
  if(previous?.enabled&&!input.enabled&&store.personal[user.id]?.trainingProducts?.some(p=>p.skillId===input.id&&['待审核','已发布'].includes(p.status))&&!window.confirm('停用后关联的待审核和已发布服务将无法使用。确定停用？'))return '已取消停用。';
  const next=await persist(saveSkill(store,user,input),'技能已保存');if(!next)return '保存失败，请检查当前账号或重新打开页面。';
  if(input.id){setStudioOpen(false);setStudioInitial(null);open(input.id);return ''}
  markCreated(next);setStudioInitial(null);setStudioOpen(false);setQuery('');setKind('全部');setScope('我创建的');setPersonalCategory('全部');setCategory('全部');setPage(1);return '';
 }}/>;
 return <div className="note-workspace skill-workspace">
 {categoryManager&&<PersonalSkillCategoryManager store={store} user={user} onChange={commit} onClose={()=>{setCategoryManager(false);setPersonalCategory('全部');setPage(1)}}/>}
 {classifying&&skills.find(k=>k.id===classifying&&k.kind!=='builtin')&&<PersonalSkillClassifyDialog
  key={classifying} name={skills.find(k=>k.id===classifying)!.name} current={skills.find(k=>k.id===classifying)!.category||''} categories={personalCategories}
  onClose={()=>{const id=classifying;setClassifying('');if(skills.some(k=>k.id===id))open(id)}}
  onSave={async c=>{const next=classifyPersonalSkill(store,user,classifying,c);if(!await persist(next,'个人分类已更新'))return false;const id=classifying;setClassifying('');setPersonalCategory('全部');setPage(1);open(id);return true}}/>}
 {packageEdit&&<SkillPackageEditor school={store.school} key={packageEdit.id||'new'} principalId={user.id} categories={personalCategories} initial={packageEdit} onClose={closePackage} onSave={async input=>{
  const issue=skillConfigError(store,user,input);if(issue)return issue;
  const next=await persist(saveSkill(store,user,input),'技能包已保存',importedOriginal.current);if(!next)return '技能包保存失败，请检查配置或存储空间。';
  if(!input.id){markCreated(next);setQuery('');setKind('全部');setScope('我创建的');setPersonalCategory('全部');setCategory('全部');setPage(1)}
  importedOriginal.current=undefined;setPackageEdit(null);if(input.id)open(input.id);return '';
 }}/>}
 {newSkillId&&skills.some(k=>k.id===newSkillId)&&<div className="skill-next-step" role="status"><div><strong>技能已保存</strong><span>{skills.find(k=>k.id===newSkillId)?.enabled?'可在分身的能力配置中关联技能。':'技能当前已停用，启用后才能关联分身。'}</span></div>{skills.find(k=>k.id===newSkillId)?.enabled&&<button onClick={()=>{open(newSkillId,'使用情况');setNewSkillId('')}}>选择分身</button>}<button aria-label="关闭保存提示" onClick={()=>setNewSkillId('')}>×</button></div>}
 <section className="skill-library skill-library-shell" aria-label="技能库">
  <SkillLibraryHeader title="技能库" description="整理和管理技能，为分身配置可复用的任务能力。">
     {['教师端','学生端'].includes(user.role)&&<button type="button" className="primary skill-library-create" onClick={()=>{setStudioInitial(null);setStudioOpen(true)}}><Plus size={17}/>创建技能</button>}
     <button type="button" className="skill-library-secondary" disabled={importing} onClick={()=>packageImport.current?.click()}><Upload size={16}/>{importing?'正在导入…':'导入技能包 ZIP'}</button>
     <button type="button" className="skill-library-secondary" onClick={()=>setCategoryManager(true)}>个人分类管理</button>
     <input ref={packageImport} hidden type="file" accept=".zip,application/zip" onChange={e=>void importPackage(e.target.files?.[0])}/>
  </SkillLibraryHeader>
  {importError&&<div className="skill-library-error" role="alert"><span>{importError}</span><button type="button" onClick={()=>setImportError('')} aria-label="关闭导入提示">关闭</button></div>}
  <nav className="skill-library-tabs" aria-label="技能来源">{['全部','平台提供','我创建的'].map(t=><button type="button" key={t} className={scope===t?'selected':''} aria-pressed={scope===t} onClick={()=>{if(t!==scope){setScope(t);setKind('全部');setCategory('全部');setPersonalCategory('全部');setPage(1)}}}>{t}</button>)}</nav>
  <div className="skill-library-toolbar">
   <h2>{scope==='我创建的'?'我的技能':scope==='平台提供'?'平台技能':'技能列表'} <span>{shown.length}</span></h2>
   <div className="skill-library-filters">
    <div className="skill-library-search"><Search size={16} aria-hidden="true"/><input ref={searchInput} aria-label="搜索技能" placeholder="搜索名称或用途" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{query&&<button type="button" className="skill-search-clear" aria-label="清除搜索" onClick={()=>{setQuery('');setPage(1);searchInput.current?.focus()}}>×</button>}</div>
    {scope!=='平台提供'&&<select aria-label="技能类型筛选" value={kind} onChange={e=>{setKind(e.target.value);setPage(1)}}><option value="全部">全部类型</option>{kinds.filter(k=>scope==='全部'||k!=='builtin').map(k=><option key={k} value={k}>{k==='builtin'?'平台技能':labels[k]}</option>)}</select>}
    {scope!=='我创建的'&&(kind==='全部'||kind==='builtin')&&categories.length>0&&<select aria-label="平台技能分类筛选" value={category} onChange={e=>{setCategory(e.target.value);setPersonalCategory('全部');setPage(1)}}><option value="全部">全部平台分类</option>{categories.map(c=><option key={c}>{c}</option>)}</select>}
    {scope!=='平台提供'&&kind!=='builtin'&&<select aria-label="个人技能分类筛选" value={personalCategory} onChange={e=>{setPersonalCategory(e.target.value);setCategory('全部');setPage(1)}}><option value="全部">全部个人分类</option><option value="未分类">未分类</option>{personalCategories.map(c=><option key={c}>{c}</option>)}</select>}
   </div>
  </div>
   <div className="skill-card-grid" role="list" aria-label="技能列表">
 {shown.slice((current-1)*10,current*10).map(k=><article key={k.id} className="skill-card" role="listitem" aria-label={k.name}>
  <div className="skill-card-top"><span className="skill-kind">{k.kind==='builtin'?'平台提供'+(k.category?' · '+k.category:''):labels[k.kind]+' · '+(k.category||'未分类')}</span><span className={'skill-state '+(skillAvailability(store,user,k)==='已启用'?'is-enabled':'is-unavailable')}>{skillAvailability(store,user,k)}</span></div>
  <div className="skill-card-content"><div className="skill-card-title"><span className="skill-card-icon" aria-hidden="true"><Layers3 size={21}/></span><h3 title={k.name}>{k.name}</h3></div><p title={k.description||'未填写用途'}>{k.description||'未填写用途'}</p></div>
  <div className="skill-card-meta"><div><span>使用分身</span>{k.avatarIds.length?<button className="skill-usage-link" onClick={()=>open(k.id,'使用情况')}>{k.avatarIds.length} 个分身</button>:<strong>未使用</strong>}</div><div><span>更新时间</span><strong>{k.updatedAt?new Date(k.updatedAt).toLocaleDateString('zh-CN'):'—'}</strong></div></div>
  <div className="skill-card-footer"><button className="primary skill-card-view" aria-label={'查看技能 '+k.name} onClick={()=>open(k.id)}>查看详情</button>{k.kind!=='builtin'&&<button type="button" className="skill-card-edit" aria-label={'编辑技能 '+k.name} onClick={()=>{if(k.kind==='prompt'){setStudioInitial({...k});setStudioOpen(true)}else edit(k)}}>编辑技能</button>}</div>
 </article>)}
 </div>
 {!shown.length&&<div className="skill-library-empty" role="status">
   <span className="skill-library-empty-icon" aria-hidden="true">{query||kind!=='全部'||category!=='全部'||personalCategory!=='全部'?<Search size={23}/>:<PackageOpen size={24}/>}</span>
   <h2>{query||kind!=='全部'||category!=='全部'||personalCategory!=='全部'?'没有匹配的技能':scope==='平台提供'?'暂无平台技能':scope==='我创建的'?'还没有自建技能':'技能库暂无内容'}</h2>
   <p>{query||kind!=='全部'||category!=='全部'||personalCategory!=='全部'?'试试其他关键词，或清除筛选条件。':scope==='平台提供'?'平台提供的技能会按角色授权显示在这里。':'创建技能或导入包含 SKILL.md 的 ZIP 技能包。'}</p>
   {(!!query||kind!=='全部'||category!=='全部'||personalCategory!=='全部')&&<button type="button" className="skill-library-secondary" onClick={()=>{setQuery('');setKind('全部');setCategory('全部');setPersonalCategory('全部');setPage(1)}}><RotateCcw size={15}/>清除筛选</button>}
  </div>}
 {shown.length>0&&<div className="skill-library-pagination"><span>共 {shown.length} 项{pages>1&&' · 第 '+current+' / '+pages+' 页'}</span>{pages>1&&<div className="actions"><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>}</section>
 {pendingDelete && <div className="overlay">
   <section className="modal skill-modal skill-delete-modal" role="dialog" aria-modal="true" aria-label="删除技能确认">
     <div className="skill-delete-heading"><span aria-hidden="true"><Trash2 size={20}/></span><h2>删除技能</h2></div>
     <p>确定删除「{pendingDelete.name}」？删除后无法恢复。</p>
     {pendingDelete.avatarIds.length>0&&<p className="notice">将同时解除与 {pendingDelete.avatarIds.length} 个分身的技能关联。</p>}
     {!!store.personal[user.id]?.trainingProducts?.some(p=>p.skillId===pendingDelete.id)&&<p className="muted">草稿、审核未通过或已下架服务需重新选择有效技能。已有历史记录保留。</p>}
     <div className="modal-actions">
       <button data-skill-focus onClick={() => {setRemove('');open(pendingDelete.id)}}>取消</button>
       <button className="skill-delete-confirm" onClick={async () => {
         if (await persist(removeSkill(store, user, pendingDelete.id), '技能已删除')) {
           setRemove('');
           setDetail('');
           setDraft(null);
         }
       }}>确认删除</button>
     </div>
   </section>
 </div>}
 {draft&&!pendingDelete&&<div className="overlay"><section className="modal knowledge-wide-modal skill-modal skill-instruction-editor" role="dialog" aria-modal="true" aria-label="技能配置"><div className="modal-head"><div><span className="creator-eyebrow">技能配置</span><h2>{draft.id?'编辑技能':'新建指令技能'}</h2></div><button aria-label="关闭技能配置" onClick={closeDraft}>×</button></div><form onSubmit={async e=>{e.preventDefault();const error=skillConfigError(store,user,draft);if(error){setFormError(error);if(/参数|JSON|结构/.test(error))setEditorAdvanced(true);return}if(!draft.enabled&&skills.find(k=>k.id===draft.id)?.enabled&&draftReferences.some(p=>['待审核','已发布'].includes(p.status))&&!window.confirm('停用后关联的待审核和已发布服务将无法使用。确定停用？'))return;const next=saveSkill(store,user,draft);if(next===store){setFormError('技能配置未保存：请检查分身循环调用或权限变化');return}const updated=await persist(next,'技能配置已保存');if(updated){if(!draft.id){markCreated(updated);setQuery('');setKind('全部');setScope('我创建的');setPersonalCategory('全部');setCategory('全部');setPage(1);setDraft(null)}else open(draft.id)}}}>
 <label className="field">技能名称<input data-skill-focus required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label className="field">个人分类<select value={draft.category||''} onChange={e=>patch({category:e.target.value})}><option value="">未分类</option>{personalCategories.map(c=><option key={c}>{c}</option>)}</select></label>
 <label className="field">技能用途<textarea maxLength={500} value={draft.description} onChange={e=>patch({description:e.target.value})}/></label>
 {draft.id&&draft.kind!=='prompt'?<label className="field">原技能类型<select disabled={!!draftReferences.length||!!draft.avatarIds.some(id=>avatars.some(a=>a.id===id))} value={draft.kind} onChange={e=>patch({kind:e.target.value as SkillKind,config:e.target.value==='HTTPAPI'?'GET ':'',backend:e.target.value==='script'?'Python':undefined})}>{[draft.kind,'prompt' as const].map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>:<p className="skill-instruction-note">指令型技能 · 通过对话模型处理任务，适合知识讲解、练习设计与文本整理。</p>}{['HTTPAPI','script','agent'].includes(draft.kind)&&<p className="notice">此历史类型仅支持配置和输入校验，暂不能用于资源广场的服务会话。可在解除引用后改为指令技能。</p>}{draft.id&&(draftReferences.length>0||draft.avatarIds.some(id=>avatars.some(a=>a.id===id)))&&<p className="muted">此技能已有分身或服务引用。已送审和已发布服务保留提交时的指令。更新服务指令需下架后重新提交。更换技能类型须先解除关联。</p>}
 {draft.kind==='agent'?<><label className="field">搜索目标分身<input placeholder="搜索本人分身" value={targetQuery} onChange={e=>setTargetQuery(e.target.value)}/></label><label className="field">目标分身<select required value={draft.config} onChange={e=>patch({config:e.target.value})}><option value="">请选择本人分身</option>{avatars.filter(a=>String(a.id)===draft.config).concat(avatars.filter(a=>String(a.id)!==draft.config&&a.name.toLowerCase().includes(targetQuery.trim().toLowerCase()))).slice(0,20).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}{draft.config&&!avatars.some(a=>String(a.id)===draft.config)&&<option value={draft.config}>目标分身已失效，请重新选择</option>}</select></label>{avatars.length>20&&<p className="muted">最多显示20个匹配分身，可通过搜索缩小范围。</p>}</>:draft.kind==='prompt'?<label className="field">执行指令<textarea required maxLength={4000} rows={7} value={draft.config} onChange={e=>patch({config:e.target.value})}/></label>:draft.kind==='HTTPAPI'?<><label className="field">请求方法<select value={draft.config.split(' ')[0]||'GET'} onChange={e=>patch({config:e.target.value+' '+draft.config.split(' ').slice(1).join(' ')})}>{['GET','POST','PUT','PATCH','DELETE'].map(m=><option key={m}>{m}</option>)}</select></label><label className="field">实验接口路径<input required placeholder="/demo/course-materials" value={draft.config.split(' ').slice(1).join(' ')} onChange={e=>patch({config:(draft.config.split(' ')[0]||'GET')+' '+e.target.value})}/></label><p className="muted">仅允许实验相对路径，不配置真实密钥或访问外部网络。</p></>:<><label className="field">执行环境<select value={draft.backend||'Python'} onChange={e=>patch({backend:e.target.value as SkillBackend})}>{skillBackends.map(b=><option key={b}>{b}</option>)}</select></label><label className="field">脚本内容（仅保存，不执行）<textarea required maxLength={4000} value={draft.config} onChange={e=>patch({config:e.target.value})}/></label></>}

 <details className="skill-editor-advanced" open={editorAdvanced} onToggle={e=>setEditorAdvanced(e.currentTarget.open)}><summary>高级配置 <small>输入参数与输出结构</small></summary>
 <div className="course-list-toolbar"><h3>输入参数</h3><button type="button" disabled={draft.fields.length>=20} onClick={()=>patch({fields:[...draft.fields,{name:'',type:'string',required:true}]})}>＋ 参数</button></div>
 {draft.fields.map((f,i)=><div className="course-filters skill-param-row" key={i}><input aria-label={'参数名称 '+(i+1)} placeholder="参数名" value={f.name} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,name:e.target.value}:x)})}/><select aria-label={'参数类型 '+(i+1)} value={f.type} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,type:e.target.value as 'string'|'number'|'boolean'}:x)})}>{['string','number','boolean'].map(t=><option key={t}>{t}</option>)}</select><label className="source"><input type="checkbox" checked={f.required} onChange={e=>patch({fields:draft.fields.map((x,j)=>j===i?{...x,required:e.target.checked}:x)})}/>必填</label><button type="button" onClick={()=>patch({fields:draft.fields.filter((_,j)=>j!==i)})}>删除参数</button></div>)}
 <label className="field">输出结构（JSON Schema，object）<textarea value={draft.outputSchema} onChange={e=>patch({outputSchema:e.target.value})}/></label><small>仅记录结构说明，不强制约束模型回复。</small></details><label className="source"><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/>启用</label>{draftReferences.length>0&&<p className="notice">此技能被 {draftReferences.length} 个智能服务引用。停用后相关服务不能作为有效能力提交审核；历史订单不变。</p>}{formError&&<p className="notice" role="alert">{formError}</p>}<div className="actions"><button type="button" onClick={closeDraft}>取消</button><button className="primary" type="submit" disabled={!!draft.id&&!dirty}>保存配置</button></div></form></section></div>}
 {selected&&<div className="overlay"><section className="modal skill-modal skill-detail-modal" role="dialog" aria-modal="true" aria-label="技能详情"><div className="modal-head"><div><span className="creator-eyebrow">技能详情</span><h2>{selected.name}</h2></div><button data-skill-focus aria-label="关闭技能详情" onClick={()=>setDetail('')}>×</button></div>
 <div className="skill-detail-tabs" aria-label="技能详情分类">{['技能配置',...(selected.kind==='prompt'||selected.skillPackage?['技能包']:[]),...['参数校验'],'使用情况'].map(t=><button key={t} className={tab===t?'selected':''} aria-pressed={tab===t} onClick={()=>{setTab(t);setReceipt(null)}}>{t}</button>)}</div>
 <div className="skill-detail-body">
 {tab==='技能配置'&&<>{officialSkillExample(selected.id)&&<p className="notice">预置配置：{officialSkillExample(selected.id)}</p>}
 <SkillDetailConfig skill={selected} availability={availability} legacyLabel={labels[selected.kind]} targetName={avatars.find(a=>String(a.id)===selected.config)?.name}/></>}
 {tab==='技能包'&&<SkillDetailPackage key={selected.id} skill={selected}/>}
  {(tab==='参数校验'||tab==='调试')&&<><h3>参数校验</h3><p className="notice">此处仅校验输入格式，不运行技能、不扣积分、不生成产物。</p><form onSubmit={e=>{e.preventDefault();setReceipt(testSkillInput(store,user,selected.id,advanced?raw:JSON.stringify(formInput(selected.fields))))}}>
 <label className="source"><input disabled={availability!=='已启用'} type="checkbox" checked={advanced} onChange={e=>switchInputMode(e.target.checked)}/>高级输入（JSON）</label>{advanced?<label className="field">测试参数<textarea disabled={availability!=='已启用'} maxLength={20000} value={raw} onChange={e=>{setRaw(e.target.value);setReceipt(null)}}/></label>:selected.fields.length?selected.fields.map(f=><label className="field" key={f.name}>{f.name}（{f.required?'必填':'选填'}）{f.type==='boolean'?<select disabled={availability!=='已启用'} required={f.required} value={values[f.name]||''} onChange={e=>{setValues({...values,[f.name]:e.target.value});setReceipt(null)}}><option value="">请选择</option><option value="true">是</option><option value="false">否</option></select>:<input disabled={availability!=='已启用'} required={f.required} type={f.type==='number'?'number':'text'} step="any" value={values[f.name]||''} onChange={e=>{setValues({...values,[f.name]:e.target.value});setReceipt(null)}}/>}</label>):<p className="muted">此技能没有预定义参数，可直接校验空输入或使用高级输入。</p>}<button className="primary" disabled={availability!=='已启用'}>校验输入</button>{availability!=='已启用'&&<p>{availability==='目标失效'?'目标分身已失效，请重新编辑配置。':'技能已停用，请先在配置中启用。'}</p>}</form>{receipt&&<div className="notice" role="status"><b>{receipt.ok?'输入校验通过':'输入校验失败'}</b><p>{receipt.message}</p>{receipt.result&&<pre>{JSON.stringify(receipt.result,null,2)}</pre>}</div>}</>}
 {tab === '使用情况' && <>
   <h3>使用分身</h3>
   {!['prompt','builtin'].includes(selected.kind)&&<p className="notice">此历史类型无法用于服务会话。已有配置可以保留或解除，新增使用请创建指令技能。</p>}
   {linkedAvatars.length>8&&<input aria-label="搜索使用分身" placeholder="搜索分身名称" value={avatarQuery} onChange={e=>{setAvatarQuery(e.target.value);setAvatarPage(1)}}/>}
   {matchedAvatars.slice((avatarCurrent-1)*8,avatarCurrent*8).map(avatar => <div className="course-list-toolbar" key={avatar.id}>
     <span>{avatar.name}{availability!=='已启用'&&<small className="muted"> · {availability}</small>}</span>
     <button aria-label={`配置${avatar.name}的能力`} onClick={() => onAvatars(avatar.id)}>前往能力配置</button>
   </div>)}
   {linkedAvatars.length>0&&matchedAvatars.length===0&&<p className="muted">未找到匹配的分身</p>}
   {avatarPages>1&&<div className="knowledge-pagination"><span>共 {matchedAvatars.length} 个 · 第 {avatarCurrent} / {avatarPages} 页</span><div className="actions"><button disabled={avatarCurrent<=1} onClick={()=>setAvatarPage(avatarCurrent-1)}>上一页</button><button disabled={avatarCurrent>=avatarPages} onClick={()=>setAvatarPage(avatarCurrent+1)}>下一页</button></div></div>}
   {linkedAvatars.length === 0 && <p className="muted">{availability==='目标失效'?'目标分身已失效，请重新配置。':availability==='已停用'?'技能已停用，启用后才可新增关联。':!['prompt','builtin'].includes(selected.kind)?'历史类型无法用于服务会话。':!avatars.length?'创建分身后，可在能力配置中选择此技能。':eligibleAvatars.length?'尚未关联分身，可在分身的能力配置中选择此技能。':'当前没有可关联的分身（不能形成自调用或循环调用）。'}</p>}
   {availability==='已启用'&&eligibleAvatars.length>0&&<><h3>可配置的分身</h3>
    {eligibleAvatars.length>8&&<input aria-label="搜索可配置分身" placeholder="搜索分身名称" value={eligibleQuery} onChange={e=>{setEligibleQuery(e.target.value);setEligiblePage(1)}}/>}
    {matchedEligible.slice((eligibleCurrent-1)*8,eligibleCurrent*8).map(a=><div className="course-list-toolbar" key={a.id}><span>{a.name}</span><button aria-label={'配置'+a.name+'的能力'} onClick={()=>onAvatars(a.id)}>配置能力</button></div>)}
    {!matchedEligible.length&&<p className="muted">没有匹配的分身。</p>}
    {eligiblePages>1&&<div className="knowledge-pagination"><span>共 {matchedEligible.length} 个 · 第 {eligibleCurrent} / {eligiblePages} 页</span><div className="actions"><button disabled={eligibleCurrent===1} onClick={()=>setEligiblePage(eligibleCurrent-1)}>上一页</button><button disabled={eligibleCurrent===eligiblePages} onClick={()=>setEligiblePage(eligibleCurrent+1)}>下一页</button></div></div>}
   </>}
   {availability==='已启用'&&!avatars.length&&<button onClick={()=>onAvatars()}>前往创建分身</button>}
   {selectedReferences.length>0&&<><h3>智能服务引用</h3><p className="muted">共 {selectedReferences.length} 个，服务配置在运营实训中管理。</p><div className="skill-reference-list">{selectedReferences.map(p=><div className="course-list-toolbar" key={p.id}><span>{p.name}</span><small>{p.status}</small></div>)}</div></>}
 </>}
 </div>
 {selected.kind!=='builtin'&&deletionBlock&&<div className="notice" role="status"><p>{deletionBlock}</p><button onClick={()=>{setDetail('');onNavigate('技能商品')}}>前往智能服务</button></div>}<div className="modal-actions">{selected.kind==='prompt'&&<button onClick={()=>{const input={...selected};setDetail('');setPackageEdit(input)}}>编辑技能包文件</button>}{selected.kind!=='builtin'&&<>{personalCategories.length>0&&<button onClick={()=>{setClassifying(selected.id);setDetail('')}}>调整分类</button>}<button disabled={!!deletionBlock} title={deletionBlock||'删除技能'} onClick={()=>{setDetail('');setRemove(selected.id)}}>删除</button><button className="primary" onClick={()=>{if(selected.kind==='prompt'){setStudioInitial({...selected});setDetail('');setStudioOpen(true)}else edit(selected)}}>编辑配置</button></>}</div></section></div>}
 </div>
}
