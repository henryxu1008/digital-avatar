import {useState} from 'react';
import {scopedState,classesFor,studyInterventionsFor} from './identity';
import type {Store,User,Work} from './identity';
import {experimentRunsFor,experimentAssignmentsFor} from './experiments';
import {ConversationHome,ConversationFavorites} from './conversation-home';
import type {DiscoverAgent} from './agent-directory';
import type {Dispatch,SetStateAction} from 'react';
import './teaching-cockpit.css';

function CockpitIcon({kind}:{kind:'tasks'|'courses'|'notice'|'feedback'}){
 const paths={
  tasks:<><rect x="5" y="4" width="14" height="17" rx="3"/><path d="m8 10 1.5 1.5L12 9m-4 6h8"/></>,
  courses:<><path d="M4 5.5c3-1 5.5-.7 8 1.2 2.5-1.9 5-2.2 8-1.2v13c-3-1-5.5-.7-8 1.2-2.5-1.9-5-2.2-8-1.2zM12 7v12"/></>,
  notice:<><path d="m4 10 12-5v14L4 14zM16 9h2a3 3 0 0 1 0 6h-2M6 14l2 5h3l-2-4"/></>,
  feedback:<><path d="M20 11a8 8 0 0 1-8 8H5l1.5-3A8 8 0 1 1 20 11z"/><path d="M8 11h8"/></>
 };
 return <span className="cockpit-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg></span>;
}

