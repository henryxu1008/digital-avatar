import {providerFor} from './provider-catalog'
import {lockedCopy} from './provider-storage'
import {useProviderAccess,UnlockProvider} from './provider-access'
import {creationPolicy} from './skill-creation-policy'
import {audiences,historyLimit,parseDraft,recentVersions} from './skill-studio-policy'
import {useState,useRef,useEffect,useMemo} from 'react'
import {Sparkles,Plus,Upload,Search,ChevronDown,ArrowLeft,ArrowRight,ArrowUp,BookOpen,FileText,ChartNoAxesCombined,PenLine,GraduationCap,Languages,ClipboardList,Play,History,Ellipsis,Download,Copy,Archive,RotateCcw,Trash2,X,Check,ChevronRight,FlaskConical,Braces,FolderOpen,CloudUpload,Save,MessageSquareText,FileCode2,Package,Users,FilePlus2,Blocks,LayoutGrid,List,NotebookPen,FileCheck2,Bot,SquarePen,SlidersHorizontal} from 'lucide-react'
import {readSkillMain,exportSkillPackage,packageIssue,fileFromBytes,validPackagePath,packageLimits,packageFileContent} from './skill-package'
import {externalizeSkillFiles} from './skill-asset-storage'
import {providerLogos} from './provider-logos'
import './studio.css'
import {SkillStudioHeading,SkillStudioColumns} from './skill-studio-layout'

