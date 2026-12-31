import {translate} from './i18n';
import {useProductPicker} from './product-pages';
import {enabledServiceCategories} from './service-policy';
import {useState} from 'react';
import {checkDiscussionSelection,useDiscussionPeers} from './discussion-peers';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {createRoom,discussionInviteStudents,updateOwnedDiscussion} from './discussion-rooms';
import type {RoomView} from './discussion-rooms';
import {classesFor} from './identity';
import {saveSchoolGroup,projectSchoolRooms,schoolHistory} from './school-conversations';
import {marketEntries} from './market-conversations';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {contentBlocked} from './content-safety';
import {ProfilePhoto} from './profile-photo-field';

export function TeacherDiscussionCreate({store,user,platform,setStore,onClose,onCreated,onExisting,onBeforeCreate,room}:{store:Store;user:User;platform:DiscoverAgent[];setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void;onCreated:(id:string)=>void;onExisting:()=>void;onBeforeCreate:()=>boolean;room?:RoomView}){
 const [opened]=useState(()=>room?store.schoolRooms?.find(r=>r.conversationId===room.id):undefined);
 const initialStudents=room?.studentIds.filter(id=>id!==user.id)||[],initialProducts=room?.productKeys||[];
 const [name,setName]=useState(room?.name||''),[studentQuery,setStudentQuery]=useState(''),[productQuery,setProductQuery]=useState('');
 const [students,setStudents]=useState<string[]>(initialStudents),[products,setProducts]=useState<string[]>(initialProducts),[tab,setTab]=useState<'students'|'products'>('students'),[error,setError]=useState(''),[selectedOnly,setSelectedOnly]=useState(false),[category,setCategory]=useState('全部');
 const [classId,setClassId]=useState(''),[limit,setLimit]=useState(50);
 const dirty=name!==(room?.name||'')||students.join('|')!==initialStudents.join('|')||products.join('|')!==initialProducts.join('|');
 const [saving,setSaving]=useState(false);
 function discard(action:()=>void){if(!saving&&(!dirty||window.confirm('尚有未保存的修改，确定放弃吗？')))action()}
 const dialog=useDialogKeyboard(true,()=>discard(onClose));
 const peers=useDiscussionPeers(store,user,room?.courseId,{term:studentQuery,section:classId,selected:students,only:selectedOnly});
 const people=peers?peers.page?.selected??[]:discussionInviteStudents(store,user,room?.courseId);
 const catalog=useProductPicker(store,products,productQuery,category);
 const entries=store.school?[]:marketEntries(store,platform);
 const peopleIds=new Set(people.map(p=>p.id));
 const localClasses=user.role==='学生端'&&room?.courseId===undefined?
  store.classes.filter(c=>c.studentIds.some(id=>peopleIds.has(id))):classesFor(store,user);
 const classes=peers?[...new Map([...store.classes,...(peers.page?.sections??[])].map(c=>[c.id,c])).values()]:localClasses;
 const memberClasses=new Map<string,string[]>();for(const c of localClasses)for(const id of c.studentIds)memberClasses.set(id,[...(memberClasses.get(id)||[]),c.name]);
 const classNames=(id:string)=>peers?.page?.names.get(id)??(memberClasses.get(id)||[]).join('、'),blockedName=!!name.trim()&&contentBlocked(store,name,'对话输入');
 const categories=[...new Set([...(catalog.meta?enabledServiceCategories(store):[]),...entries.map(p=>p.products[0]?.policy?.category||'未分类')])];
 const classMembers=new Set(localClasses.find(c=>c.id===classId)?.studentIds||[]),selectedStudents=new Set(students),selectedProducts=new Set(products);
 const pickedPeople=students.map(id=>{const person=people.find(p=>p.id===id);return {id,name:person?.name||id,photo:person?.profilePhoto,detail:person?[person.studentNumber,classNames(id)].filter(Boolean).join(' · ')||id:'账号当前不可用',available:!!person}});
 const pickedServices=products.map(key=>{const service=entries.find(p=>p.key===key);return {key,name:service?.name||key,image:service?.image,detail:service?[service.products[0]?.policy?.category||'智能服务',service.providerName||service.kind].join(' · '):'服务当前不可用',available:!!service}});
 const visiblePeople=peers?peers.page?.people??[]:people.filter(x=>(!selectedOnly||selectedStudents.has(x.id))&&(selectedOnly||!classId||classMembers.has(x.id))&&[x.name,x.id,x.studentNumber||'',classNames(x.id)].join(' ').toLowerCase().includes(studentQuery.trim().toLowerCase()));
 const visibleProducts=entries.filter(x=>(selectedOnly?selectedProducts.has(x.key):catalog.includes(x.key))&&(category==='全部'||(x.products[0]?.policy?.category||'未分类')===category)&&[x.name,x.intro,x.providerName||'',x.products[0]?.policy?.category||''].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const unavailableProducts=products.filter(k=>!entries.some(p=>p.key===k)),unavailableStudents=peers&&!peers.page?[]:students.filter(k=>!people.some(p=>p.id===k));
 function toggle(list:string[],id:string,set:(v:string[])=>void,max:number){setError('');if(list.includes(id))set(list.filter(x=>x!==id));else if(list.length<max)set([...list,id]);else setError('已达到可选数量上限。')}
 async function submit(){
  if(saving||catalog.pending||peers&&!peers.page||!name.trim()||blockedName||!room&&!students.length||unavailableProducts.length||unavailableStudents.length)return;
  setSaving(true);
  try{
   const me=store.school;
   if(me){
    const courses=me.courses.filter(c=>(room?c.id===room.courseId:!classId||classId==='course:'+c.id)&&students.every(id=>c.students?.some(p=>p.id===id)));
    if(courses.length!==1){setError('请选择同一授权班级的学生。');return}
    if(!room&&!onBeforeCreate())return;
    const previous=opened;
    if(room&&(!previous||previous.conversationId!==room.id)){setError('会话已更新，请重新打开。');return}
    const r=await saveSchoolGroup(me,courses[0].id,name.trim(),students,previous);
    const current=await schoolHistory(me);
    setStore(s=>projectSchoolRooms(s,me,current));
    onCreated(r.conversationId);return;
   }
   const checked=peers?await checkDiscussionSelection(store,user,students):store;
   if(room){
    const next=updateOwnedDiscussion(checked,user,platform,room.id,{name,studentIds:students,productKeys:products});
    if(next===checked){setError('保存失败，请检查当前授权和服务状态。');return}
    setStore({...store,discussionRooms:next.discussionRooms});onCreated(room.id);return;
   }
   const result=createRoom(checked,user,platform,{name,studentIds:students,agentIds:[],productKeys:products});
   if(!result.id){setError('创建失败，请检查学生授权和服务发布状态。');return}
   if(!onBeforeCreate())return;
   setStore({...store,discussionRooms:result.store.discussionRooms});onCreated(result.id);
  }catch(e){setError(store.school&&e instanceof Error?e.message:'数据已在其他页面更新，请重新确认后操作。')}
  finally{setSaving(false)}
 }
 return <div className="conversation-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)discard(onClose)}}><div className="conversation-dialog teacher-discussion-dialog" role="dialog" aria-modal="true" aria-labelledby="teacher-discussion-title" ref={dialog}>
  <div className="conversation-dialog-head"><div><span className="discussion-dialog-eyebrow">协作空间 · 成员与服务</span><h2 id="teacher-discussion-title">{room?'管理小组讨论':'创建小组讨论'}</h2><p>{room?'新增成员可查看已有讨论记录，移除成员后将失去访问权限。':store.school?'邀请有效课程成员加入文字讨论，小组不开放付费市场商品。':user.role==='学生端'?'邀请平台内启用的学生加入讨论，也可添加公开智能服务。':'邀请授权班级学生加入讨论，也可添加公开智能服务。'}</p></div><button type="button" onClick={()=>discard(onClose)} aria-label="关闭小组设置">×</button></div>
  <label className="teacher-discussion-name"><span>讨论名称 <b aria-hidden="true">必填</b></span><input data-dialog-initial-focus aria-required="true" maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="例如：第一章案例讨论"/>{!name.trim()&&<small>填写讨论名称后即可创建。</small>}</label>
  {blockedName&&<p role="alert" className="discussion-form-error">讨论名称未通过内容安全规则，请修改。</p>}
  <div className="discussion-picker-layout">
   <section className="discussion-picker-main" aria-label="选择讨论成员和服务">
    {(!!unavailableProducts.length||!!unavailableStudents.length)&&<div role="alert" className="discussion-filter-hint"><span>部分已选项目已不可用，请移除后保存。</span>{!!unavailableStudents.length&&tab!=='students'&&<button type="button" onClick={()=>{setTab('students');setSelectedOnly(false);setStudentQuery('');setClassId('');setLimit(50)}}>查看学生</button>} {!!unavailableProducts.length&&tab!=='products'&&<button type="button" onClick={()=>{setTab('products');setSelectedOnly(false);setProductQuery('');setCategory('全部');setLimit(50)}}>查看智能服务</button>}</div>}
    <div className="conversation-filter" role="tablist" aria-label="选择讨论成员"><button type="button" role="tab" aria-selected={tab==='students'} className={tab==='students'?'selected':''} onClick={()=>{setTab('students');setSelectedOnly(false);setLimit(50)}}><span>学生</span><b>已选 {students.length}</b></button><button type="button" role="tab" disabled={!!store.school} aria-selected={tab==='products'} className={tab==='products'?'selected':''} onClick={()=>{setTab('products');setSelectedOnly(false);setLimit(50)}}><span>智能服务</span><b>{store.school?'暂不可用':'已选 '+products.length}</b></button></div>
    <div className="discussion-picker-tools"><label><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setLimit(50);if(e.target.checked){setStudentQuery('');setProductQuery('');setCategory('全部')}}}/> 仅显示已选</label></div>
    {tab==='students'?<><div className="discussion-student-filters"><label>班级<select aria-label="筛选讨论班级" value={classId} disabled={selectedOnly} onChange={e=>{setClassId(e.target.value);setStudentQuery('');setLimit(50)}}><option value="">{user.role==='学生端'?'全部班级':'全部授权班级'}</option>{classes.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select></label><label>搜索同学<input type="search" aria-label="搜索讨论同学" placeholder="输入姓名、学号、账号或班级" value={studentQuery} onChange={e=>{setStudentQuery(e.target.value);setLimit(50)}}/></label></div><p className="discussion-filter-hint">{selectedOnly?'显示所有班级中已选的学生。':user.role==='学生端'&&!classId?'可搜索平台内启用的学生账号，已选名单会保留。':`找到 ${visiblePeople.length} 位学生，切换班级或搜索时保留已选名单。`}</p><div className="conversation-picker-list">{peers&&!peers.page&&(peers.failed?<p role="alert">数据已在其他页面更新，请重新确认后操作。</p>:<p role="status">加载中…</p>)}{peers?.back&&<button type="button" onClick={peers.back}>上一页</button>}{visiblePeople.slice(0,limit).map(p=><label className={'conversation-option '+(students.includes(p.id)?'selected':'')} key={p.id}><input type="checkbox" checked={students.includes(p.id)} onChange={()=>toggle(students,p.id,setStudents,store.school?20:99)}/><ProfilePhoto className="conversation-option-icon" photo={p.profilePhoto} name={p.name}/><span className="conversation-option-copy"><b>{p.name}</b><small>{p.id}{p.studentNumber?' · '+p.studentNumber:''} · {classNames(p.id)||'未分配班级'}</small></span></label>)}{peers?.more&&<button type="button" onClick={peers.more}>显示更多学生</button>}{visiblePeople.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>显示更多学生（剩余 {visiblePeople.length-limit} 位）</button>}{unavailableStudents.map(id=><button type="button" key={id} onClick={()=>toggle(students,id,setStudents,99)}>移除失去授权的学生 {id}</button>)}{(!peers||peers.page)&&!visiblePeople.length&&<p className="conversation-picker-empty">{studentQuery||selectedOnly?'没有匹配的学生。':classId?'该班级暂无可选学生。':user.role==='学生端'?'暂无可邀请的学生，请检查平台学生账号状态。':'暂无授权学生，请先在班级管理中维护学生名单。'}</p>}</div></>:
    <><div className="discussion-service-controls"><label className="discussion-service-search"><span>搜索智能服务</span><input type="search" aria-label="搜索讨论智能服务" placeholder="输入名称、分类或提供者" value={productQuery} onChange={e=>{setProductQuery(e.target.value);setLimit(50)}}/></label><label className="discussion-service-category"><span>服务分类</span><select aria-label="筛选讨论服务分类" value={category} onChange={e=>{setCategory(e.target.value);setLimit(50)}}><option value="全部">全部分类</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label></div><div className="conversation-picker-list">{visibleProducts.slice(0,limit).map(p=><label className={'conversation-option '+(products.includes(p.key)?'selected':'')} key={p.key}><input type="checkbox" checked={products.includes(p.key)} onChange={()=>toggle(products,p.key,setProducts,30)}/><span className="conversation-option-icon discussion-service-avatar">{p.image?<img src={p.image} alt=""/>:<span>AI</span>}</span><span className="conversation-option-copy"><b>{p.name}</b><small>{p.products[0]?.policy?.category||'智能服务'} · {p.providerName||p.kind}</small></span></label>)}{!selectedOnly&&catalog.pages}{visibleProducts.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>显示更多服务（剩余 {visibleProducts.length-limit} 项）</button>}{!visibleProducts.length&&<p className="conversation-picker-empty">{productQuery?'没有匹配的智能服务。':'暂无已发布的智能服务。'}</p>}</div><p className="discussion-service-note">分身回答对小组可见，调用时由发送者按规则支付积分。</p></>}
    {tab==='products'&&unavailableProducts.map(id=><button type="button" key={id} onClick={()=>toggle(products,id,setProducts,30)}>移除已下架智能服务 {id}</button>)}
   </section>
   <aside className="discussion-picked-panel" aria-live="polite"><div className="discussion-picked-heading"><div><span>讨论成员</span><h3>已选对象</h3></div><strong>{students.length+products.length}</strong></div>
    <section><h4>学生 <span>{students.length}</span></h4>{pickedPeople.length?pickedPeople.map(p=><div className={'discussion-picked-item '+(!p.available?'unavailable':'')} key={p.id}><ProfilePhoto className="discussion-picked-avatar" photo={p.photo} name={p.name}/><span><b>{p.name}</b><small>{p.detail}</small></span><button type="button" aria-label={'移除学生 '+p.name} onClick={()=>toggle(students,p.id,setStudents,99)}>×</button></div>):<p className="discussion-picked-empty">选择学生后会显示在这里</p>}</section>
    <section><h4>智能服务 <span>{products.length}</span></h4>{pickedServices.length?pickedServices.map(p=><div className={'discussion-picked-item '+(!p.available?'unavailable':'')} key={p.key}><span className="discussion-picked-avatar service" aria-hidden="true">{p.image?<img src={p.image} alt=""/>:'AI'}</span><span><b>{p.name}</b><small>{p.detail}</small></span><button type="button" aria-label={'移除服务 '+p.name} onClick={()=>toggle(products,p.key,setProducts,30)}>×</button></div>):<p className="discussion-picked-empty">{store.school?translate(opened?.groupCapabilityNotice||'校内小组不开放付费市场商品。'):'可选公开服务，不选也能创建'}</p>}</section>
    <p className="discussion-picked-note">{store.school?'最多邀请 20 位同课程学生。':'最多邀请 99 位学生、关联 30 项服务。'}</p>
   </aside>
  </div>
  {error&&<p role="alert" className="discussion-form-error">{error}</p>}
  <div className="conversation-dialog-actions"><span>已选 {students.length} / {store.school?20:99} 位学生{!store.school&&' · '+products.length+' 个智能服务'}</span>{!room&&user.role==='教师端'&&<button type="button" onClick={()=>discard(onExisting)}>已有小组</button>}<button type="button" onClick={()=>discard(onClose)}>取消</button><button type="button" className="primary" disabled={saving||!!peers&&!peers.page||!name.trim()||blockedName||!room&&!students.length||!!unavailableProducts.length||!!unavailableStudents.length||!!room&&!dirty} onClick={submit}>{room?'保存修改':user.role==='学生端'?'创建小组':'创建讨论'}</button></div>
 </div></div>;
}
