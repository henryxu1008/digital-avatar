import {useEffect,useRef,useState} from 'react';
import {get,update} from 'idb-keyval';
import {teachingDrafts as db} from './draft-store.ts';
import {Coins} from 'lucide-react';
import {z} from 'zod';
import {interventionsSchema,type Interventions,type Me,type TeachingCourse} from '../../shared/teaching-api.ts';
import {requestBody} from '../../shared/request-limits.mjs';
import {schoolFetch,schoolSession} from '../school-session.ts';
import {actorKey,errorMessage,interventionsPath,request,TeachingError} from './client.ts';
import './campus-credit.css';

const path='/api/account-credits';
const amountSchema=z.number().positive().max(1000000).refine(n=>Math.round(n*10000)/10000===n);
const receipt=z.strictObject({
 id:z.uuid(),ids:z.array(z.string().min(1).max(128)).min(1).max(1000),amount:amountSchema,rosterVersion:z.int().positive(),
});
type Receipt=z.infer<typeof receipt>;
type Props={me:Me;course:TeachingCourse};

async function credits(signal:AbortSignal,body?:object){
 const res=await schoolFetch(path,{
  signal,cache:'no-store',redirect:'error',
  ...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:requestBody(path,body)}),
 });
 const data=await res.json().catch(()=>null);
 if(!res.ok)throw new TeachingError(res.status,typeof data?.error==='string'?data.error:'账户服务暂时不可用。');
 return data;
}

