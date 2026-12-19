import type {Store,User} from './identity';
import {classesFor,studentGrade} from './identity';
import {translate} from './i18n';
import type {Dispatch,SetStateAction} from 'react';
import {PhoneSettings} from './phone-settings';
import {StudentProfileEditor} from './student-profile-editor';
import {TeacherProfileEditor} from './teacher-profile-editor';
import {useState} from 'react';
import {organizationPath} from './organization-tree';
import {ProfilePhoto} from './profile-photo-field';
import './personal-settings.css';

export function PersonalSettings({store,user,setStore}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>}){
 const [editing,setEditing]=useState(false),[saved,setSaved]=useState(false);
 const classes=classesFor(store,user);
 const fields:[string,string][]=[['姓名',user.name],['身份',translate(user.role)],['账号编号',user.id],['组织',organizationPath(store,user.orgId)||translate('未配置')]];
 if(user.role==='学生端'){
  fields.push(['学号',user.studentNumber||translate('未配置')],['入学年份及年级',user.admissionYear?`${user.admissionYear} · ${studentGrade(user)}`:translate('未配置')],['专业方向',user.major||translate('未配置')]);
 }
 if(user.role==='教师端')fields.push(['工号',user.employeeNumber||translate('未配置')]);
 return <div className="personal-settings">
 <div className="heading"><div><h1>个人设置</h1><p>查看个人身份及授权信息。</p></div></div>
 <section className="personal-profile-card"><div className="personal-profile-heading"><ProfilePhoto photo={user.profilePhoto} name={user.name}/><div><h2>{user.name}</h2><span className="personal-role">{translate(user.role)}</span></div></div>
 <div className="personal-profile-section-head"><h3>个人信息</h3>{(user.role==='学生端'||user.role==='教师端')&&<button type="button" onClick={()=>{setSaved(false);setEditing(true)}}>{translate('编辑个人信息')}</button>}</div><dl className="personal-profile-fields">{fields.map(([label,value])=><div key={label}><dt>{translate(label)}</dt><dd>{value}</dd></div>)}</dl>{saved&&<p role="status">{translate('个人信息已保存')}</p>}</section>
 {editing&&user.role==='学生端'&&<StudentProfileEditor store={store} user={user} onClose={()=>setEditing(false)} onSave={next=>{setStore(next);setEditing(false);setSaved(true)}}/>}
 {editing&&user.role==='教师端'&&<TeacherProfileEditor store={store} user={user} onClose={()=>setEditing(false)} onSave={next=>{setStore(next);setEditing(false);setSaved(true)}}/>}
 <PhoneSettings store={store} user={user} setStore={setStore}/>
 <section className="personal-profile-card"><h3>授权班级</h3>{classes.length?<ul className="personal-class-list">{classes.map(c=><li key={c.id}><b>{c.name}</b><small>{c.id}</small></li>)}</ul>:<p className="muted">暂无授权班级</p>}</section>
 </div>;
}
