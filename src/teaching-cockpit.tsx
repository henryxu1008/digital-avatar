import {useExperimentPage,ExperimentReadStatus} from './experiment-reader';
import {useState} from 'react';
import {scopedState,classesFor,studyInterventionsFor,studyInterventionStudentIds,noticeClassIds} from './identity';
import type {Store,User,Work} from './identity';
import {experimentRunsFor,experimentAssignmentsFor} from './experiments';
import {ConversationHome} from './conversation-home';
import type {DiscoverAgent} from './agent-directory';
import type {Dispatch,SetStateAction} from 'react';
import {TeachingNoticeList} from './teaching-notice-list';
import {HomeIcon,HomePanelHeading,HomeWelcome} from './home-dashboard-ui';
import './teaching-cockpit.css';

type Props={store:Store;user:User;initialRoomId?:string;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];leaveGuard?:{current:(()=>boolean)|null};onNotice:(classId?:string)=>void;onWithdraw:(id:number)=>void;onPage:(page:string,courseId?:number,runId?:string,status?:string)=>void;onWork:(w:Work)=>void;onFollowUp:(courseId:number,studentId:string)=>void};
export function TeachingCockpit({store,user,initialRoomId,setStore,platform,onNotice,onWithdraw,onPage,onWork,onFollowUp,leaveGuard}:Props){
 const data=scopedState(store,user),classes=classesFor(store,user),courses=data.courses;
 const noticeClasses=classes.filter(c=>c.studentIds.some(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用')));
 const [taskPage,setTaskPage]=useState(0),[allTasks,setAllTasks]=useState(false),[allCourses,setAllCourses]=useState(false);
 const [showFeedback,setShowFeedback]=useState(false);
 const [coursePage,setCoursePage]=useState(0),[feedbackPage,setFeedbackPage]=useState(0);
 const pending=data.works.filter(w=>w.status==='待批阅'),unpublished=data.works.filter(w=>w.status==='待发布');
 const feedback=studyInterventionsFor(store,user).filter(t=>!!t.feedback&&!!t.completedAt).sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||''));
 const workCount=pending.length+unpublished.length,offset=Math.max(0,taskPage*8-workCount);
 const inbox=useExperimentPage(store,user,{view:'inbox',size:8,offset});
 const selected=inbox.data?.store??store;
 const runs=experimentRunsFor(selected,user),review=runs.filter(r=>r.status==='待验收'),assignments=experimentAssignmentsFor(selected,user);
 const student=(id:string)=>selected.users.find(u=>u.id===id)?.name||'学生';
 const courseName=(id:number|undefined)=>id===undefined?'未关联课程':courses.find(c=>c.id===id)?.name||'授权课程';
 const notices=store.notices.filter(n=>!n.withdrawnAt&&noticeClassIds(n).some(id=>classes.some(c=>c.id===id))).sort((a,b)=>b.id-a.id);
 const tasks=[
  ...pending.map(w=>({key:'w'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待批阅',button:'批阅作业',action:()=>onWork(w)})),
  ...unpublished.map(w=>({key:'p'+w.id,title:w.title,sub:courseName(w.courseId)+' · '+student(w.studentId),type:'待发布成绩',button:'查看待发布成绩',action:()=>onPage('作业与测验',w.courseId,undefined,'待发布')})),
  ...review.map(r=>({key:'r'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验成果',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待验收',button:'教师初验',action:()=>onPage('实验成果',r.courseId,r.id)})),
  ...runs.filter(r=>r.status!=='待验收'&&(inbox.partial||r.questions?.some(q=>!q.answer))).map(r=>({key:'q'+r.id,title:assignments.find(a=>a.id===r.assignmentId)?.title||'实验答疑',sub:courseName(r.courseId)+' · '+student(r.studentId),type:'待答疑',button:'回复答疑',action:()=>onPage('实验成果',r.courseId,r.id,r.status)}))
 ];
 const taskCount=workCount+(inbox.data?.count??tasks.length-workCount);
 const pages=Math.max(1,Math.ceil(taskCount/8)),currentPage=Math.min(taskPage,pages-1);
 const start=currentPage*8-(inbox.partial?offset:0);
 const coursePages=Math.max(1,Math.ceil(courses.length/5)),currentCoursePage=Math.min(coursePage,coursePages-1);
 const feedbackPages=Math.max(1,Math.ceil(feedback.length/8)),currentFeedbackPage=Math.min(feedbackPage,feedbackPages-1);
 return <div className="student-home student-home-v3 student-home-premium student-home-chat teaching-home">
 <HomeWelcome user={user} greetingName={user.name.endsWith('老师')?user.name:user.name+'老师'} points={store.personal[user.id]?.points||0} pointsLabel="个人积分余额" onPoints={()=>onPage('个人积分')}/>
 <div className="home-chat-layout"><ConversationHome leaveGuard={leaveGuard} onManageGroups={()=>onPage('分组管理')} onBrowse={()=>onPage('资源广场')} store={store} user={user} initialRoomId={initialRoomId} setStore={setStore} platform={platform}/>
 <div className="home-balanced home-quick-sidebar">
 <section className="home-panel home-priority-tasks"><HomePanelHeading title="教学待办" icon={<HomeIcon kind="task"/>} count={taskCount} action={<button className="text-link" onClick={()=>onPage('作业与测验')}>作业与测验 →</button>}/>
 <ExperimentReadStatus read={inbox}/>
 {(allTasks?tasks.slice(start,start+8):tasks.slice(0,3)).map(t=><div className="home-task-row" key={t.key}><div><b>{t.title}</b><small>{t.sub} · {t.type}</small></div><button onClick={t.action}>{t.button}</button></div>)}
 {!taskCount&&!inbox.loading&&<p className="muted">暂无待处理事项。</p>}
 {taskCount>3&&<button className="text-link" aria-expanded={allTasks} onClick={()=>{setAllTasks(!allTasks);setTaskPage(0)}}>{allTasks?'收起待办':'查看全部待办 →'}</button>}
 {allTasks&&pages>1&&<div className="cockpit-pagination"><button disabled={!currentPage} onClick={()=>setTaskPage(currentPage-1)}>上一页</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage>=pages-1} onClick={()=>setTaskPage(currentPage+1)}>下一页</button></div>}</section>
 <section className="home-panel home-priority-courses"><HomePanelHeading title="所授课程" icon={<HomeIcon kind="book"/>} count={courses.length} action={<button className="text-link" onClick={()=>onPage('课程管理')}>课程管理 →</button>}/>
 {(allCourses?courses.slice(currentCoursePage*5,currentCoursePage*5+5):courses.slice(0,3)).map(c=><div className="home-task-row" key={c.id}><div><b>{c.name}</b><small>{classes.find(b=>b.id===c.classId)?.name||'授权班级'}</small></div><button onClick={()=>onPage('学情分析',c.id)}>学情</button></div>)}
 {!courses.length&&<p className="muted">暂无授权课程。</p>}
 {courses.length>3&&<button className="text-link" aria-expanded={allCourses} onClick={()=>{setAllCourses(!allCourses);setCoursePage(0)}}>{allCourses?'收起课程':'查看全部课程 →'}</button>}
 {allCourses&&coursePages>1&&<div className="cockpit-pagination"><button disabled={!currentCoursePage} onClick={()=>setCoursePage(currentCoursePage-1)}>上一页</button><span>{currentCoursePage+1} / {coursePages}</span><button disabled={currentCoursePage>=coursePages-1} onClick={()=>setCoursePage(currentCoursePage+1)}>下一页</button></div>}</section>
 <section className="home-panel home-priority-notices"><HomePanelHeading title="教学通知" icon={<HomeIcon kind="bell"/>} action={<button className="text-link" disabled={!noticeClasses.length} onClick={()=>onNotice(noticeClasses[0].id)}>发布通知 →</button>}/>
 {!noticeClasses.length&&<p className="muted">暂无有启用学生的授权班级，请先维护班级名单。</p>}
 <TeachingNoticeList notices={notices} store={store} user={user} onWithdraw={onWithdraw}/></section>
 <section className="home-panel home-priority-advice"><HomePanelHeading title="干预反馈" icon={<HomeIcon kind="advice"/>} count={feedback.length} action={feedback.length>2&&<button className="text-link" aria-expanded={showFeedback} onClick={()=>{setShowFeedback(!showFeedback);setFeedbackPage(0)}}>{showFeedback?'收起反馈':'查看全部反馈 →'}</button>}/>
 {(showFeedback?feedback.slice(currentFeedbackPage*8,currentFeedbackPage*8+8):feedback.slice(0,2)).map(t=><div className="home-task-row" key={t.id}><div><b>{courseName(t.courseId)} · {student(t.studentId)}</b><small>{t.feedback}</small></div><button disabled={!studyInterventionStudentIds(store,user,t.courseId).includes(t.studentId)} onClick={()=>onFollowUp(t.courseId,t.studentId)}>发起后续答疑</button></div>)}
 {showFeedback&&feedbackPages>1&&<div className="cockpit-pagination"><button disabled={!currentFeedbackPage} onClick={()=>setFeedbackPage(currentFeedbackPage-1)}>上一页</button><span>{currentFeedbackPage+1} / {feedbackPages}</span><button disabled={currentFeedbackPage>=feedbackPages-1} onClick={()=>setFeedbackPage(currentFeedbackPage+1)}>下一页</button></div>}
 {!feedback.length&&<p className="muted">暂无学生干预反馈。</p>}</section></div></div></div>
}
