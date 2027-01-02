import {useEffect,useState,useRef,useCallback} from 'react';
import type {Store,User} from './identity';
import {audit,isFull} from './identity';
import {canManageAdminPage} from './admin-roles';
import {ticketsFor,type SupportTicket} from './service-linkage';
import {capture,listSnapshots,planKey,preview,restore,type Snapshot} from './operations-backup';
import {saveTicket} from './operations-data';
import {persistEditorStore} from './local-persistence';
import {deskDetails,deskHandlers,deskSave,deskStatus,deskTickets,useDeskRead,type DeskTicket} from './school-ticket-desk';
import {bar,date,Drawer,Grid,info,tag} from './operations-ui';

export type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;go:(s:string)=>void};
const failure=(e:unknown)=>e instanceof Error?e.message:'操作未完成';
export function useBackupPlan(store:Store,user?:User){
 const latest=useRef(store);latest.current=store;
 useEffect(()=>{
  if(!user||!isFull(user))return;
  let busy=false;
  const tick=async()=>{
   try{
    const time=localStorage.getItem(planKey(user)),now=new Date();
    if(!time||busy||now.toTimeString().slice(0,5)<time)return;
    busy=true;
    const current=latest.current;
    const items=await listSnapshots(current,user);
    if(!items.some(s=>s.kind==='自动'&&new Date(s.time).toDateString()===now.toDateString()))await capture(current,user,'自动');
    sessionStorage.removeItem(planKey(user));
   }catch(e){sessionStorage.setItem(planKey(user),failure(e))}finally{busy=false}
  };
  void tick();const timer=setInterval(tick,60000);
  return()=>clearInterval(timer);
 },[user?.id,user?.access,user?.adminRoleId]);
}
export function Backups({store,user,setStore,notify,go}:Props){
 const [items,set]=useState<Snapshot[]>([]),[plan,P]=useState(()=>isFull(user)?localStorage.getItem(planKey(user))||'':'');
 const [selected,S]=useState<{snap:Snapshot;count:number;total:number;source:Store}>(),[phrase,V]=useState(''),[busy,B]=useState(false),[error,E]=useState(''),[records,R]=useState(false);
 const refresh=()=>listSnapshots(store,user).then(set).catch(e=>E(failure(e)));
 useEffect(()=>{if(!isFull(user))return;void refresh();const id=setInterval(refresh,60000);return()=>clearInterval(id)},[user.id]);
 if(!isFull(user))return <section>本机快照包含跨账号的工单与课程配置，仅完整管理员可操作。</section>;
 async function run(fn:()=>Promise<void>){
  if(busy)return;
  B(true);E('');try{await fn()}catch(e){E(failure(e))}finally{B(false)}
 }
 return <>
 <section>{bar('本机备份',<button className="opr" disabled={busy} onClick={()=>run(async()=>{set(await capture(store,user,'手动'));notify('本机快照已保存')})}>手动备份</button>)}
 <p>仅保存当前浏览器的课程简介、欢迎语、助手名称与介绍、工单及处理记录。保留最近 7 份。账号、模型密钥、文件、积分与服务端数据库不在范围内。</p>
 <div className="oactions" style={{marginTop:18}}>每日自动备份<input type="time" aria-label="每日备份时间" value={plan} onChange={e=>P(e.target.value)}/>
 <button disabled={!plan} onClick={()=>{localStorage.setItem(planKey(user),plan);notify('已保存每日备份时间')}}>保存计划</button>
 <button onClick={()=>{localStorage.removeItem(planKey(user));sessionStorage.removeItem(planKey(user));P('');notify('已暂停自动备份')}}>暂停计划</button></div>
 <p>计划{localStorage.getItem(planKey(user))?'每日 '+localStorage.getItem(planKey(user)):'未启用'} · 按本机时间，在此管理员登录且页面开启时检查，到点后当日补跑。</p>
 {sessionStorage.getItem(planKey(user))&&<p role="alert">自动备份失败 · {sessionStorage.getItem(planKey(user))}</p>}</section>
 <section>{bar('备份快照',<button onClick={()=>R(true)}>恢复记录</button>)}
 {error&&!selected&&<p role="alert">{error}</p>}
 <Grid headers="创建时间 方式 大小 快照编号 操作" rows={items.map(s=>[date(s.time),s.kind,(new Blob([s.payload]).size/1024).toFixed(1)+' KB',s.id.slice(0,8),
 <button className="ol" disabled={busy} onClick={()=>run(async()=>{const result=await preview(store,user,s);V('');S({snap:s,count:result.count,total:result.next.supportTickets.length,source:store})})}>恢复预览</button>])}/></section>
 {import.meta.env.DEV&&<section>{bar('测试工具',<button onClick={()=>go('测试数据重置')}>测试数据重置</button>)}<p>课程重置会删除本机学习数据，以上快照无法还原完整课程。</p></section>}
 {records&&<Drawer title="恢复记录" close={()=>R(false)}><Grid headers="时间 操作人 快照编号" rows={store.audits.filter(a=>a.action.startsWith('本机快照恢复 ')).map(a=>[date(a.time),a.actorId,a.action.split(' ')[1]])}/></Drawer>}
 {selected&&<Drawer title="恢复预览" close={()=>{if(!busy)S(undefined)}}>
 {info([['快照时间',date(selected.snap.time)],['内容校验',tag('通过')],['覆盖课程配置',selected.count+' 门'],['替换全部工单',(store.supportTickets?.length||0)+' → '+selected.total]])}
 <p>仅匹配课程和班级编号均一致的现有课程。快照之后新增的工单会被移除。恢复前自动创建回滚快照，已有审计记录保留。</p>
 <label>输入「确认恢复」继续<input value={phrase} onChange={e=>V(e.target.value)}/></label>
 {error&&<p role="alert">{error}</p>}
 <button className="opr" disabled={busy||phrase!=='确认恢复'} onClick={()=>run(async()=>{
  if(store!==selected.source)throw Error('数据已变化，请重新预览');
  const saved=await restore(store,user,selected.snap,phrase);
  setStore(saved);S(undefined);notify('已恢复本机配置与工单');await refresh();
 })}>执行恢复</button></Drawer>}
 </>;
}

