import {useEffect,useRef,useState} from 'react';
import {ArrowRight,ArrowUp,BookOpenText,Bot,Download,FileCode2,FileSearch,FlaskConical,Layers3,Package,Save,Sparkles,SquarePen,Upload} from 'lucide-react';
import type {Store,User} from './identity';
import type {SkillInput} from './student-skills';
import {personalSkillCategories} from './personal-skill-categories';
import {saveSkill,skillConfigError,testSkillInput} from './student-skills';
import {SkillStudioHeading,SkillStudioColumns} from './skill-studio-layout';
import {skillExampleCards,professionalSkillExamples,exampleSkillDrafts} from './professional-skill-examples';
import {parseInstructionDraft,instructionSkillInput} from './skill-creation';
import {managedSkillStatus,quoteManagedSkill} from './managed-skill-client';
import type {ManagedSkillStatus,ManagedSkillResult} from './managed-skill-client';
import {useManagedSkillGeneration} from './use-managed-skill-generation';
import {makeSkillPackage,syncSkillMain,packageIssue,exportSkillPackage,fileFromBytes,validPackagePath,packageLimits,packageFileContent,storeSkillPackage} from './skill-package';
import {externalizeSkillFiles} from './skill-asset-storage';
import type {PackageFile} from './skill-package';
import './personal-skill-studio.css';

type Props={store:Store;user:User;initial?:SkillInput;onBack:()=>void;onSave:(input:SkillInput)=>string;leaveGuard?:{current:(()=>boolean)|null}};
const empty=():SkillInput=>({name:'',description:'',kind:'prompt',config:'',fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true});
const tabs=['技能配置','技能包','调试'] as const;
const exampleIcons=[BookOpenText,FileSearch,Layers3];