function CreditDialog({me,course,close}:Props&{close:()=>void}){
 const scope=location.origin+path+'/'+actorKey(me)+'/'+course.id;
 const dialog=useRef<HTMLDialogElement>(null);
 const [source,setSource]=useState<{students:Interventions['students'];balance:number}>();
 const [ids,setIds]=useState<string[]>([]);
 const [value,setValue]=useState('');
 const [review,setReview]=useState(false);
 const [pending,setPending]=useState<Receipt>();
 const [retry,setRetry]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [done,setDone]=useState('');
 useEffect(()=>{
  dialog.current!.showModal();
  const controller=new AbortController();
  const signal=schoolSession!.guardRead(AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]));
  Promise.all([request(interventionsPath(course.id),interventionsSchema,me,signal),credits(signal),get(scope,db)])
   .then(([catalog,wallet,saved])=>{
    signal.throwIfAborted();
    if(wallet?.accountId!==me.userId||!Number.isFinite(wallet.balance)||wallet.balance<0)throw Error();
    if(saved)setPending(receipt.parse(saved));
    setSource({students:catalog.students,balance:wallet.balance});
   }).catch(error=>{if(!controller.signal.aborted)setMessage(errorMessage(error))});
  return ()=>controller.abort();
 },[scope]);
 const amount=pending?.amount??Number(value),selected=pending?.ids??ids;
 const total=Math.round(amount*10000)*selected.length/10000;
 const current=source?.students.filter(s=>selected.includes(s.id))??[];
 const stale=pending&&(pending.rosterVersion!==course.rosterVersion||current.length!==selected.length);
 const valid=!!source&&amountSchema.safeParse(amount).success&&ids.length>0&&ids.length<=1000&&total<=source.balance;
 async function submit(check:boolean){
  if(busy||!schoolSession?.active||(!pending&&!valid)||(pending&&!check&&(!retry||stale)))return;
  const next=pending??{id:crypto.randomUUID(),rosterVersion:course.rosterVersion,ids,amount};
  setBusy(true);setMessage('');setRetry(false);
  let sent=false;
  const clear=()=>update<Receipt|null>(scope,old=>old?.id===next.id?null:old??null,db);
  try{
   // Persist before dispatch. Two tabs cannot replace one another's uncertain debit.
   await update<Receipt>(scope,old=>{
    if(old?.id!==pending?.id)throw new TeachingError(409,'另一页面已更新发放记录，请重新打开核对。');
    return next;
   },db);
   setPending(next);
   sent=true;
   const signal=AbortSignal.timeout(20000);
   const reply=await credits(check?schoolSession.guardRead(signal):signal,{
    action:check?'transfer-status':'transfer',actorId:me.userId,courseId:course.id,...next,
   });
   if(reply?.id!==next.id||reply.count!==next.ids.length||
    typeof (check?reply.confirmed:reply.applied)!=='boolean')throw Error();
   if(check&&!reply.confirmed){
    if(stale){
     await clear();
     setDone('未查到回执，名单已更新。请关闭后重新核对名单。');
    }else{
     setRetry(true);
     setMessage('尚未查到回执。可按原编号重试，已入账的发放不会重复扣款。');
    }
    return;
   }
   await clear();
   setDone('课程积分发放已确认。');
  }catch(error){
   if(sent&&!check&&!pending&&error instanceof TeachingError&&[400,402,403,409].includes(error.status)){
    await clear().catch(()=>undefined);
    setDone(error.message);
   }else setMessage(!sent&&!(error instanceof TeachingError)?'无法保存发放记录，已暂停发送。':errorMessage(error));
  }finally{setBusy(false)}
 }
 return <dialog className="rt-panel rt-credits" ref={dialog} aria-label="课程积分发放" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <div className="rt-row rt-end"><h2>课程积分发放</h2><button disabled={busy} onClick={close}>关闭</button></div>
  <p>{course.name} · {course.className} · {me.name}（{me.userId}）</p>
  {done&&<><p role="status">{done}</p>{pending&&<small>发放编号 {pending.id}</small>}</>}
  {!source&&!message&&<p>正在核对名单和余额…</p>}
  {source&&!done&&(review||pending?<div>
   {!stale&&<><strong>共 {selected.length} 人，每人 {amount} 积分，合计扣除 {total} 积分</strong>
    <p className="rt-credit-list">{current.map(s=>s.name+'（'+s.id+'）').join('、')}</p></>}
   {pending?<><small>发放编号 {pending.id}</small>
    <div className="rt-row"><button disabled={busy} onClick={()=>submit(true)}>核对回执</button>
     {retry&&!stale&&<button className="rt-primary" disabled={busy} onClick={()=>submit(false)}>按原编号重试</button>}</div></>:
    <div className="rt-row"><button disabled={busy} onClick={()=>setReview(false)}>返回修改</button>
     <button className="rt-primary" disabled={busy} onClick={()=>submit(false)}>确认发放</button></div>}
  </div>:<>
   <fieldset className="rt-credit-list"><legend>选择本班学生</legend>
    {!source.students.length&&<p>暂无可发放的学生。</p>}
    {source.students.map(s=><label key={s.id}><input type="checkbox" checked={ids.includes(s.id)}
     onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>{s.name} · {s.id}</label>)}
   </fieldset>
   <label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" value={value} onChange={e=>setValue(e.target.value)}/></label>
   <p>当前余额 {source.balance} 积分，已选 {ids.length} 人</p>
   {total>source.balance&&<p role="alert">账户积分不足。</p>}
   <button className="rt-primary" disabled={!valid} onClick={()=>setReview(true)}>核对发放</button>
  </>)}
  {message&&<p role="alert">{message}</p>}
 </dialog>;
}

export default function CampusCredit({me,course}:Props){
 const [open,setOpen]=useState(false);
 if(!schoolSession?.active||me.role!=='教师端'||course.phase!=='进行中'||course.rosterVersion<1||
  !me.courses.some(c=>c.id===course.id&&c.rosterVersion===course.rosterVersion&&c.phase===course.phase))return null;
 return <>
  <button aria-haspopup="dialog" onClick={()=>setOpen(true)}><Coins/>课程积分发放</button>
  {open&&<CreditDialog key={actorKey(me)+'/'+course.id+'/'+course.rosterVersion} me={me} course={course} close={()=>setOpen(false)}/>}
 </>;
}
