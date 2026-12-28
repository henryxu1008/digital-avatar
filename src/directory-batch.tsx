import {useEffect,useRef,useState,type ReactNode} from 'react';
import {isFull,type Store,type User} from './identity';
import {StoreConflict} from './history-storage';
import {translate} from './i18n';
import {OrgField} from './directory-manager-fields';
import {loadUserBatch,saveUserBatch,submitUserBatch,userBatchLimit,type BatchAction,type BatchMember,type UserBatch} from './directory-batch-service';

type Props={
 store:Store;user:User;rows:(BatchMember&{row:User})[];
 children:(checkbox:(id:string)=>ReactNode)=>ReactNode;
};
export function DirectoryBatch(props:Props){
 if(!isFull(props.user))return <>{props.children(()=>null)}</>;
 return <Selection key={props.user.id} {...props}/>;
}
function Selection({store,user,rows,children}:Props){
 const [draft,setDraft]=useState<UserBatch>(),[busy,setBusy]=useState(true);
 const [error,setError]=useState(''),[message,setMessage]=useState(''),[org,setOrg]=useState('');
 const lock=useRef(false);
 const selected=new Map(draft?.members.map(m=>[m.id,m]));
 const eligible=new Map(rows.filter(({row})=>row.role==='学生端'||row.role==='教师端').map(({id,tag})=>[id,{id,tag}]));
 const all=eligible.size>0&&[...eligible.keys()].every(id=>selected.has(id));

 function failure(error:unknown){
  setError(error instanceof StoreConflict?translate('目录或批量选择已变化，请重新载入并核对。'):translate('批量操作未确认，请重新载入选择并核对记录。'));
 }
 async function run(action:()=>Promise<void>){
  if(lock.current)return;
  lock.current=true;setBusy(true);setMessage('');setError('');
  try{await action()}catch(e){failure(e)}
  finally{setBusy(false);lock.current=false}
 }
 function restore(saved?:UserBatch){
  setDraft(saved);setOrg(saved?.target?.id??'');
  if(saved)setMessage(translate('已恢复上次批量选择，请核对后再提交。'));
 }
 useEffect(()=>{
  let active=true;
  void loadUserBatch(store).then(saved=>{if(active)restore(saved)},err=>{if(active)failure(err)})
   .finally(()=>{if(active)setBusy(false)});
  return ()=>{active=false};
 },[]);

 function save(members:BatchMember[],action?:BatchAction){
  if(members.length>userBatchLimit){setError(translate('每批最多选择 500 个账号。'));return}
  void run(async()=>{
   const saved=await saveUserBatch(store,draft,members,action,org);
   setDraft(saved);
   if(!saved)setOrg('');
  });
 }
 function toggle(ids:string[],remove:boolean){
  const next=new Map(selected);
  for(const id of ids){
   if(remove)next.delete(id);
   else if(!next.has(id)&&eligible.has(id))next.set(id,eligible.get(id)!);
  }
  save([...next.values()]);
 }
 function apply(){
  if(!draft?.action)return;
  void run(async()=>{
   const result=await submitUserBatch(store,draft);
   setMessage(result.replayed?translate('本批次已完成，无需重复提交。'):translate('已更新账号数')+' '+result.count);
   setDraft(undefined);setOrg('');
  });
 }
 return <>
  <section aria-label="批量管理用户">
   <div className="actions">
    <strong>跨页已选</strong><span>{selected.size} / {userBatchLimit}</span>
    <button type="button" disabled={busy||!eligible.size||!!draft?.action} onClick={()=>toggle([...eligible.keys()],all)}>
     {all?'取消本页':'选择本页'}
    </button>
    <button type="button" disabled={busy||!selected.size} onClick={()=>save([])}>清空选择</button>
    <button type="button" disabled={busy} onClick={()=>void run(async()=>restore(await loadUserBatch(store)))}>重新载入选择</button>
   </div>
   {draft&&<details><summary>查看已选账号</summary>
    <p style={{overflowWrap:'anywhere'}}>{draft.members.map(m=>m.id).join('、')}</p>
   </details>}
   {draft&&(!draft.action?<div className="actions">
    <button type="button" disabled={busy} onClick={()=>save(draft.members,'enable')}>批量启用</button>
    <button type="button" disabled={busy} onClick={()=>save(draft.members,'disable')}>批量停用</button>
    <OrgField store={store} user={user} label="目标组织编号" value={org} onChange={setOrg}/>
    <button type="button" disabled={busy||!org.trim()} onClick={()=>save(draft.members,'transfer')}>批量转入组织</button>
   </div>:<div className="actions">
    <strong>{draft.action==='enable'?'批量启用':draft.action==='disable'?'批量停用':'批量转入组织'}</strong>
    <span>{selected.size}</span>
    {draft.target&&<span>{draft.target.name} · {draft.target.id}</span>}
    <button type="button" className="primary" disabled={busy} onClick={apply}>确认批量操作</button>
    <button type="button" disabled={busy} onClick={()=>save(draft.members)}>返回调整</button>
   </div>)}
   {error?<p role="alert">{error}</p>:message&&<p role="status">{message}</p>}
  </section>
  {children(id=>eligible.has(id)?<input type="checkbox" aria-label={translate('批量选择账号')+' '+id}
    checked={selected.has(id)} disabled={busy||!!draft?.action} onChange={e=>toggle([id],!e.target.checked)}/>:null)}
 </>;
}