type Props={store:Store;user:User;initialRoomId?:string;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];onNotice:(classId?:string)=>void;onWithdraw:(id:number)=>void;onPage:(page:string,courseId?:number,runId?:string,status?:string)=>void;onWork:(w:Work)=>void;onFollowUp:(courseId:number,studentId:string)=>void;onNewConversation:()=>void};
export function TeachingCockpit({store,user,initialRoomId,setStore,platform,onNotice,onWithdraw,onPage,onWork,onFollowUp,onNewConversation}:Props){
 const data=scopedState(store,user),classes=classesFor(store,user),courses=data.courses;
 const [conversationRequest,setConversationRequest]=useState<{key:string}|undefined>();
 const [taskPage,setTaskPage]=useState(0),[allTasks,setAllTasks]=useState(false),[allCourses,setAllCourses]=useState(false);
 const [showFeedback,setShowFeedback]=useState(false),[showNotices,setShowNotices]=useState(false);
 const [withdrawId,setWithdrawId]=useState<number|null>(null);
 const pending=data.works.filter(w=>w.status==='待批阅'),unpublished=data.works.filter(w=>w.status==='待发布');
 const feedback=studyInterventionsFor(store,user).filter(t=>!!t.feedback&&!!t.completedAt).sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||''));
 const runs=experimentRunsFor(store,user),review=runs.filter(r=>r.status==='待验收'),assignments=experimentAssignmentsFor(store,user);
 const student=(id:string)=>store.users.find(u=>u.id===id)?.name||'学生';
 const courseName=(id:number)=>courses.find(c=>c.id===id)?.name||'授权课程';
 const notices=store.notices.filter(n=>!n.withdrawnAt&&classes.some(c=>c.id===n.classId)).sort((a,b)=>b.id-a.id);
 const tasks=[
  ...pending.map(w=>({key:'w'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待批阅',button:'批阅作业',action:()=>onWork(w)})),
  ...unpublished.map(w=>({key:'p'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待发布成绩',button:'查看待发布成绩',action:()=>onPage('作业与测验',w.courseId,undefined,'待发布')})),
  ...review.map(r=>({key:'r'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验成果',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待验收',button:'查看验收',action:()=>onPage('实验成果',r.courseId,r.id)})),
  ...runs.filter(r=>r.status!=='待验收'&&r.questions?.some(q=>!q.answer)).map(r=>({key:'q'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验答疑',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待答疑',button:'回复答疑',action:()=>onPage('实验成果',r.courseId,r.id)}))
 ];
 const pages=Math.max(1,Math.ceil(tasks.length/8)),currentPage=Math.min(taskPage,pages-1);
 return <div className="student-home student-home-v3 student-home-premium student-home-chat teaching-home">
 <div className="home-welcome"><div className="home-identity"><span className="home-avatar" aria-hidden="true">{user.name.slice(0,1)}</span><div><h1>你好，{user.name}{user.name.endsWith('老师')?'':'老师'}</h1><p>教学驾驶舱 · 查看教学事项，开展群聊与商品会话。</p></div></div>
 <button className="home-points" onClick={()=>onPage('个人积分')}><span className="home-points-icon">◈</span><span className="home-points-copy"><span>个人积分余额</span><strong>{(store.personal[user.id]?.points||0).toFixed(4)}</strong></span><span className="home-points-arrow">›</span></button></div>
 <div className="home-chat-layout"><ConversationHome onNewPage={onNewConversation} onManageGroups={()=>onPage('分组管理')} onBrowse={()=>onPage('资源广场')} store={store} user={user} initialRoomId={initialRoomId} setStore={setStore} platform={platform} requestedTarget={conversationRequest}/>
 <div className="home-balanced home-quick-sidebar">
 <section className="home-panel home-priority-tasks"><div className="home-panel-head"><h2><CockpitIcon kind="tasks"/>教学待办 <span className="cockpit-count">{tasks.length}</span></h2><button className="text-link" onClick={()=>onPage('作业与测验')}>作业与测验 →</button></div>
 {(allTasks?tasks.slice(currentPage*8,currentPage*8+8):tasks.slice(0,3)).map(t=><div className="home-task-row" key={t.key}><div><b>{t.title}</b><small>{t.sub} · {t.type}</small></div><button onClick={t.action}>{t.button}</button></div>)}
 {!tasks.length&&<p className="muted">暂无待处理事项。</p>}
 {tasks.length>3&&<button className="text-link" aria-expanded={allTasks} onClick={()=>{setAllTasks(!allTasks);setTaskPage(0)}}>{allTasks?'收起待办':'查看全部待办 →'}</button>}
 {allTasks&&pages>1&&<div className="cockpit-pagination"><button disabled={!currentPage} onClick={()=>setTaskPage(currentPage-1)}>上一页</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage>=pages-1} onClick={()=>setTaskPage(currentPage+1)}>下一页</button></div>}</section>
 <section className="home-panel home-priority-courses"><div className="home-panel-head"><h2><CockpitIcon kind="courses"/>所授课程 <span className="cockpit-count">{courses.length}</span></h2><button className="text-link" onClick={()=>onPage('课程管理')}>课程管理 →</button></div>
 {(allCourses?courses:courses.slice(0,3)).map(c=><div className="home-task-row" key={c.id}><div><b>{c.name}</b><small>{classes.find(b=>b.id===c.classId)?.name||'授权班级'}</small></div><button onClick={()=>onPage('学情分析',c.id)}>学情</button></div>)}
 {!courses.length&&<p className="muted">暂无授权课程。</p>}
 {courses.length>3&&<button className="text-link" aria-expanded={allCourses} onClick={()=>setAllCourses(!allCourses)}>{allCourses?'收起课程':'查看全部课程 →'}</button>}</section>
 <ConversationFavorites store={store} user={user} setStore={setStore} platform={platform} onOpen={key=>setConversationRequest({key})}/>
 <section className="home-panel home-priority-notices"><div className="home-panel-head"><h2><CockpitIcon kind="notice"/>教学通知</h2><button className="text-link" disabled={!classes.length} onClick={()=>onNotice()}>发布通知 →</button></div>
 {(showNotices?notices:notices.slice(0,2)).map(n=><article className="cockpit-notice" key={n.id}>
  <p className="cockpit-notice-title"><b>{n.title||'教学通知'}</b></p>
  {n.message.length>100||n.message.includes('\n')?<details className="cockpit-notice-detail"><summary><span className="cockpit-notice-preview">{n.message}</span><span className="cockpit-notice-more"/></summary><p>{n.message}</p></details>:<p className="cockpit-notice-short">{n.message}</p>}
  <div className="cockpit-notice-meta"><span>{classes.find(c=>c.id===n.classId)?.name}</span><span>发布人 {store.users.find(u=>u.id===n.authorId)?.name||n.authorId}</span>{n.createdAt&&<time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>}{!!n.media?.length&&<span>附件 {n.media.length} 个</span>}
   {n.authorId===user.id&&withdrawId!==n.id&&<button className="text-link" onClick={()=>setWithdrawId(n.id)}>撤回</button>}
  </div>
  {withdrawId===n.id&&<div className="cockpit-withdraw" role="alert"><span>撤回后学生将无法继续查看此通知。</span><button onClick={()=>setWithdrawId(null)}>取消</button><button className="danger" onClick={()=>{onWithdraw(n.id);setWithdrawId(null)}}>确认撤回</button></div>}
 </article>)}
 {!notices.length&&<p className="muted">暂无教学通知。</p>}
 {notices.length>2&&<button className="text-link" aria-expanded={showNotices} onClick={()=>setShowNotices(!showNotices)}>{showNotices?'收起通知':'查看全部通知 →'}</button>}</section>
 <section className="home-panel home-priority-advice"><div className="home-panel-head"><h2><CockpitIcon kind="feedback"/>干预反馈 <span className="cockpit-count">{feedback.length}</span></h2>{feedback.length>0&&<button className="text-link" aria-expanded={showFeedback} onClick={()=>setShowFeedback(!showFeedback)}>{showFeedback?'收起反馈':'查看反馈 →'}</button>}</div>
 {showFeedback&&feedback.map(t=><div className="home-task-row" key={t.id}><div><b>{courseName(t.courseId)} · {student(t.studentId)}</b><small>{t.feedback}</small></div><button onClick={()=>onFollowUp(t.courseId,t.studentId)}>发起后续答疑</button></div>)}
 {!feedback.length&&<p className="muted">暂无学生干预反馈。</p>}</section></div></div></div>
}
