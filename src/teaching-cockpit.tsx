import {useRef,useState} from 'react';
import {scopedState,classesFor,studyInterventionsFor} from './identity';
import type {Store,User,Work} from './identity';
import {experimentRunsFor,experimentAssignmentsFor} from './experiments';
import {studyEvidence} from './study-evidence';
import {quizSummary} from './course-quiz';
import {ConversationHome,ConversationFavorites} from './conversation-home';
import type {DiscoverAgent} from './agent-directory';
import type {Dispatch,SetStateAction} from 'react';
import './teaching-cockpit.css';

type Props={store:Store;user:User;initialRoomId?:string;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];onNotice:(classId?:string)=>void;onPage:(page:string,courseId?:number,runId?:string,status?:string)=>void;onWork:(w:Work)=>void;onFollowUp:(courseId:number,studentId:string)=>void};
export function TeachingCockpit({store,user,initialRoomId,setStore,platform,onNotice,onPage,onWork,onFollowUp}:Props){
 const data=scopedState(store,user),classes=classesFor(store,user);
 const [filter,setFilter]=useState('全部'),[taskPage,setTaskPage]=useState(0),[showFeedback,setShowFeedback]=useState(false),[showNotices,setShowNotices]=useState(false),[coursePage,setCoursePage]=useState(0);
 const [conversationRequest,setConversationRequest]=useState<{key:string}|undefined>();
 const feedbackRef=useRef<HTMLElement>(null),noticesRef=useRef<HTMLElement>(null);
 const detailsRef=useRef<HTMLDetailsElement>(null);
 const courses=data.courses.filter(c=>filter==='全部'||String(c.id)===filter),ids=new Set(courses.map(c=>c.id));
 const coursePages=Math.max(1,Math.ceil(courses.length/6)),visibleCoursePage=Math.min(coursePage,coursePages-1);
 const works=data.works.filter(w=>ids.has(w.courseId)),pending=works.filter(w=>w.status==='待批阅'),unpublished=works.filter(w=>w.status==='待发布');
 const feedback=studyInterventionsFor(store,user).filter(t=>ids.has(t.courseId)&&!!t.feedback&&!!t.completedAt).sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||''));
 const runs=experimentRunsFor(store,user).filter(r=>ids.has(r.courseId)),review=runs.filter(r=>r.status==='待验收');
 const assignments=experimentAssignmentsFor(store,user).filter(a=>ids.has(a.courseId));
 const student=(id:string)=>store.users.find(u=>u.id===id)?.name||'学生';
 const courseName=(id:number)=>data.courses.find(c=>c.id===id)?.name||'授权课程';
 const notices=store.notices.filter(n=>classes.some(c=>c.id===n.classId)&&(filter==='全部'||courses.some(c=>c.classId===n.classId))).sort((a,b)=>b.id-a.id);
 const tasks=[
  ...pending.map(w=>({key:'w'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待批阅',action:()=>onWork(w)})),
  ...unpublished.map(w=>({key:'p'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待发布成绩',action:()=>onPage('作业与测验',w.courseId,undefined,'待发布')})),
  ...review.map(r=>({key:'r'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验成果',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待验收',action:()=>onPage('实验成果',r.courseId,r.id)})),
  ...runs.filter(r=>r.status!=='待验收'&&r.questions?.some(q=>!q.answer)).map(r=>({key:'q'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验答疑',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待答疑',action:()=>onPage('实验成果',r.courseId,r.id)}))
 ];
 const pageCount=Math.max(1,Math.ceil(tasks.length/8)),currentPage=Math.min(taskPage,pageCount-1);
 const selected=filter==='全部'?undefined:Number(filter);
 const metrics=[
  {label:'所授课程',count:courses.length,action:()=>onPage('课程管理',selected)},
  {label:'待批阅',count:pending.length,action:()=>onPage('作业与测验',selected)},
  {label:'已收到反馈',count:feedback.length,action:()=>{setShowFeedback(true);feedbackRef.current?.scrollIntoView({behavior:'smooth',block:'start'})}},
  {label:'待验收实验',count:review.length,action:()=>onPage('实验成果',selected)}
 ];
 return <div className="student-home student-home-v3 student-home-premium student-home-chat teaching-home">
 <div className="home-welcome"><div className="home-identity"><span className="home-avatar" aria-hidden="true">{user.name.slice(0,1)}</span><div><h1>你好，{user.name}{user.name.endsWith('老师')?'':'老师'}</h1><p>教学驾驶舱 · 查看教学事项，开展群聊与商品会话。</p></div></div>
 <button className="home-points" onClick={()=>onPage('个人积分')}><span className="home-points-icon">◈</span><span className="home-points-copy"><span>个人积分余额</span><strong>{(store.personal[user.id]?.points||0).toFixed(4)}</strong></span><span className="home-points-arrow">›</span></button></div>
 <div className="home-chat-layout"><ConversationHome onBrowse={()=>onPage('资源广场')} store={store} user={user} initialRoomId={initialRoomId} setStore={setStore} platform={platform} requestedTarget={conversationRequest}/>
 <div className="home-balanced home-quick-sidebar"><section className="home-panel home-priority-tasks"><div className="home-panel-head"><h2>教学待办 · {tasks.length}</h2><button className="text-link" onClick={()=>onPage('作业与测验')}>作业与测验 →</button></div>
 {tasks.length?tasks.slice(0,3).map(t=><div className="home-task-row" key={t.key}><div><b>{t.title}</b><small>{t.sub} · {t.type}</small></div><button onClick={t.action}>{t.type==='待批阅'?'批阅作业':t.type==='待发布成绩'?'查看成绩':t.type==='待答疑'?'回复答疑':'查看验收'}</button></div>):<p className="muted">暂无待处理事项。</p>}
 {tasks.length>3&&<button className="text-link" onClick={()=>{if(detailsRef.current)detailsRef.current.open=true;detailsRef.current?.scrollIntoView({block:'start'})}}>查看全部待办 →</button>}</section>
 <section className="home-panel home-priority-courses"><div className="home-panel-head"><h2>所授课程 · {courses.length}</h2><button className="text-link" onClick={()=>onPage('课程管理')}>课程管理 →</button></div>{courses.slice(0,3).map(c=><div className="home-task-row" key={c.id}><div><b>{c.name}</b><small>{classes.find(b=>b.id===c.classId)?.name||'授权班级'}</small></div><button onClick={()=>onPage('学情分析',c.id)}>学情</button></div>)}{!courses.length&&<p className="muted">暂无授权课程。</p>}</section><ConversationFavorites store={store} user={user} setStore={setStore} platform={platform} onOpen={key=>setConversationRequest({key})}/>
 <section className="home-panel home-priority-notices"><div className="home-panel-head"><h2>教学通知</h2><button className="text-link" disabled={!classes.length} onClick={()=>onNotice()}>发布通知 →</button></div>{notices.slice(0,2).map(n=><p key={n.id}>{n.message}</p>)}{notices.length>2&&<button className="text-link" onClick={()=>{if(detailsRef.current)detailsRef.current.open=true;setShowNotices(true);setTimeout(()=>noticesRef.current?.scrollIntoView({block:"start"}),0)}}>查看全部通知 →</button>}{!notices.length&&<p className="muted">暂无教学通知。</p>}</section>
 <section className="home-panel home-priority-advice"><div className="home-panel-head"><h2>干预反馈 · {feedback.length}</h2>{feedback.length>0&&<button className="text-link" onClick={()=>{if(detailsRef.current)detailsRef.current.open=true;setShowFeedback(true);setTimeout(()=>feedbackRef.current?.scrollIntoView({block:'start'}),0)}}>查看反馈 →</button>}</div>{!feedback.length&&<p className="muted">暂无学生干预反馈。</p>}</section></div></div>
 <details ref={detailsRef} className="teaching-full-details"><summary>教学数据与全部事项</summary><div className="teaching-cockpit">
 <div className="heading"><div><h1>教学驾驶舱</h1><p>查看所授课程、教学待办与实验进度。</p></div><div className="cockpit-actions"><select aria-label="筛选教学课程" value={filter} onChange={e=>{setFilter(e.target.value);setTaskPage(0);setCoursePage(0);setShowFeedback(false);setShowNotices(false)}}><option>全部</option>{data.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><button className="primary" onClick={()=>onNotice(filter==='全部'?undefined:courses[0]?.classId)} disabled={!classes.length}>发布通知</button></div></div>
 <div className="cockpit-metrics">{metrics.map(m=><button key={m.label} onClick={m.action} disabled={!m.count}><span>{m.label}</span><strong>{m.count}</strong><small>{m.count?'查看详情 →':'暂无记录'}</small></button>)}</div>
 <section className="cockpit-section"><div className="cockpit-section-head"><h2>教学待办</h2><span>{tasks.length} 项</span></div>
 {tasks.length?<div className="cockpit-list">{tasks.slice(currentPage*8,currentPage*8+8).map(t=><div key={t.key} className="cockpit-row"><div><b>{t.title}</b><p>{t.sub}</p></div><span className="status">{t.type}</span><button onClick={t.action}>{t.type==='待批阅'?'批阅作业':t.type==='待发布成绩'?'查看待发布成绩':t.type==='待答疑'?'回复答疑':'查看验收'}</button></div>)}</div>:<p className="muted">当前范围内暂无待处理教学事项。</p>}
 {pageCount>1&&<div className="cockpit-pagination"><button disabled={currentPage===0} onClick={()=>setTaskPage(currentPage-1)}>上一页</button><span>{currentPage+1} / {pageCount}</span><button disabled={currentPage===pageCount-1} onClick={()=>setTaskPage(currentPage+1)}>下一页</button></div>}</section>
 <section className="cockpit-section"><div className="cockpit-section-head"><h2>课程概览</h2></div>
 {courses.length?<div className="cockpit-course-grid">{courses.slice(visibleCoursePage*6,visibleCoursePage*6+6).map(c=>{
  const cls=classes.find(b=>b.id===c.classId),cw=works.filter(w=>w.courseId===c.id),cr=runs.filter(r=>r.courseId===c.id),assessed=cw.filter(w=>w.status==='已发布');
  const quiz=quizSummary((cls?.studentIds||[]).flatMap(id=>studyEvidence(store,user,id,c.id).attempts)),weak=quiz.points.filter(p=>p.correct<p.total).sort((a,b)=>a.correct/a.total-b.correct/b.total);
  return <article key={c.id}><h3>{c.name}</h3><p>{cls?.name||'授权班级'} · {cls?.studentIds.length||0} 人</p><div className="cockpit-course-stats"><span>已提交 {cw.filter(w=>w.status!=='待提交').length}/{cw.length}</span><span>实验 {cr.filter(r=>r.status==='已验收').length}/{cr.length} 已验收</span></div><p>学情 {quiz.answered?'自测正确率 '+Math.round(quiz.correct/quiz.answered*100)+'%':assessed.length?'已发布成绩 '+assessed.length+' 条':'未评估'}</p>{weak.length>0&&<p>待复习知识点 {weak.slice(0,3).map(p=>p.point).join('、')}</p>}<div className="actions"><button onClick={()=>onPage('课程管理',c.id)}>管理课程</button><button onClick={()=>onPage('学情分析',c.id)}>查看学情</button></div></article>
 })}</div>:<p className="muted">暂无授权课程。</p>}{coursePages>1&&<div className="cockpit-pagination"><button disabled={visibleCoursePage===0} onClick={()=>setCoursePage(visibleCoursePage-1)}>上一页课程</button><span>{visibleCoursePage+1} / {coursePages}</span><button disabled={visibleCoursePage===coursePages-1} onClick={()=>setCoursePage(visibleCoursePage+1)}>下一页课程</button></div>}</section>
 <section className="cockpit-section" ref={feedbackRef}><div className="cockpit-section-head"><h2>干预反馈</h2><span>{feedback.length} 条</span></div>
 {feedback.length? <>{(showFeedback?feedback:feedback.slice(0,3)).map(t=><div className="cockpit-row" key={t.id}><div><b>{courseName(t.courseId)} · {student(t.studentId)}</b><p>{t.feedback}</p><small>{t.completedAt?new Date(t.completedAt).toLocaleString('zh-CN',{hour12:false}):''}</small></div><button onClick={()=>onFollowUp(t.courseId,t.studentId)}>发起后续答疑</button></div>)}{feedback.length>3&&<button onClick={()=>setShowFeedback(!showFeedback)}>{showFeedback?'收起':'展开全部反馈'}</button>}</>:<p className="muted">暂无学生干预反馈。</p>}</section>
 <section className="cockpit-section" ref={noticesRef}><div className="cockpit-section-head"><h2>教学通知</h2><span>{notices.length} 条</span></div>
 {notices.length?<>{(showNotices?notices:notices.slice(0,3)).map(n=><p key={n.id} className="notice"><b>{classes.find(c=>c.id===n.classId)?.name} · </b>{n.message}</p>)}{notices.length>3&&<button onClick={()=>setShowNotices(!showNotices)}>{showNotices?'收起':'展开全部通知'}</button>}</>:<p className="muted">暂无教学通知。</p>}</section>
 </div></details></div>
}
