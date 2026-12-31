import type {Me} from '../shared/teaching-api';
import {useEffect,useRef,useState} from 'react';
import type {SkillInput} from './student-skills';
import {exportSkillPackage,fileFromBytes,makeSkillPackage,packageFileBytes,packageFileContent,packageIssue,packageLimits,readSkillMain,validPackagePath,storeSkillPackage} from './skill-package';
import {externalizeSkillFiles} from './skill-asset-storage';
import type {PackageFile,SkillPackage} from './skill-package';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {runSkillScript} from './skill-script-runner';
import type {SkillScriptResult} from './skill-script-runner';
import {runRemoteSkillScript} from './skill-remote-runner';
import type {ExecutionBackend} from './execution-service';

function SkillScriptPreview({script}:{script:string}){
 const [input,setInput]=useState('{}'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<SkillScriptResult|null>(null);
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>{setBusy(false);setResult(null);setError('');return()=>{controller.current?.abort();controller.current=null}},[script]);
 async function run(){
  if(controller.current)return;const current=new AbortController();controller.current=current;setBusy(true);setError('');setResult(null);
  try{const output=await runSkillScript(script,input,current.signal);if(controller.current===current)setResult(output)}
  catch(e){if(controller.current===current)setError(e instanceof Error?e.message:'试运行失败')}
  finally{if(controller.current===current){controller.current=null;setBusy(false)}}
 }
 return <details className="package-script-preview"><summary>JavaScript 隔离试运行</summary><p className="muted">输入作为 input 对象传入。使用 console.log 输出日志，使用 return 返回结果。无网络、文件和模块访问，最长执行 1 秒。</p>
  <label className="field">测试输入（JSON 对象）<textarea value={input} maxLength={8000} disabled={busy} onChange={e=>{setInput(e.target.value);setResult(null);setError('')}}/></label>
  <div className="actions"><button disabled={busy||!script.trim()} onClick={()=>void run()}>{busy?'正在运行…':'运行脚本'}</button>{busy&&<button onClick={()=>controller.current?.abort()}>停止</button>}</div>
  {error&&<p role="alert">{error}</p>}{result&&<div role="status"><strong>运行结果</strong><pre>{result.logs.join('\n')||'无日志'}</pre><strong>返回值</strong><pre>{result.value||'无返回值'}</pre></div>}
 </details>;
}

function RemoteSkillPreview({script,backend,principalId,school}:{school?:Me;script:string;backend:ExecutionBackend;principalId:string}){
 const [input,setInput]=useState('{}'),[token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[logs,setLogs]=useState<string[]|null>(null);
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>{setBusy(false);setLogs(null);setError('');return()=>{controller.current?.abort();controller.current=null}},[script,backend,principalId]);
 async function run(){if(controller.current)return;const current=new AbortController();controller.current=current;setBusy(true);setError('');setLogs(null);
  try{const task=await runRemoteSkillScript(principalId,token,backend,script,input,current.signal,school);if(controller.current===current)setLogs(task.logs)}
  catch(e){if(controller.current===current)setError(e instanceof Error?e.message:'执行失败')}
  finally{if(controller.current===current){controller.current=null;setBusy(false)}}
 }
 return <details className="package-script-preview"><summary>{backend} 容器试运行</summary><p className="muted">需管理员接入执行服务。脚本将在无网络的临时容器中运行，使用 input 对象读取参数。浏览器脚本可使用 playwright。</p>
  {!school&&<label className="field">执行服务令牌<input type="password" autoComplete="off" value={token} maxLength={512} disabled={busy} onChange={e=>setToken(e.target.value)}/></label>}
  <label className="field">测试输入（JSON 对象）<textarea value={input} maxLength={8000} disabled={busy} onChange={e=>{setInput(e.target.value);setLogs(null);setError('')}}/></label>
  <div className="actions"><button type="button" disabled={busy||(!school&&!token.trim())||!script.trim()} onClick={()=>void run()}>{busy?'正在运行…':'运行容器脚本'}</button>{busy&&<button type="button" onClick={()=>controller.current?.abort()}>停止</button>}</div>
  {error&&<p role="alert">{error}</p>}{logs&&<div role="status"><strong>运行日志</strong><pre>{logs.join('\n')||'无日志'}</pre></div>}
 </details>;
}