export function PersonalSkillStudio({store,user,initial,onBack,onSave,leaveGuard}:Props){
 const [draft,setDraft]=useState<SkillInput>(()=>initial?structuredClone(initial):empty()),[tab,setTab]=useState<typeof tabs[number]>('技能配置');
 const [mobilePane,setMobilePane]=useState<'对话'|'编辑'>('对话');
 const [text,setText]=useState(''),[chat,setChat]=useState<{user:string;reply:string}[]>([]),[error,setError]=useState('');
 const [loadedExample,setLoadedExample]=useState(''),[exampleNotice,setExampleNotice]=useState('');
 const [status,setStatus]=useState<ManagedSkillStatus|null>(null),[loading,setLoading]=useState(true),[connection,setConnection]=useState(''),[refresh,setRefresh]=useState(0);
 const [quote,setQuote]=useState<{estimate:number;balance:number|null;revision:number;request:string}|null>(null),[quoteError,setQuoteError]=useState(''),[quoteRefresh,setQuoteRefresh]=useState(0);
 const [extras,setExtras]=useState<PackageFile[]>(()=>initial?.skillPackage?.files.filter(f=>f.path!=='SKILL.md')||[]),[file,setFile]=useState('SKILL.md'),[testInput,setTestInput]=useState('{}'),[result,setResult]=useState('');
 const [adding,setAdding]=useState(false),[testPassed,setTestPassed]=useState(false);
 const fileInput=useRef<HTMLInputElement>(null),log=useRef<HTMLDivElement>(null),alertRef=useRef<HTMLDivElement>(null),saved=useRef(false);
 const generation=useManagedSkillGeneration(user.id);
 const config=status?.config,allowed=!!config?.policy.enabled&&(user.role==='教师端'||user.role==='学生端')&&config.policy.roles.includes(user.role);
 const examples=skillExampleCards(config?.policy.examples);
 const selectedExample=professionalSkillExamples.some(x=>x.request===text.trim());
 const baseline=useRef(JSON.stringify([draft,extras]));
 const dirty=JSON.stringify([draft,extras])!==baseline.current||!!(text.trim()||chat.length||generation.pending);
 const locked=generation.busy||!!generation.pending||adding;
 const canGenerate=!!(allowed&&config&&text.trim()&&quote?.request===text&&quote.revision===config.revision&&(quote.balance===null||quote.balance>=quote.estimate)&&!locked);
 function buildPackage(){const original=initial?.skillPackage;if(!original)return makeSkillPackage(draft.name||'skill',draft.description,draft.config,extras);
  const main=syncSkillMain(original,draft.description,draft.config).files.find(f=>f.path==='SKILL.md');
  return main?{...original,files:[main,...extras]}:makeSkillPackage(draft.name||'skill',draft.description,draft.config,extras);
 }
 const currentPackage=buildPackage();
 const files=currentPackage.files,chosen=files.find(f=>f.path===file)||files[0];
 useEffect(()=>{const abort=new AbortController();setLoading(true);setConnection('');
  managedSkillStatus(abort.signal).then(setStatus).catch(e=>{if(!abort.signal.aborted){setStatus(null);setConnection(e.message)}}).finally(()=>{if(!abort.signal.aborted)setLoading(false)});return()=>abort.abort();
 },[refresh]);
 useEffect(()=>{if(generation.configurationChanged)setRefresh(n=>n+1)},[generation.configurationChanged]);
 useEffect(()=>{setQuote(null);setQuoteError('');if(!allowed||!text.trim()||generation.busy||generation.pending)return;
  const abort=new AbortController(),timer=window.setTimeout(()=>{quoteManagedSkill(text,abort.signal).then(q=>{if(q.revision!==config?.revision)setRefresh(n=>n+1);else if(!abort.signal.aborted)setQuote({...q,request:text})}).catch(e=>{if(!abort.signal.aborted)setQuoteError(e.message)})},400);
  return()=>{clearTimeout(timer);abort.abort()};
 },[allowed,text,generation.busy,generation.pending,quoteRefresh,config?.revision]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[chat]);
 useEffect(()=>{if(error)alertRef.current?.focus()},[error]);
 function leave(){if(adding)return false;if(dirty&&!saved.current&&!window.confirm(generation.pending?'请求可能仍在处理或已结算。确认离开？':'放弃尚未保存的技能修改？'))return false;generation.stop();return true}
 useEffect(()=>{if(!dirty&&!generation.busy&&!adding)return;
  const guard=()=>leave();if(leaveGuard)leaveGuard.current=guard;
  const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',before);
  return()=>{if(leaveGuard?.current===guard)leaveGuard.current=null;window.removeEventListener('beforeunload',before)};
 },[dirty,generation.busy,generation.pending,adding,leaveGuard]);
 function patch(next:Partial<SkillInput>){setDraft(d=>({...d,...next}));setError('');setResult('');setTestPassed(false);setExampleNotice('')}
 function receive(r:ManagedSkillResult){try{const d=parseInstructionDraft(r.text);setDraft(prev=>({...instructionSkillInput(d),id:prev.id,category:prev.category,enabled:prev.enabled,avatarIds:prev.avatarIds}));setExtras((d.files||[]).map(f=>({...f,encoding:'utf8'})));setFile('SKILL.md');setLoadedExample('');setExampleNotice('');setChat(c=>[...c,{user:text||'恢复的生成请求',reply:`已生成「${d.name}」草稿，已扣 ${r.points.toFixed(4)} 积分。请在技能配置中核对。`}]);setText('');setTab('技能配置');setMobilePane('编辑');setError('');setRefresh(n=>n+1)}catch(e){setError(e instanceof Error?e.message:'草稿解析失败')}}
 function chooseExample(request:string){
  if(locked)return;
  const index=professionalSkillExamples.findIndex(x=>x.request===request),example=exampleSkillDrafts[index];
  if(!example){if(!text||text===request||window.confirm('替换当前需求描述？'))setText(request);return}
  if(loadedExample===example.name){setTab('技能配置');setMobilePane('编辑');return}
  if((draft.name||draft.description||draft.config||draft.fields.length||extras.length||text.trim())&&!window.confirm('载入示例将替换当前技能配置、参考文件和未提交的需求描述。继续？'))return;
  patch({name:example.name,description:example.description,config:example.instruction,fields:example.fields.map(name=>({name,type:'string',required:true})),outputSchema:'{"type":"object"}'});
  setExtras([]);setFile('SKILL.md');setText('');setLoadedExample(example.name);setExampleNotice(`已载入「${example.name}」，可在技能配置中编辑并保存。`);setTab('技能配置');setMobilePane('编辑');
 }
 async function generate(){if(!canGenerate||!config)return;
  if((draft.name||draft.description||draft.config||draft.fields.length||extras.length||!draft.enabled||draft.outputSchema!==empty().outputSchema)&&!window.confirm('生成将覆盖当前配置及辅助文件，并按实际用量扣积分。继续？'))return;
  setError('');await generation.generate(text,config.revision,receive);
 }
 function useText(){if(!text.trim()||locked)return;const index=professionalSkillExamples.findIndex(x=>x.request===text.trim()),example=exampleSkillDrafts[index];
  if((draft.config||example&&(draft.name||extras.length))&&!window.confirm(example?'使用示例将替换当前技能配置及参考文件？':'用当前描述覆盖执行指令？'))return;
  if(example){patch({name:example.name,description:example.description,config:example.instruction,fields:example.fields.map(name=>({name,type:'string',required:true})),outputSchema:'{"type":"object"}'});setExtras([]);setFile('SKILL.md')}
  else patch({name:draft.name||text.trim().split(/[，。！？\n]/)[0].slice(0,24),description:draft.description||text.trim().slice(0,120),config:text.trim()});
  setLoadedExample('');setChat(c=>[...c,{user:text,reply:'已将原指令填入配置，可继续编辑。'}]);setText('');setTab('技能配置');setMobilePane('编辑');
 }
 async function save(){if(locked)return;setAdding(true);try{const pkg=await storeSkillPackage(buildPackage());const input={...draft,skillPackage:pkg};
  const issue=skillConfigError(store,user,input)||(!draft.description.trim()?'请填写技能用途':'')||packageIssue(pkg);if(issue){setTab('技能配置');setMobilePane('编辑');setError(issue);return}
  if(text.trim()&&!window.confirm('左侧还有未提交的需求描述。仅保存右侧技能配置？'))return;
  const issueSave=onSave(input);if(issueSave)setError(issueSave);else saved.current=true;
  }catch(e){setError(e instanceof Error?e.message:'保存失败')}finally{setAdding(false)}
 }
 function validate(){setTestPassed(false);const input={...draft,enabled:true,name:draft.name||'临时调试技能',skillPackage:currentPackage};
  const issue=skillConfigError(store,user,input)||packageIssue(currentPackage);if(issue){setResult(issue);return}
  const temp=saveSkill(store,user,input),id=temp.personal[user.id]?.skills?.find(s=>s.name===input.name)?.id;
  const checked=id?testSkillInput(temp,user,id,testInput):null;setTestPassed(!!checked?.ok);setResult(checked?.message||'无法校验，请检查技能配置。');
 }
 function download(){try{const bytes=exportSkillPackage(currentPackage);const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}));const a=document.createElement('a');a.href=url;a.download=(currentPackage.slug||'skill')+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){setError(e instanceof Error?e.message:'导出失败')}}
 async function addFile(f?:File){if(!f||locked)return;setAdding(true);try{if(f.size>packageLimits.fileBytes)throw Error('文件不能超过 10 MB');const path='references/'+f.name;
  if(!validPackagePath(path)||files.some(x=>x.path.toLowerCase()===path.toLowerCase()))throw Error('文件名无效或已存在');
  const [added]=await externalizeSkillFiles([fileFromBytes(path,new Uint8Array(await f.arrayBuffer()))]);const next=[...extras,added];const issue=packageIssue(makeSkillPackage(draft.name||'skill',draft.description,draft.config||'待填写',next));if(issue)throw Error(issue);
  setExtras(next);setFile(path);setError('');
 }catch(e){setError(e instanceof Error?e.message:'添加失败')}finally{setAdding(false);if(fileInput.current)fileInput.current.value=''}}
 return <div className="skill-studio personal-skill-studio">
  <SkillStudioHeading title={initial?'编辑技能':'创建技能'} subtitle="创作工作台 · 个人技能" backLabel="返回技能库" onBack={()=>{if(!adding&&leave())onBack()}} actions={<button className="sp" disabled={locked} onClick={save}><Save/>保存技能</button>}/>
  <nav className="personal-studio-mobile-nav" aria-label="工作台面板">{(['对话','编辑'] as const).map(p=><button key={p} className={mobilePane===p?'sp':''} aria-pressed={mobilePane===p} onClick={()=>setMobilePane(p)}>{p==='对话'?'创作对话':'技能编辑'}</button>)}</nav>
  <div className="personal-studio-panels" data-pane={mobilePane}>
  <SkillStudioColumns>
   <div className="sass ss"><div className="asshead"><Sparkles/><strong>创作对话</strong><span className="demo">AI</span></div>
    <div className="slog" ref={log}><div className="sintro"><div className="botico"><Sparkles/></div><h2>让 AI 帮你创建技能</h2><p>描述可重复使用的任务流程，生成后可继续编辑。</p></div>
    <div className="skill-example-list"><h3>技能示例</h3><p className="skill-example-hint">内置示例可直接载入配置，无需调用 AI。</p>{examples.map((ex,i)=>{const Icon=exampleIcons[i%exampleIcons.length],builtin=professionalSkillExamples.some(x=>x.request===ex.request);return <button key={i} className={loadedExample===ex.name||text===ex.request?'selected':''} aria-pressed={loadedExample===ex.name||text===ex.request} title={builtin?'载入示例技能配置':'填入自定义需求描述'} disabled={locked} onClick={()=>chooseExample(ex.request)}><span className="skill-example-icon"><Icon/></span><span className="skill-example-copy"><strong>{ex.name}</strong><small>{ex.description}</small></span><ArrowRight/></button>})}</div>
    {exampleNotice&&<p className="skill-example-notice" role="status">{exampleNotice}</p>}
    {chat.map((m,i)=><div className="smsg" key={i}><p>{m.user}</p><div><Bot/><span>{m.reply}</span></div></div>)}</div>
    <div className="sask"><textarea aria-label="描述技能需求" maxLength={4000} disabled={locked} value={text} placeholder="描述技能用途、输入材料和期望结果…" onChange={e=>{setText(e.target.value);setQuote(null)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&canGenerate){e.preventDefault();void generate()}}}/>
     <div className="srow"><button disabled={!text.trim()||locked} onClick={useText}>{selectedExample?'填入示例技能':'填入执行指令'}</button>{generation.busy?<button onClick={generation.stop}>停止等待</button>:generation.pending?<><button onClick={()=>void generation.check(receive)}>查询本次结果</button><button onClick={generation.dismiss}>结束查询</button></>:<button className="sp" disabled={!canGenerate} onClick={()=>void generate()}><ArrowUp/>AI 生成草稿</button>}</div>
    </div><small className="sdis" role="status">{generation.message|| (loading?'正在读取平台配置…':!allowed?connection||'当前账号未开放 AI 生成，可直接编辑右侧配置。':quoteError?`估算失败：${quoteError}`:text.trim()?quote?`预计预留 ${quote.estimate.toFixed(4)} 积分，按实际用量结算。`:'正在估算积分…':'AI 生成使用平台配置的模型。')}
     {connection||quoteError?<button onClick={()=>{setRefresh(n=>n+1);setQuoteRefresh(n=>n+1)}}>重新连接</button>:quote&&quote.balance!==null&&quote.balance<quote.estimate?<><span>积分不足。</span><button onClick={()=>setQuoteRefresh(n=>n+1)}>刷新余额</button></>:null}</small>
   </div>
   <section className="ss spane"><div className="stabs">{tabs.map((t,i)=>{const Icon=[SquarePen,Package,FlaskConical][i];return <button key={t} className={tab===t?'on':''} aria-pressed={tab===t} onClick={()=>{setTab(t);setError('')}}><Icon/>{t}</button>})}</div>
    <div className="sbody">{locked&&<p role="status">{adding?'正在读取参考文件…':'请先完成或结束生成请求，再编辑或保存技能。'}</p>}
     {error&&<div ref={alertRef} tabIndex={-1} className="swarn" role="alert">{error}</div>}
     <fieldset className="personal-studio-editor" disabled={locked}>
     {tab==='技能配置'&&<><h2>技能信息</h2><p>填写技能用途和执行指令，保存后可在本人分身的能力配置中使用。</p>
      <label><span>技能名称 <b className="skill-required">*</b></span><input maxLength={80} value={draft.name} placeholder="例如：课程测评设计" onChange={e=>patch({name:e.target.value})}/></label>
      <label><span>个人分类</span><select value={draft.category||''} onChange={e=>patch({category:e.target.value})}><option value="">未分类</option>{personalSkillCategories(store,user).map(c=><option key={c}>{c}</option>)}</select></label>
      <label><span>用途说明 <b className="skill-required">*</b></span><textarea rows={3} maxLength={500} value={draft.description} placeholder="说明适用场景和主要能力" onChange={e=>patch({description:e.target.value})}/></label>
      <label><span>执行指令 <b className="skill-required">*</b></span><textarea rows={9} maxLength={4000} value={draft.config} placeholder="说明处理步骤、约束和输出要求" onChange={e=>patch({config:e.target.value})}/></label>
      <label><span><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 保存后启用</span></label>
      <details><summary>输入参数与输出结构</summary><div className="personal-studio-fields">
       {draft.fields.map((f,i)=><div className="srow" key={i}><input aria-label={'参数名称 '+(i+1)} value={f.name} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,name:e.target.value}:x)})}/><select aria-label={'参数类型 '+(i+1)} value={f.type} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,type:e.target.value as typeof f.type}:x)})}>{['string','number','boolean'].map(t=><option key={t}>{t}</option>)}</select><label><input type="checkbox" checked={f.required} onChange={e=>patch({fields:draft.fields.map((x,j)=>i===j?{...x,required:e.target.checked}:x)})}/>必填</label><button onClick={()=>patch({fields:draft.fields.filter((_,j)=>i!==j)})}>移除</button></div>)}
       <button disabled={draft.fields.length>=20} onClick={()=>patch({fields:[...draft.fields,{name:'',type:'string',required:true}]})}>添加参数</button>
       <label>输出结构（JSON Schema）<textarea value={draft.outputSchema} onChange={e=>patch({outputSchema:e.target.value})}/></label></div></details>
     </>}
     {tab==='技能包'&&<><div className="srow"><h2>技能包文件</h2><button onClick={download}><Download/>导出 ZIP</button></div><p>SKILL.md 与技能配置同步，参考文件随技能保存。</p>
      <div className="filetab">{files.map(f=><button key={f.path} aria-pressed={file===f.path} className={file===f.path?'on':''} onClick={()=>setFile(f.path)}><FileCode2/>{f.path}</button>)}</div>
      <div className="sa"><button onClick={()=>fileInput.current?.click()}><Upload/>添加参考文件</button><input ref={fileInput} type="file" hidden onChange={e=>void addFile(e.target.files?.[0])}/>
       {chosen.path!=='SKILL.md'&&<button onClick={()=>{setExtras(x=>x.filter(f=>f.path!==chosen.path));setFile('SKILL.md')}}>移除文件</button>}</div>
      {chosen.path==='SKILL.md'?<pre>{packageFileContent(chosen)}</pre>:chosen.encoding==='utf8'?<label>文件内容<textarea rows={12} value={packageFileContent(chosen)} onChange={e=>setExtras(x=>x.map(f=>f.path===chosen.path?{...f,content:e.target.value}:f))}/></label>:<p>二进制附件已保留。</p>}</>}
     {tab==='调试'&&<><h2>参数校验</h2><p>检查输入参数格式。此操作不会执行技能或扣除积分。</p><label>测试输入（JSON 对象）<textarea rows={7} maxLength={20000} value={testInput} onChange={e=>{setTestInput(e.target.value);setResult('');setTestPassed(false)}}/></label><div className="sa"><button onClick={()=>{setTestInput(JSON.stringify(Object.fromEntries(draft.fields.map(f=>[f.name,f.type==='number'?0:f.type==='boolean'?false:'示例文本']).filter(([key])=>!!key)),null,2));setResult('');setTestPassed(false)}}>填入参数示例</button><button className="sp" onClick={validate}><FlaskConical/>校验输入</button></div>{result&&<div className="sresult" role="status">{testPassed?'校验通过':'校验未通过'} · {result}</div>}</>}
     </fieldset>
    </div>
   </section>
  </SkillStudioColumns>
  </div>
 </div>;
}
