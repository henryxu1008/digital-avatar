import {Fragment,useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {translate as tr} from './i18n';
import {personalityFields} from './personality-fields';
import {inspectLocalInventory} from './local-inventory';
import {downloadStudioFile} from './studio-download';
import './avatar-transfer.css';

type Result=Awaited<ReturnType<typeof inspectLocalInventory>>;

export default function AvatarTransferPanel({store,user,close}:{store:Store;user:User;close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [scan,setScan]=useState<{store:Store;result?:Result}>();
 const [selection,select]=useState<number>();
 const [confirmed,confirm]=useState(false),[saving,setSaving]=useState(false);
 const [error,setError]=useState(false);
 const result=scan?.store===store?scan.result:undefined;
 const selected=result?.avatars.find(row=>row.id===selection);
 const fields=selected?.fields;
 useEffect(()=>{dialog.current?.showModal()},[]);
 useEffect(()=>{
  let current=true;
  select(undefined);confirm(false);setError(false);
  void inspectLocalInventory(store,user).then(result=>{
   if(current)setScan({store,result});
  },()=>{if(current)setScan({store})});
  return ()=>{current=false};
 },[store,user.id,user.role]);
 async function download(){
  if(!result||!selected?.fields||!confirmed||saving)return;
  setSaving(true);
  try{
   const file=await result.exportOne(selected.id);
   if(!dialog.current?.open)return;
   downloadStudioFile(new Blob([JSON.stringify(file)],{type:'application/json'}),'avatar-private.json');
   close();
  }catch{setError(true);confirm(false)}
  finally{setSaving(false)}
 }
 return <dialog ref={dialog} aria-labelledby="avatar-transfer-title" className="avatar-transfer" onCancel={e=>{e.preventDefault();close()}}>
  <header>
   <h2 id="avatar-transfer-title">迁移分身文本</h2>
   <button type="button" onClick={close}>关闭</button>
  </header>
  {error||scan?.store===store&&!result?<p role="alert">本机资料已变化或无法读取。请关闭后重新核对。</p>
   :!result?<p role="status">正在清点本机资料…</p>:<>
   <p>只导出你选中的名称、简介和人格文本。文件含私人内容，请妥善保管，在校园工作台确认后导入。</p>
   <details>
    <summary>本机资料清单</summary>
    <p className="muted">{result.origin} · {tr('项目版本')} {result.sequence}</p>
    <p>统计范围限本机当前账号。检查知识库原件和技能包当前文件，不含其他设备与历史版本。</p>
    <dl>
     <dt>本人分身</dt><dd>{result.counts.avatars}</dd>
     <dt>文本待核对</dt><dd>{result.counts.unresolved}</dd>
     <dt>知识条目</dt><dd>{result.counts.entries}</dd>
     <dt>创建者不明的知识条目</dt><dd>{result.counts.unknownCreator}</dd>
     <dt>他人创建的知识条目</dt><dd>{result.counts.otherCreator}</dd>
     <dt>来源授权待核对</dt><dd>{result.counts.pending}</dd>
     <dt>示例知识条目</dt><dd>{result.counts.examples}</dd>
     <dt>技能</dt><dd>{result.counts.skills}</dd>
     <dt>示例技能</dt><dd>{result.counts.demoSkills}</dd>
     <dt>文件引用</dt><dd>{result.counts.files}</dd>
     <dt>文件缺失、为空或无法核对</dt><dd>{result.counts.unavailable}</dd>
     <dt>笔记</dt><dd>{result.counts.notes}</dd>
     <dt>学习产物</dt><dd>{result.counts.artifacts}</dd>
     <dt>Studio 任务</dt><dd>{result.counts.tasks}</dd>
     <dt>Studio 示例任务</dt><dd>{result.counts.demoTasks}</dd>
     <dt>本机实训订单</dt><dd>{result.counts.orders}</dd>
     <dt>本机积分流水</dt><dd>{result.ledger}</dd>
     <dt>本机用量记录</dt><dd>{result.tokens}</dd>
    </dl>
    <p className="muted">本机账号、权限、订单、余额和成绩不随文件迁移。</p>
   </details>
   <label>选择本机分身
    <select disabled={saving} value={selection??''} onChange={e=>{select(Number(e.target.value)||undefined);confirm(false)}}>
     <option value="">请选择分身</option>
     {result.avatars.map(row=><option key={row.id} value={row.id} disabled={!row.fields}>{row.fields?.name||tr('文本待核对')} · {row.id}</option>)}
    </select>
   </label>
   {fields&&<>
    <dl className="avatar-transfer-preview">
     <dt>分身名称</dt><dd>{fields.name}</dd>
     <dt>分身简介</dt><dd>{fields.intro||'—'}</dd>
     {personalityFields.map(({key,label})=><Fragment key={key}><dt>{tr(label)}</dt><dd>{fields[key]||'—'}</dd></Fragment>)}
    </dl>
    <p><strong>不随文本迁移</strong>　{selected.omitted.map(tr).join(' / ')}</p>
    <label className="avatar-transfer-confirm">
     <input type="checkbox" disabled={saving} checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
     我已核对文本归属和内容，确认可以导出。
    </label>
   </>}
   <footer>
    <button type="button" className="primary" disabled={!fields||!confirmed||saving} onClick={()=>void download()}>下载私人文本</button>
   </footer>
  </>}
 </dialog>;
}