export function TicketEditor({ctx,ticket,trace='',subject='',close,onSaved}:{ctx:Props;ticket?:SupportTicket;trace?:string;subject?:string;close:()=>void;onSaved?:()=>void}){
 const {store,user,setStore,notify}=ctx;
 const [title,T]=useState(ticket?.subject||subject),[message,M]=useState(''),[handler,H]=useState(ticket?.handlerId||user.id),[priority,P]=useState(ticket?.priority||'普通'),[err,E]=useState('');
 const [busy,B]=useState(false),lock=useRef(false),remote=!!store.school;
 const protectedTicket=ticket as DeskTicket|undefined;
 const details=useCallback((id:string,s:AbortSignal)=>deskDetails(id,protectedTicket!,s),[protectedTicket]);
 const log=useDeskRead(store,!!ticket,details),staff=useDeskRead(store,true,deskHandlers);
 const handlers=remote?staff?.data??[]:store.users.filter(u=>canManageAdminPage(store,u,'人工受理台'));
 async function commit(status:SupportTicket['status']){
  if(remote){
   if(lock.current)return;
   lock.current=true;B(true);E('');
   try{await deskSave(store,protectedTicket,title,message,priority,handler,trace,status);notify('工单已保存');onSaved?.();close()}
   catch(e){E(failure(e))}finally{lock.current=false;B(false)}
   return;
  }
  const next=saveTicket(store,user,ticket,title,message,priority,handler,trace,status);
  if(next===store){E('未保存，请检查权限、工单状态和指派人');return}
  try{persistEditorStore(next,store);setStore(next);close();notify('工单已保存')}catch(e){E(failure(e))}
 }
 const button=(label:string,next:SupportTicket['status'])=><button className="opr" disabled={busy||!message.trim()||!title.trim()||remote&&(!handlers.some(h=>h.id===handler)||!!ticket&&!log?.data)} onClick={()=>commit(next)}>{label}</button>;
 return <Drawer title={ticket?'服务申请详情':'新建工单'} close={()=>{if(!lock.current)close()}}>
 {ticket?<><h3>{ticket.subject}</h3><p>{ticket.description}</p>{info([['工单编号',ticket.id],['状态',tag(ticket.status)],['申请人',ticket.ownerId],['关联课程',store.courses.find(c=>c.id===ticket.courseId)?.name||'—']])}
 {remote&&(!log?.data?<p role="status">{log?.error||'正在读取处理记录…'}</p>:log.data.map(e=><div key={e.revision} className="noticebox"><small>{date(e.createdAt)} · {e.actorId} · {deskStatus(e.state)}{e.dispatch&&' · '+e.dispatch.priority+' · 指派 '+e.dispatch.handlerId}</small><p>{e.note}</p></div>))}
 {!remote&&ticket.updates.map((u,i)=><div key={i} className="noticebox"><small>{date(u.time)} · {u.actorId} · {u.status}</small><p>{u.message}</p></div>)}</>:
 <label>工单主题<input maxLength={100} value={title} onChange={e=>T(e.target.value)}/></label>}
 {(ticket?.trace||trace)&&<p>关联编号 · {ticket?.trace||trace}</p>}
 <label>指派给<select value={handler} onChange={e=>H(e.target.value)}>{!handlers.some(h=>h.id===handler)&&<option value={handler}>请重新指派</option>}{handlers.map(h=><option key={h.id} value={h.id}>{h.name} · {h.id}</option>)}</select></label>
 <label>优先级<select value={priority} onChange={e=>P(e.target.value)}>{['紧急','普通','低'].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>{ticket?'处理说明':'问题描述'}<textarea maxLength={2000} value={message} onChange={e=>M(e.target.value)}/></label>
 {staff?.error&&<p role="alert">{staff.error}</p>}{err&&<p role="alert">{err}</p>}
 <div className="oactions">{remote&&protectedTicket?.withdrawn?<p>申请人已撤回，不能继续处理。</p>:!ticket?button('提交工单','待受理'):ticket.status==='待受理'?button('受理','处理中'):ticket.status==='处理中'?<>{button('回复','处理中')}{button('标记已解决','已解决')}</>:<>{ticket.status==='已解决'&&button('关闭工单','已关闭')}{button('重新打开','处理中')}</>}</div>
 </Drawer>;
}
export function Tickets(ctx:Props){
 const {store,user}=ctx,[q,Q]=useState(''),[status,F]=useState('全部'),[edit,E]=useState<SupportTicket|null>();
 const [revision,refresh]=useState(0),remote=!!store.school,board=useDeskRead(store,true,deskTickets,revision);
 const name=(id?:string)=>store.users.find(u=>u.id===id)?.name||id||'待分配';
 const rows=(remote?board?.data??[]:ticketsFor(store,user)).filter(t=>(status==='全部'||status===t.status)&&[t.subject,t.id,t.trace,name(t.handlerId),name(t.ownerId)].join(' ').includes(q.trim()));
 return <section>{bar('服务工单',<button className="opr" onClick={()=>E(null)}>新建工单</button>)}<p>{remote?'本校服务申请与运维工单，提交和处理结果可跨设备查看。':'当前浏览器内的师生服务申请及运维工单。跨设备工单服务未接入。'}</p>{remote&&<><button onClick={()=>refresh(n=>n+1)}>刷新工单</button>{!board?.data&&<p role="status">{board?.error||'正在读取学校工单…'}</p>}</>}
 <div className="oactions" style={{marginTop:12}}><input placeholder="搜索标题、追踪编号、负责人" value={q} onChange={e=>Q(e.target.value)}/>
 <select aria-label="申请状态" value={status} onChange={e=>F(e.target.value)}>{['全部','待受理','处理中','已解决','已关闭'].map(x=><option key={x}>{x}</option>)}</select></div>
 {(!remote||!!board?.data)&&<Grid key={q+status} headers="工单主题 状态 申请人 优先级 负责人 提交时间 操作" rows={rows.map(t=>[<b>{t.subject}<small>{t.trace||t.kind}</small></b>,tag(t.status),name(t.ownerId),t.priority||'—',name(t.handlerId),date(t.createdAt),<button className="ol" onClick={()=>E(t)}>查看详情</button>])}/> }
 {edit!==undefined&&<TicketEditor ctx={ctx} ticket={edit||undefined} close={()=>{E(undefined);refresh(n=>n+1)}}/>}</section>;
}