function FileTree({files,selected,onSelect,prefix=''}:{files:PackageFile[];selected:string;onSelect:(p:string)=>void;prefix?:string}){
 const children=[...new Set(files.map(f=>f.path.slice(prefix.length).split('/')[0]))].sort((a,b)=>a==='SKILL.md'?-1:b==='SKILL.md'?1:a.localeCompare(b));
 return <>{children.map(name=>{const full=prefix+name,folder=files.some(f=>f.path.startsWith(full+'/'));
  return folder?<details key={full} open={selected.startsWith(full+'/')||undefined}><summary>▸ {name}</summary><div className="package-tree-children"><FileTree files={files.filter(f=>f.path.startsWith(full+'/'))} prefix={full+'/'} selected={selected} onSelect={onSelect}/></div></details>:
   <button type="button" key={full} className={selected===full?'selected':''} onClick={()=>onSelect(full)}>▤ {name}</button>;
 })}</>;
}

function download(data:Uint8Array,name:string,type:string){
 const url=URL.createObjectURL(new Blob([new Uint8Array(data)],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function SkillPackageEditor({initial,onClose,onSave,principalId,categories,school}:{school?:Me;initial:SkillInput;onClose:()=>void;onSave:(s:SkillInput)=>string|Promise<string>;principalId?:string;categories?:string[]}){
 const [category,setCategory]=useState(initial.category||'');
 const [pkg,setPkg]=useState<SkillPackage>(()=>structuredClone(initial.skillPackage||makeSkillPackage(initial.name,initial.description,initial.config)));
 const [name,setName]=useState(initial.name),[selected,setSelected]=useState('SKILL.md'),[path,setPath]=useState(''),[renaming,setRenaming]=useState(false),[error,setError]=useState('');
 const upload=useRef<HTMLInputElement>(null),original=useRef(JSON.stringify([initial.name,pkg]));
 const file=pkg.files.find(f=>f.path===selected),dirty=JSON.stringify([name,pkg])!==original.current||category!==(initial.category||'');
 function close(){if(!dirty||window.confirm('放弃未保存的技能包修改？'))onClose()}
 function update(content:string){setPkg(p=>({...p,files:p.files.map(f=>f.path===selected?{...f,content}:f)}));setError('')}
 function add(){
  const p=path.trim();if(!validPackagePath(p)||pkg.files.some(f=>f.path.toLowerCase()===p.toLowerCase())){setError('请输入有效且不重复的相对路径。');return}
  if(renaming&&selected==='SKILL.md'){setError('SKILL.md 文件名不可修改。');return}
  const next={...pkg,files:renaming?pkg.files.map(f=>f.path===selected?{...f,path:p}:f):[...pkg.files,{path:p,encoding:'utf8' as const,content:''}]};
  const issue=packageIssue(next);if(issue){setError(issue);return}setPkg(next);setSelected(p);setPath('');setRenaming(false);setError('');
 }
 async function loadFile(f:File|undefined){
  if(!f)return;try{
   if(f.size>packageLimits.fileBytes)throw Error('单文件超过 10 MB');
   const p=(path.trim()?path.trim().replace(/\/$/,'')+'/':'')+f.name;
   if(!validPackagePath(p)||pkg.files.some(x=>x.path.toLowerCase()===p.toLowerCase()))throw Error('文件路径无效或已存在');
   const [added]=await externalizeSkillFiles([fileFromBytes(p,new Uint8Array(await f.arrayBuffer()))]);
   const next={...pkg,files:[...pkg.files,added]};
   const issue=packageIssue(next);if(issue)throw Error(issue);setPkg(next);setSelected(p);setPath('');setError('');
  }catch(e){setError(e instanceof Error?e.message:'上传失败')}finally{if(upload.current)upload.current.value=''}
 }
 function normalized(){const p=structuredClone(pkg);p.slug=readSkillMain(p).slug;const issue=packageIssue(p);if(issue)throw Error(issue);return p}
 async function save(){try{const p=await storeSkillPackage(normalized()),main=readSkillMain(p);if(main.description.length>500)throw Error('技能用途最多 500 字');const issue=await onSave({...initial,...(categories?{category:category||undefined}:{}),name:name.trim(),description:main.description,config:main.instruction,skillPackage:p});if(issue)setError(issue)}catch(e){setError(e instanceof Error?e.message:'保存失败')}}
 const dialog=useDialogKeyboard(true,close);
 return <div className="overlay"><div ref={dialog} className="modal skill-modal skill-package-editor" role="dialog" aria-modal="true" aria-label="技能包编辑器">
  <div className="modal-head"><div><h2>技能包编辑器</h2><p className="muted">编辑技能说明和辅助文件。脚本可按运行环境试运行。</p></div><button aria-label="关闭技能包编辑器" onClick={close}>×</button></div>
  <label className="field">技能显示名称<input data-skill-focus maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
  {categories&&<label className="field">个人分类<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">未分类</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>}
  <div className="package-layout"><aside className="package-tree"><strong>文件</strong><FileTree files={pkg.files} selected={selected} onSelect={p=>{setSelected(p);setRenaming(false);setPath('')}}/></aside>
   <div className="package-file"><h3>{selected}</h3>{file?.encoding==='utf8'?<textarea aria-label="文件内容" rows={15} value={packageFileContent(file)} onChange={e=>update(e.target.value)}/>:<p>此文件为二进制资源。<button onClick={()=>file&&download(packageFileBytes(file),file.path.split('/').at(-1)!,'application/octet-stream')}>下载文件</button></p>}
    {selected!=='SKILL.md'&&<div className="actions"><button onClick={()=>{setRenaming(true);setPath(selected)}}>重命名</button><button onClick={()=>{if(window.confirm('删除此文件？')){setPkg(p=>({...p,files:p.files.filter(f=>f.path!==selected)}));setSelected('SKILL.md');setRenaming(false);setPath('')}}}>删除文件</button></div>}
    {file?.encoding==='utf8'&&selected.startsWith('scripts/')&&selected.endsWith('.js')&&!selected.endsWith('.browser.js')&&<SkillScriptPreview key={selected} script={packageFileContent(file)}/>}
    {file?.encoding==='utf8'&&principalId&&selected.startsWith('scripts/')&&(/\.(py|cjs)$/.test(selected)||selected.endsWith('.browser.js'))&&<RemoteSkillPreview school={school} key={selected} principalId={principalId} script={packageFileContent(file)} backend={selected.endsWith('.py')?'Python':selected.endsWith('.browser.js')?'无头浏览器':'Node.js'}/>}
   </div></div>
  <div className="package-add"><label className="field">{renaming?'新文件路径':'新文件路径或上传目录'}<input value={path} onChange={e=>setPath(e.target.value)} placeholder="references/guide.md"/></label>
   <button disabled={!path.trim()} onClick={add}>{renaming?'确认重命名':'新建文本文件'}</button>{renaming?<button onClick={()=>{setRenaming(false);setPath('')}}>取消</button>:<><button onClick={()=>upload.current?.click()}>上传文件</button><input hidden type="file" ref={upload} onChange={e=>void loadFile(e.target.files?.[0])}/></>}</div>
  <small className="muted">最多 100 个文件，单文件 10 MB，解压后总计 30 MB。SKILL.md 正文最多 4000 字。</small>
  {!!pkg.versions?.length&&<details><summary>历史版本 · {pkg.versions.length}</summary>{pkg.versions.map(v=><div className="actions" key={v.number}><span>版本 {v.number} · {new Date(v.time).toLocaleString('zh-CN')}</span><button onClick={()=>{if(window.confirm('将此版本恢复到当前草稿？')){setPkg(p=>({...p,slug:v.slug,files:structuredClone(v.files)}));setSelected('SKILL.md');setError('')}}}>恢复到草稿</button></div>)}</details>}
  {error&&<p role="alert" className="notice">{error}</p>}
  <div className="modal-actions"><button onClick={()=>{try{const p=normalized();download(exportSkillPackage(p),p.slug+'.zip','application/zip')}catch(e){setError(e instanceof Error?e.message:'导出失败')}}}>导出 ZIP</button><button onClick={close}>取消</button><button className="primary" disabled={!name.trim()} onClick={save}>保存技能包</button></div>
 </div></div>;
}
