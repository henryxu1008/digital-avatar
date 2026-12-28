import {useMemo} from 'react';
import {activeUser,isFull,type Store,type User} from './identity';
import {useRead} from './artifact-reader';
import {readDirectoryStatistics} from './directory-statistics';

export function DirectoryStatistics({store,user}:{store:Store;user:User}){
 const actor=activeUser(store,user.id),allowed=!!actor&&isFull(actor);
 const result=useRead(useMemo(()=>allowed?(signal:AbortSignal)=>readDirectoryStatistics(store,user,signal):undefined,[store,user.id,allowed]));
 if(!allowed)return null;
 if(result.error)return <p role="alert">{result.error} <button onClick={result.retry}>重试</button></p>;
 const d=result.data;
 if(!d)return <p role="status">正在读取目录…</p>;
 return <div className="business-tiles" role="group" aria-label="全校统计">
  <div className="business-tile"><span>用户总数</span><strong>{d.users}</strong><small>启用 {d.enabled} · 停用 {d.users-d.enabled}</small><small>管理员 {d.admins}</small></div>
  <div className="business-tile"><span>学生</span><strong>{d.students}</strong><small>授权学生人次 {d.studentMemberships}</small></div>
  <div className="business-tile"><span>教师</span><strong>{d.teachers}</strong><small>授权教师人次 {d.teacherMemberships}</small></div>
  <div className="business-tile"><span>组织总数</span><strong>{d.orgs}</strong><small>启用 {d.activeOrgs}</small></div>
  <div className="business-tile"><span>班级总数</span><strong>{d.classes}</strong><small>未分配教师 {d.unassigned}</small></div>
  <div className="business-tile"><span>课程总数</span><strong>{d.courses}</strong><small>课程组 {d.courseGroups}</small></div>
 </div>;
}
