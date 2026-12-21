import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {createRoom,discussionInviteStudents,updateOwnedDiscussion} from './discussion-rooms';
import type {RoomView} from './discussion-rooms';
import {classesFor} from './identity';
import {marketEntries} from './market-conversations';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {contentBlocked} from './content-safety';

export function TeacherDiscussionCreate({store,user,platform,setStore,onClose,onCreated,onExisting,onBeforeCreate,room}:{store:Store;user:User;platform:DiscoverAgent[];setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void;onCreated:(id:string)=>void;onExisting:()=>void;onBeforeCreate:()=>boolean;room?:RoomView}){
 const initialStudents=room?.studentIds.filter(id=>id!==user.id)||[],initialProducts=room?.productKeys||[];
 const [name,setName]=useState(room?.name||''),[studentQuery,setStudentQuery]=useState(''),[productQuery,setProductQuery]=useState('');
 const [students,setStudents]=useState<string[]>(initialStudents),[products,setProducts]=useState<string[]>(initialProducts),[tab,setTab]=useState<'students'|'products'>('students'),[error,setError]=useState(''),[selectedOnly,setSelectedOnly]=useState(false),[category,setCategory]=useState('全部');
 const [classId,setClassId]=useState(''),[limit,setLimit]=useState(50);
 const dirty=name!==(room?.name||'')||students.join('|')!==initialStudents.join('|')||products.join('|')!==initialProducts.join('|');
 function discard(action:()=>void){if(!dirty||window.confirm('尚有未保存的修改，确定放弃吗？'))action()}
 const dialog=useDialogKeyboard(true,()=>discard(onClose));
 const people=discussionInviteStudents(store,user,room?.courseId);
 const entries=marketEntries(store,platform);
 const peopleIds=new Set(people.map(p=>p.id));
 const classes=user.role==='学生端'&&room?.courseId===undefined?store.classes.filter(c=>c.studentIds.some(id=>peopleIds.has(id))):classesFor(store,user);
 const memberClasses=new Map<string,string[]>();for(const c of classes)for(const id of c.studentIds)memberClasses.set(id,[...(memberClasses.get(id)||[]),c.name]);
 const classNames=(id:string)=>(memberClasses.get(id)||[]).join('、'),blockedName=!!name.trim()&&contentBlocked(store,name,'对话输入');
 const categories=[...new Set(entries.map(p=>p.products[0]?.policy?.category||'未分类'))];
 const classMembers=new Set(classes.find(c=>c.id===classId)?.studentIds||[]),selectedStudents=new Set(students),selectedProducts=new Set(products);
 const visiblePeople=people.filter(x=>(!selectedOnly||selectedStudents.has(x.id))&&(selectedOnly||!classId||classMembers.has(x.id))&&[x.name,x.id,x.studentNumber||'',classNames(x.id)].join(' ').toLowerCase().includes(studentQuery.trim().toLowerCase()));
 const visibleProducts=entries.filter(x=>(!selectedOnly||selectedProducts.has(x.key))&&(category==='全部'||(x.products[0]?.policy?.category||'未分类')===category)&&[x.name,x.intro,x.providerName||'',x.products[0]?.policy?.category||''].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const unavailableProducts=products.filter(k=>!entries.some(p=>p.key===k)),unavailableStudents=students.filter(k=>!people.some(p=>p.id===k));
 function toggle(list:string[],id:string,set:(v:string[])=>void,max:number){setError('');if(list.includes(id))set(list.filter(x=>x!==id));else if(list.length<max)set([...list,id]);else setError('已达到可选数量上限。')}
 function submit(){
  if(!name.trim()||blockedName||!room&&!students.length||unavailableProducts.length||unavailableStudents.length)return;
  if(room){const next=updateOwnedDiscussion(store,user,platform,room.id,{name,studentIds:students,productKeys:products});if(next===store){setError('保存失败，请检查当前授权和服务状态。');return}setStore(next);onCreated(room.id);return}
  const result=createRoom(store,user,platform,{name,studentIds:students,agentIds:[],productKeys:products});
  if(!result.id){setError('创建失败，请检查学生授权和服务发布状态。');return}
  if(!onBeforeCreate())return;
  setStore(result.store);onCreated(result.id);
 }
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)discard(onClose)}}><div className="conversation-dialog teacher-discussion-dialog" role="dialog" aria-modal="true" aria-labelledby="teacher-discussion-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><h2 id="teacher-discussion-title">{room?'管理小组讨论':'创建小组讨论'}</h2><p>{room?'新增成员可查看已有讨论记录，移除成员后将失去访问权限。':user.role==='学生端'?'可邀请平台内其他启用的学生，支持跨班级。新成员可查看已有讨论记录。':'邀请授权班级学生，可选加入资源广场已发布的智能服务。'}</p></div><button type="button" onClick={()=>discard(onClose)} aria-label="关闭小组设置">×</button></div>
  <label className="teacher-discussion-name">讨论名称<input data-dialog-initial-focus maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="例如：第一章案例讨论"/></label>
  {blockedName&&<p role="alert">讨论名称未通过内容安全规则，请修改。</p>}
  {(!!unavailableProducts.length||!!unavailableStudents.length)&&<div role="alert" className="discussion-filter-hint"><span>部分已选项目已不可用，请移除后保存。 </span>{!!unavailableStudents.length&&tab!=='students'&&<button type="button" onClick={()=>{setTab('students');setSelectedOnly(false);setStudentQuery('');setClassId('');setLimit(50)}}>查看学生</button>} {!!unavailableProducts.length&&tab!=='products'&&<button type="button" onClick={()=>{setTab('products');setSelectedOnly(false);setProductQuery('');setCategory('全部');setLimit(50)}}>查看智能服务</button>}</div>}
  <div className="conversation-filter" role="tablist" aria-label="选择讨论成员"><button type="button" role="tab" aria-selected={tab==='students'} className={tab==='students'?'selected':''} onClick={()=>{setTab('students');setSelectedOnly(false);setLimit(50)}}>学生 · {students.length}</button><button type="button" role="tab" aria-selected={tab==='products'} className={tab==='products'?'selected':''} onClick={()=>{setTab('products');setSelectedOnly(false);setLimit(50)}}>智能服务 · {products.length}</button></div>
  <div className="discussion-picker-tools"><label><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setLimit(50);if(e.target.checked){setStudentQuery('');setProductQuery('');setCategory('全部')}}}/> 仅显示已选</label>{tab==='products'&&<select aria-label="筛选讨论服务分类" value={category} onChange={e=>{setCategory(e.target.value);setLimit(50)}}><option>全部</option>{categories.map(c=><option key={c}>{c}</option>)}</select>}</div>
  {tab==='students'?<><div className="discussion-student-filters"><label>班级<select aria-label="筛选讨论班级" value={classId} disabled={selectedOnly} onChange={e=>{setClassId(e.target.value);setStudentQuery('');setLimit(50)}}><option value="">{user.role==='学生端'?'全部班级':'全部授权班级'}</option>{classes.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select></label><label>搜索学生<input type="search" aria-label="搜索讨论学生" placeholder="姓名、学号、账号或班级" value={studentQuery} onChange={e=>{setStudentQuery(e.target.value);setLimit(50)}}/></label></div><p className="discussion-filter-hint">{selectedOnly?'显示所有班级中已选的学生。':`找到 ${visiblePeople.length} 位学生，切换班级或搜索时保留已选名单。`}</p><div className="conversation-picker-list">{visiblePeople.slice(0,limit).map(p=><label className={'conversation-option '+(students.includes(p.id)?'selected':'')} key={p.id}><input type="checkbox" checked={students.includes(p.id)} onChange={()=>toggle(students,p.id,setStudents,99)}/><span className="conversation-option-copy"><b>{p.name}</b><small>{p.id}{p.studentNumber?' · '+p.studentNumber:''} · {classNames(p.id)||'未分配班级'}</small></span></label>)}{visiblePeople.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>显示更多学生（剩余 {visiblePeople.length-limit} 位）</button>}{unavailableStudents.map(id=><button type="button" key={id} onClick={()=>toggle(students,id,setStudents,99)}>移除失去授权的学生 {id}</button>)}{!visiblePeople.length&&<p className="conversation-picker-empty">{studentQuery||selectedOnly?'没有匹配的学生。':classId?'该班级暂无可选学生。':user.role==='学生端'?'暂无可邀请的学生，请检查平台学生账号状态。':'暂无授权学生，请先在班级管理中维护学生名单。'}</p>}</div></>:
  <><input type="search" aria-label="搜索讨论智能服务" placeholder="搜索智能服务名称、分类或提供者" value={productQuery} onChange={e=>{setProductQuery(e.target.value);setLimit(50)}}/><div className="conversation-picker-list">{visibleProducts.slice(0,limit).map(p=><label className={'conversation-option '+(products.includes(p.key)?'selected':'')} key={p.key}><input type="checkbox" checked={products.includes(p.key)} onChange={()=>toggle(products,p.key,setProducts,30)}/><span className="conversation-option-copy"><b>{p.name}</b><small>{p.products[0]?.policy?.category||'智能服务'} · {p.providerName||p.kind}</small></span></label>)}{visibleProducts.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>显示更多服务（剩余 {visibleProducts.length-limit} 项）</button>}{!visibleProducts.length&&<p className="conversation-picker-empty">{productQuery?'没有匹配的智能服务。':'暂无已发布的智能服务。'}</p>}</div><p>分身回答对小组可见，调用时由发送者按规则支付积分。</p></>}
  {tab==='products'&&unavailableProducts.map(id=><button type="button" key={id} onClick={()=>toggle(products,id,setProducts,30)}>移除已下架智能服务 {id}</button>)}
  {error&&<p role="alert">{error}</p>}
  <div className="conversation-dialog-actions"><span>已选 {students.length} / 99 位学生 · {products.length} 个智能服务</span>{!room&&user.role==='教师端'&&<button type="button" onClick={()=>discard(onExisting)}>已有小组</button>}<button type="button" onClick={()=>discard(onClose)}>取消</button><button type="button" className="primary" disabled={!name.trim()||blockedName||!room&&!students.length||!!unavailableProducts.length||!!unavailableStudents.length||!!room&&!dirty} onClick={submit}>{room?'保存修改':user.role==='学生端'?'创建小组':'创建讨论'}</button></div>
 </div></div>;
}