import {blank,build,directory,invoke,platformItem,modelBlock,ready} from './skill-studio'
import type {Entry,Draft} from './skill-studio'
import {PlatformSkillsPanel} from './platform-capabilities-panel'
import {savePlatformSkill,platformSkills,platformSkillIssue,removePlatformSkill,platformSkillDeletionIssue} from './platform-skills'
import {persistEditorStore} from './local-persistence'
import {canManageAdminPage} from './admin-roles'
import {enabledSkillCategories,skillCategorySettings} from './skill-categories'
import {SkillCategoryManager} from './skill-category-manager'
import {SkillPackageImportDialog} from './skill-package-import-dialog'
import type {SkillPackage} from './skill-package'
const icons=[ChartNoAxesCombined,NotebookPen,BookOpen,FileCheck2,Languages,ClipboardList,FileText,FlaskConical]
const uid=()=>'builtin-'+crypto.randomUUID()
const today=()=>new Date().toLocaleDateString('zh-CN')
const status=(r:Entry)=>r.off?'已停用':r.history.length?'已发布':'草稿'
const validate=(d:Draft)=>!d.name.trim()?'请填写技能名称':!d.desc.trim()?'请填写用途说明':!d.instruction.trim()?'请填写执行指令':d.param&&!/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(d.param)?'参数名请用英文字母开头，只包含字母、数字和下划线':packageIssue(build(d))
function Glyph({i=0}){const I=icons[i]||Blocks;return <span className={'sg g'+i}><I size={22}/></span>}
type Props=React.ComponentProps<typeof PlatformSkillsPanel>&{openModels:()=>void}
type Selection=Entry & {item?:Entry;n?:number}
export function Studio(props:Props){
 const {store,user,setStore,leaveGuard}=props
 const [confirmed,confirmScope]=useState(false)
 const [categoryManager,setCategoryManager]=useState(false)
 const [importDialog,setImportDialog]=useState(false)
 const [editor,setEditor]=useState('')
 const items=useMemo(()=>directory(store),[store])
 const allowed=canManageAdminPage(store,user,'模型管理')
 const refresh=useProviderAccess(allowed?user.id:'')
 const models=allowed?store.models:[]
 const [busy,wait]=useState(false),controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 const [screen,go]=useState('list'),[current,select]=useState(''),[d,set]=useState(()=>blank()),[tab,switchTab]=useState('技能配置'),[chat,talk]=useState<{user:string;reply:string}[]>([]),[text,type]=useState(''),[file,openFile]=useState('SKILL.md'),[input,fill]=useState(''),[output,show]=useState(''),[pass,test]=useState(''),[note,describe]=useState(''),[modal,pop]=useState(''),[name,rename]=useState(''),[warn,alert]=useState(''),[menu,more]=useState(''),[q,search]=useState(''),[cat,group]=useState('全部分类'),[scope,filter]=useState('全部'),[grid,layout]=useState(true),[notice,toast]=useState(''),[raw,editRaw]=useState(''),[sel,choose]=useState<Selection>(null!)
 const refFile=useRef<HTMLInputElement>(null),log=useRef<HTMLDivElement>(null),timer=useRef(0)
 const active=items.find(r=>r.id===current)
 const flash=(m:string)=>{toast(m);clearTimeout(timer.current);timer.current=window.setTimeout(()=>toast(''),2800)}
 const err=(m:string)=>{alert(m);flash(m)}
 const enabledCats=enabledSkillCategories(store)
 const cats=[...new Set([...skillCategorySettings(store).map(c=>c.name),...items.map(r=>r.data.category)].filter(Boolean))]
 const model=models.find(m=>String(m.id)===d.model)
 const provider=providerFor(model)
 const usable=!!model&&ready(user.id,model)
 const locked=provider&&!usable&&!modelBlock(model!)&&lockedCopy(user.id,provider)
 const picker=<label className="smodel">{model&&providerLogos.has(model.provider)&&<img src={providerLogos.get(model.provider)}/>}
  <select aria-label="选择模型" disabled={!models.length} value={model?.id??''} onChange={e=>update({model:e.target.value})}>
   {!model&&<option value="">{!allowed?'无模型管理权限':!models.length?'尚未添加模型':d.model?'原模型已移除，请重新选择':'请选择模型'}</option>}
   {models.map(m=>{
    const p=providerFor(m),reason=modelBlock(m)
    const state=reason||(ready(user.id,m)?'':p&&lockedCopy(user.id,p)?'待解锁':'未配置密钥')
    return <option disabled={!!reason} key={m.id} value={m.id}>{m.provider} · {m.name}{state?'（'+state+'）':''}</option>
   })}
  </select></label>
 const guidance=usable?'输入内容将发送至所选模型，可能产生费用。':!allowed?'请联系具有模型管理权限的管理员。':!models.length?'请先添加文本模型。':model?modelBlock(model)||(locked?'请解锁本机密钥。':'请配置该供应商的 API Key。'):models.some(m=>!modelBlock(m))?'请选择文本模型。':'请启用模型并确认文本对话能力。'
 function persist(id:string,r?:Entry,next=store){
  if(!canManageAdminPage(store,user,'技能管理'))return false
  const rest=(store.skillStudio||[]).filter(x=>x.id!==id)
  const updated={...next,skillStudio:(r?[r,...rest]:rest).map(entry=>({...entry,history:recentVersions(entry.history)}))}
  try{persistEditorStore(updated,store);setStore(updated);return true}catch(e){err(e instanceof Error?e.message:'保存失败');return false}
 }
 function commit(r:Entry,mode='draft'){
  if(mode==='draft')return persist(r.id,r)
  const live=platformSkills(store).find(x=>x.id===r.id)
  const k=mode==='toggle'&&live?{...live,enabled:!r.off}:platformItem(r.id,r.data)
  const issue=platformSkillIssue(store,k)
  if(issue){err(issue);return false}
  const next=savePlatformSkill(store,user,k)
  if(next===store){err('无法保存平台技能');return false}
  return persist(r.id,{...r,updated:platformSkills(next).find(x=>x.id===r.id)!.updatedAt},next)
 }
 const update=(o:Partial<Draft>)=>{confirmScope(false);set(v=>({...v,...o}));show('');test('');alert('')}
 function open(r:Entry|null,where='技能配置',mode='edit'){
  confirmScope(false);const data=r?.data||{...blank(),category:enabledCats[0]||''};select(r?.id||'');set(data);go(mode);switchTab(where);type('');talk([]);show('');test('');fill(data.sample);describe('');alert('');more('');pop('');openFile('SKILL.md');editRaw('');window.scrollTo(0,0)
 }
 const dirty=screen!=='list'&&((active?JSON.stringify(active.data)!==JSON.stringify(d):!!(d.name||d.instruction||d.desc||d.extras.length))||!!raw)
 useEffect(()=>{if(!leaveGuard||(!dirty&&!busy))return
 leaveGuard.current=()=>!(dirty||busy)||window.confirm('离开将中止请求并丢弃未保存的修改，继续吗？')
 const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
 window.addEventListener('beforeunload',unload)
 return()=>{leaveGuard.current=null;window.removeEventListener('beforeunload',unload)}
 },[dirty,busy,leaveGuard])
 const leave=()=>{if(dirty)pop('leave');else home()}
 function home(){go('list');pop('');more('');alert('');search('');group('全部分类');filter('全部')}
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[chat])
 useEffect(()=>{const keydown=(e:KeyboardEvent)=>{if(!busy&&e.key==='Escape'){if(modal)pop('');else if(menu)more('');else if(screen!=='list')leave()}};window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown)})
 function save(exit=false){
  if(raw)return err('请先应用文件修改')
  if(!d.name.trim())return err('请先填写技能名称')
  const id=current||uid();if(!commit({id,data:d,history:active?.history||[],draft:true,off:active?.off||false,updated:active?.updated||today()}))return
  select(id);flash('草稿已保存到本地');if(exit)home()
 }
 async function request(create:boolean,t:string){
  if(controller.current||raw)return
  if(!model||!usable)return err(guidance)
  if(!t.trim())return err(create?'请输入需求':'请输入测试内容')
  if(!create){const issue=validate(d);if(issue)return err(issue)}
  const c=new AbortController();controller.current=c;wait(true);alert('');test('');show('')
  try{
   const answer=await invoke(user.id,model,d,t,create,c.signal)
   if(c.signal.aborted)return
   if(create){
    const {next,changed}=parseDraft(answer,{...d,model:String(model.id)})
    const issue=validate(next);if(issue)return err(issue)
    update(next);if(next.sample!==d.sample)fill(next.sample);type('');talk([...chat,{user:t,reply:(changed.length?'已更新'+changed.join('、'):'内容未变')+'。开放范围为'+(next.roles.join('、')||'待选择')+'，请在发布前核对。'}]);switchTab('技能配置')
   }else{show(answer);test(signature)}
  }catch(e){if(!c.signal.aborted)err(e instanceof Error?e.message:'模型调用失败')}
  finally{if(controller.current===c){controller.current=null;wait(false)}}
 }
 const generate=(t=text)=>request(true,t)
 function tabTo(t:string){if(raw)return err('请先应用或取消文件修改');switchTab(t);alert('')}
 const run=()=>request(false,input)
 const signature=JSON.stringify([{...d,roles:[]},input,model])
 const passed=usable&&pass===signature
 const previous=active?.history[0]?.data.roles||[]
 const added=d.roles.filter(role=>!previous.includes(role))
 const needsApproval=added.length>0&&!confirmed
 function publish(){
  const issue=validate(d);if(issue)return err(issue);if(!d.roles.length)return err('请至少选择一个开放角色')
  if(needsApproval)return err('请确认新增的开放范围')
  if(!passed)return err('请先完成当前版本的调试')
  const n=(active?.history[0]?.n||0)+1
  if(commit({id:current||uid(),data:d,draft:false,off:false,updated:active?.updated||today(),history:[{n,note:note.trim()||'发布技能',date:today(),data:d},...active?.history||[]]},'publish')){home();flash('已发布 v'+n+'.0')}
 }
 function download(data:Draft){
  try{const pkg=build(data),issue=validate(data);if(issue)return err(issue);const bytes=exportSkillPackage(pkg),url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'})),a=document.createElement('a');a.href=url;a.download=pkg.slug+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);more('')}catch(e){err(e instanceof Error?e.message:"文件处理失败")}
 }
 function importPackage(pkg:SkillPackage,category:string){
  const main=readSkillMain(pkg)
  open(null,'技能包');set({...blank(),category,name:main.slug,main:pkg.files.find(f=>f.path==='SKILL.md'),slug:main.slug,desc:main.description,instruction:main.instruction,extras:pkg.files.filter(x=>x.path!=='SKILL.md')});setImportDialog(false);flash('已读取技能包，请核对并保存')
 }
 async function load(f:File|undefined){
  if(!f)return
  try{
   if(f.size>packageLimits.fileBytes)throw Error('文件过大，请选择 10 MB 以内的文件')
   const bytes=new Uint8Array(await f.arrayBuffer())
   const path='references/'+f.name;if(!validPackagePath(path)||d.extras.some(x=>x.path===path))throw Error('文件名无效或已存在');const [added]=await externalizeSkillFiles([fileFromBytes(path,bytes)]);const extras=[...d.extras,added];const issue=packageIssue(build({...d,extras}));if(issue)throw Error(issue);update({extras});openFile(path)
  }catch(e){err(e instanceof Error?e.message:"文件处理失败")}
 }
 const fileList=build(d).files,chosen=fileList.find(x=>x.path===file)||fileList[0]
 async function applyFile(){
  try{const content=raw.slice(1);if(file==='SKILL.md'){const main=readSkillMain({slug:'',files:[{path:file,encoding:'utf8',content}]});update({main:{path:file,encoding:"utf8",content},slug:main.slug,desc:main.description,instruction:main.instruction})}
   else {const extras=await externalizeSkillFiles(d.extras.map(x=>x.path===file?{...x,content}:x));const issue=packageIssue(build({...d,extras}));if(issue)return err(issue);update({extras})}
   editRaw('');flash('文件修改已应用')
  }catch(e){err(e instanceof Error?e.message:"文件处理失败")}
 }
 function addFile(){
  if(!validPackagePath(name)||fileList.some(x=>x.path.toLowerCase()===name.toLowerCase())||!(/^(scripts|references|assets)\/.+/.test(name)))return err('请使用 references/、scripts/ 或 assets/ 下的非重复文件名')
  update({extras:[...d.extras,{path:name,encoding:'utf8',content:''}]});openFile(name);pop('')
 }
 const matches=items.filter(r=>(scope==='全部'||status(r)===scope||scope==='草稿'&&r.draft)&&(cat==='全部分类'||r.data.category===cat)&&[r.data.name,r.data.desc].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
 function action(r:Entry,op:string){more('');choose(r);pop(op)}
 function confirm(){
  if(modal==='remove'){const next=removePlatformSkill(store,user,sel.id);if(next===store){err(platformSkillDeletionIssue(store,sel.id)||'无法删除技能');return}if(persist(sel.id,undefined,next))flash('技能已删除')}
  if(modal==='delete'){if(persist(sel.id))flash('草稿已删除')}
  if(modal==='off'){if(commit({...sel,off:!sel.off},"toggle"))flash(sel.off?'已恢复发布版本':'已停用，版本记录已保留')}
  if(modal==='restore'){open({...sel.item!,data:sel.data});flash('历史版本已载入，调试后可重新发布')}
  if(modal==='leave')home()
  pop('')
 }
 const steps=['技能配置','技能包','调试','发布']
 const sample=()=>fill(d.sample)
 const setting=<>
  <div className="sf-line"><label>技能名称<input value={d.name} maxLength={48} placeholder="简洁描述技能用途" onChange={e=>update({name:e.target.value})}/></label><label>能力分类<select value={enabledCats.includes(d.category)?d.category:''} onChange={e=>update({category:e.target.value})}><option value="">请选择启用分类</option>{enabledCats.map(x=><option key={x}>{x}</option>)}</select></label></div>
  <label>用途说明<textarea rows={2} value={d.desc} placeholder="什么情况下应该使用这项技能？" onChange={e=>update({desc:e.target.value})}/></label>
  <label>执行指令<textarea rows={8} value={d.instruction} maxLength={4000} placeholder="写明目标、执行步骤和输出格式" onChange={e=>update({instruction:e.target.value})}/></label>
  <div className="sf-line"><label>输入参数<input value={d.param} onChange={e=>update({param:e.target.value})}/></label><label>输入类型<select value={d.paramType} onChange={e=>update({paramType:e.target.value})}>{['string','number','boolean'].map(x=><option key={x}>{x}</option>)}</select></label></div>
 </>;
 return <><div className="skill-studio" inert={busy} onClick={()=>more('')}>
 <input ref={refFile} type="file" hidden onChange={e=>{load(e.target.files?.[0]);e.target.value=''}}/>
 {screen==='list'?<>
  <div className="sh skill-list-heading"><div><div className="skill-heading-icon"><Blocks/></div><div><h1>技能管理</h1><p>创建、发布和维护师生可使用的平台技能。</p></div></div>
  <div className="sa"><button onClick={()=>setCategoryManager(true)}><SlidersHorizontal/>分类管理</button><button onClick={()=>setImportDialog(true)}><Upload/>导入技能包</button><button className="sp" onClick={()=>open(null,'技能配置','create')}><Plus/>创建技能</button></div></div>
  {importDialog&&<SkillPackageImportDialog categories={enabledCats} onClose={()=>setImportDialog(false)} onManage={()=>{setImportDialog(false);setCategoryManager(true)}} onImport={importPackage}/>}
  {categoryManager&&<SkillCategoryManager store={store} user={user} setStore={setStore} notify={flash} onClose={()=>{setCategoryManager(false);group('全部分类')}}/>}
  <section className="ss skill-catalog">
   <div className="stabs">{['全部','已发布','草稿','已停用'].map((x,i)=><button className={scope===x?'on':''} onClick={()=>filter(x)} key={x}>{i?x:'全部技能'} <b>{items.filter(r=>!i||status(r)===x||i===2&&r.draft).length}</b></button>)}</div>
   <div className="stools"><label className="ssearch"><Search/><input placeholder="搜索技能名称或用途" value={q} onChange={e=>search(e.target.value)}/></label>
   <select aria-label="技能分类" value={cat} onChange={e=>group(e.target.value)}>{['全部分类',...cats].map(x=><option key={x}>{x}</option>)}</select>
   <div className="sview"><button aria-label="卡片视图" className={grid?'on':''} onClick={()=>layout(true)}><LayoutGrid/></button><button aria-label="列表视图" className={!grid?'on':''} onClick={()=>layout(false)}><List/></button></div></div>
   <div className={grid?'sgrid':'sgrid rows'}>{matches.map(r=><article key={r.id} className="scard">
    <div className="srow"><Glyph i={r.data.kind}/><div className="stitle"><h3>{r.data.name}</h3><small>{r.data.category} · {r.history.length?'v'+r.history[0].n+'.0':'未发布'}</small></div><span className={'sstat '+(r.off?'off':r.history.length?'live':'draft')}>{status(r)}</span></div>
    <p>{r.data.desc}</p><div className="smeta"><Users/>{r.data.roles.join('、')||'未设置'}<i/><FolderOpen/>{1+r.data.extras.length} 个文件{r.draft&&r.history.length>0&&<em>有新草稿</em>}</div>
    <div className="sfoot"><button onClick={()=>open(r)}><PenLine/>编辑</button><button onClick={()=>open(r,'调试')}><Play/>调试</button><button onClick={()=>action(r,'history')}><History/>版本</button>
    <button aria-label={r.data.name+'更多操作'} onClick={e=>{e.stopPropagation();more(menu===r.id?'':r.id)}}><Ellipsis/></button>
    {menu===r.id&&<div className="smenu">{platformSkills(store).some(k=>k.id===r.id)&&<button onClick={()=>{more('');setEditor(r.id)}}><SlidersHorizontal/>配置参数</button>}<button onClick={()=>{open(null);set({...r.data,name:r.data.name+' 副本'});fill(r.data.sample)}}><Copy/>复制为新技能</button><button onClick={()=>download(r.data)}><Download/>导出 ZIP</button>{r.history.length?<><button onClick={()=>action(r,'off')}><Archive/>{r.off?'恢复发布':'停用技能'}</button><button onClick={()=>action(r,'remove')}><Trash2/>删除技能</button></>:<button onClick={()=>action(r,'delete')}><Trash2/>删除草稿</button>}</div>}
    </div></article>)}</div>
    {!matches.length&&<div className="skill-empty"><div className="skill-empty-mark"><Blocks/></div><h2>{items.length?'没有匹配的技能':'还没有平台技能'}</h2><p>{items.length?'试试调整搜索词或筛选条件。':'创建技能后，可设置开放范围并发布给师生使用。'}</p>{items.length?<button onClick={home}>清除筛选</button>:<button className="sp" onClick={()=>open(null,'技能配置','create')}><Plus/>创建第一个技能</button>}</div>}
  </section>
 </>:<>
  <SkillStudioHeading title={current?'编辑技能':screen==='create'?'创建技能':'技能工作台'} subtitle={`${d.name||'未命名技能'} · ${dirty?'尚未保存':active?'已保存到本地':'新草稿'}`} onBack={leave} backLabel="返回技能管理" actions={<><button onClick={()=>save()}><Save/>保存草稿</button><button className="sp" onClick={()=>tabTo(tab==='调试'?'发布':'调试')}>{tab==='调试'?<><CloudUpload/>准备发布</>:<><Play/>调试技能</>}</button></>}/>
  <SkillStudioColumns>
  <div className="sass ss"><div className="asshead"><Sparkles/><strong>创作对话</strong><span className="demo">AI</span></div>
  <div ref={log} className="slog">
    <div className="sintro"><div className="botico"><Sparkles/></div><h2>{active?'想调整这个技能的哪些地方？':'你想创建什么技能？'}</h2><p>描述使用场景、输入材料和期望结果，我会帮你整理出可编辑的技能草稿。</p></div>
    {!chat.length&&!d.instruction&&<div className="schips">{creationPolicy(store).examples.map((example,i)=><button key={i} onClick={()=>generate(example)} disabled={!!raw}><span>{example}</span><ArrowRight/></button>)}</div>}
    {chat.map((m,i)=><div className="smsg" key={i}><p>{m.user}</p><div><Bot/><span>{m.reply}</span></div></div>)}
  </div>
  <div className="sask"><textarea aria-label="描述技能需求" rows={4} value={text} placeholder={chat.length?'继续描述需要修改的地方…':'描述技能用途、输入材料和期望结果…'} onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!raw){e.preventDefault();generate()}}}/>
  <div className="srow">{picker}<button className="sp" aria-label="发送需求" disabled={!text.trim()||!!raw} onClick={()=>generate()}><ArrowUp/></button></div></div>
  {locked&&provider&&<UnlockProvider key={provider.name} owner={user.id} p={provider} done={refresh}/>}
  <small className="sdis">{guidance} {allowed&&!usable&&<button type="button" onClick={props.openModels}>前往模型管理</button>}</small>
  </div>
  <section className="ss spane">
   <div className="stabs">{steps.map((t,i)=>{const I=[SquarePen,Package,FlaskConical,CloudUpload][i];return <button key={t} className={tab===t?'on':''} onClick={()=>tabTo(t)}><I/>{t}</button>})}</div>
   <div className="sbody" key={tab}>
   {tab==='技能配置'&&(screen==='create'&&!d.name&&!d.instruction&&!chat.length?<div className="sempty"><div className="sillustr"><FileText/><Sparkles/></div><h2>技能草稿将在这里生成</h2><p>在左侧描述任务需求，或手动填写技能信息。</p><button onClick={()=>go('edit')}><PenLine/>手动填写</button><button onClick={()=>{home();setEditor('new')}}><SlidersHorizontal/>使用表单配置</button></div>:setting)}
   {tab==='技能包'&&<><div className="srow"><h3>技能包文件</h3><button onClick={()=>download(d)} disabled={!!raw}><Download/>导出 ZIP</button></div>
    <div className="filetab">{fileList.map(f=><button className={file===f.path?'on':''} key={f.path} onClick={()=>raw?err('请先应用文件修改'):openFile(f.path)}><FileCode2/>{f.path}</button>)}</div>
    <div className="sa"><button disabled={!!raw} onClick={()=>{rename('scripts/test.py');pop('file')}}><FilePlus2/>新建文件</button><button disabled={!!raw} onClick={()=>refFile.current?.click()}><Upload/>添加参考资料</button>
    {file!=='SKILL.md'&&<button disabled={!!raw} onClick={()=>{update({extras:d.extras.filter(f=>f.path!==file)});openFile('SKILL.md')}}>移除文件</button>}</div>
    {chosen.encoding==='utf8'?<textarea className="scode" aria-label="文件内容" rows={14} spellCheck={false} value={raw?raw.slice(1):packageFileContent(chosen)} onChange={e=>editRaw(' '+e.target.value)}/>:<p>二进制附件，导出时保留原文件。</p>}
    {raw&&<div className="sa"><button onClick={()=>editRaw('')}>取消修改</button><button className="sp" onClick={applyFile}>应用文件修改</button></div>}
    <p>SKILL.md 的描述和正文与配置联动。脚本只编辑，不执行。ZIP 不包含平台发布记录和开放范围。</p></>}
   {tab==='调试'&&<><div className="srow"><h3>测试输入</h3><button disabled={!d.sample} onClick={()=>{sample();show('');test('')}}>填入示例</button></div>
    <label>{d.param} · {d.paramType}<textarea value={input} rows={4} placeholder="输入一段测试材料" onChange={e=>{fill(e.target.value);show('');test('')}}/></label>
    <div className="srow">{picker}<button className="sp" onClick={run}><Play/>运行调试</button></div>
    <div className="sresult"><div className="srow"><h3>运行结果</h3>{passed&&<span className="sstat live">调用成功</span>}</div>
    {output?<><pre>{output}</pre><details><summary>查看本次执行指令</summary><pre>{d.instruction}</pre></details></>:<p>调试会调用所选模型，发送指令、输入和匹配的 Markdown 或 TXT 参考资料，不执行脚本。</p>}</div>
    {passed&&<button className="sp" onClick={()=>tabTo('发布')}>下一步，设置发布范围<ArrowRight/></button>}</>}
   {tab==='发布'&&<><div className="srow"><Glyph i={d.kind}/><div className="stitle"><h3>{d.name||'未命名技能'}</h3><p>即将发布 v{(active?.history[0]?.n||0)+1}.0</p></div></div>
    <div className="reviewbox">{[['技能信息',!validate(d)],['当前版本已调试',passed],['开放范围',d.roles.length>0]].map(([label,ok],i)=><div className="srow" key={i}><span>{label}</span>{ok?<strong><Check/>已完成</strong>:<button onClick={()=>i===2?err('请在下方勾选角色'):tabTo(steps[i?2:0])}>去设置<ChevronRight/></button>}</div>)}</div>
    <h3>开放范围</h3><div className="sa">{audiences.map(r=><label className="srole" key={r}><input type="checkbox" checked={d.roles.includes(r)} onChange={e=>{const roles=e.target.checked?[...d.roles,r]:d.roles.filter(x=>x!==r);confirmScope(false);set({...d,roles});}}/>{r}端</label>)}</div>
    {added.length>0&&<label className="srole"><input type="checkbox" checked={confirmed} onChange={e=>confirmScope(e.target.checked)}/>确认新增开放给{added.join('、')}（原范围为{previous.join('、')||'未发布'}）</label>}
    <label>版本说明<textarea rows={3} value={note} placeholder="本次发布更新了什么？" onChange={e=>describe(e.target.value)}/></label>
    <p>最多保留最近 {historyLimit} 个发布版本，附件较大时可能更少。所选角色可在当前平台数据中使用此技能。</p>
    <button className="sp" onClick={publish} disabled={!passed||!d.roles.length||needsApproval}><CloudUpload/>确认发布</button></>}
   {warn&&<div className="swarn" role="alert">{warn}</div>}
   </div>
  </section></SkillStudioColumns>
 </>}
 {modal&&<div className="smask" onClick={()=>pop('')}><div className="sdialog" role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}><div className="srow"><h2>{{history:'版本记录',restore:'恢复历史版本',off:sel?.off?'恢复发布':'停用技能',delete:'删除草稿',remove:'删除技能',leave:'离开编辑器',file:'新建文件'}[modal]}</h2><button aria-label="关闭" onClick={()=>pop('')}><X/></button></div>
 {modal==='history'?<><p>{sel.data.name}</p>{!sel.history.length&&<p>还没有发布记录，完成调试并发布后会生成第一个版本。</p>}{sel.history.map((v,i)=><div key={v.n} className="sver"><div className="srow"><strong>v{v.n}.0 {i===0?'· 最新发布':''}</strong><small>{v.date}</small></div><p>{v.note}</p><details><summary>查看执行指令</summary><pre>{v.data.instruction}</pre></details><div className="sa"><button onClick={()=>download(v.data)}>导出版本</button><button onClick={()=>{choose({...sel,...v,item:sel});pop('restore')}}>恢复为草稿</button></div></div>)}</>:modal==='file'?<><label>技能包内路径<input value={name} onChange={e=>rename(e.target.value)}/></label><p>支持 scripts/、references/ 和 assets/ 目录。</p><button className="sp" onClick={addFile}>创建文件</button></>:<>
 <p>{modal==='leave'?'尚有未保存的编辑内容，要保留为草稿吗？':modal==='restore'?'将 v'+sel.n+'.0 载入编辑器，保存后替换当前草稿。已发布的版本不受影响。':modal==='remove'?(platformSkillDeletionIssue(store,sel.id)||'删除「'+sel.data.name+'」后无法恢复，已有服务历史记录将保留。'):modal==='off'?'「'+sel.data.name+'」'+(sel.off?'将恢复上一次发布的版本。':'将停止向师生开放，历史版本保留。'):'删除「'+sel.data.name+'」后无法恢复。'}</p>
 <div className="sa"><button onClick={()=>pop('')}>取消</button><button disabled={modal==='remove'&&!!platformSkillDeletionIssue(store,sel.id)} onClick={confirm}>{modal==='leave'?'放弃修改':'确认'}</button>{modal==='leave'&&<button className="sp" onClick={()=>save(true)}>保存并离开</button>}</div></>}
 </div></div>}
 {notice&&<div className="stoast" role="status">{notice}</div>}
 </div>{editor&&<PlatformSkillsPanel {...props} editId={editor} onCloseEditor={()=>setEditor('')}/>} {busy&&<div className="skill-studio"><div className="smask"><div className="sdialog" role="status">正在调用 {model?.name}… <button onClick={()=>{controller.current?.abort();controller.current=null;wait(false)}}>取消请求</button></div></div></div>}</>
}
