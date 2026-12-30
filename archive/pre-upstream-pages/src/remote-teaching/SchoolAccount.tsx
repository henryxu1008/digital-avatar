import {ArrowRight,BookOpen,LogOut} from 'lucide-react';
import {schoolLoginNotice,schoolLoginPath} from '../school-session';
import type {ReactNode} from 'react';
import './school-account.css';

export type LoginState='checking'|'anonymous'|'active'|'leaving'|'signedOut'|'failed';
export function SchoolActions({logout}:{logout:(all:boolean)=>void}){
 return <div className="school-actions">
  <button onClick={()=>logout(false)}><LogOut size={16}/>退出本设备</button>
  <button onClick={()=>{
   if(window.confirm('要退出本站所有设备吗？学校账号可能仍保持登录。'))logout(true);
  }}>退出全部设备</button>
 </div>;
}
export function SchoolWelcome({state,error,refresh,retryLogout,account}:{state:LoginState;error:string;refresh:()=>void;retryLogout:()=>void;account?:ReactNode}){
 const login=state==='anonymous'||state==='signedOut';
 const notice=schoolLoginNotice(location.search);
 return <div className="rt school-entry">
  <main className="school-card">
   <div className="school-brand"><BookOpen/>教学工作台</div>
   <h1>校园统一登录</h1>
   {login?<>{state==='signedOut'?<p role="status">已退出本站，学校账号可能仍保持登录。</p>:
    notice?<p role="alert">{notice}</p>:<p>登录后，系统会根据学校授权显示你的课程和教学任务。</p>}
    <a href={schoolLoginPath(location)}>使用学校账号登录<ArrowRight size={18}/></a></>:
    state==='failed'?<><p role="alert">未能确认退出，请保持此页并重试。</p><button onClick={retryLogout}>重试退出</button></>:
    error?<><p role="alert">{error}</p><button onClick={refresh}>重新连接</button></>:
    <p role="status">{state==='leaving'?'正在退出本站…':'正在确认校园身份…'}</p>}
   {(login||error)&&account&&<><p>此浏览器仍有本站会话。</p>{account}</>}
  </main>
 </div>;
}
