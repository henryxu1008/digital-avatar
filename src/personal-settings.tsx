import type {Store,User} from './identity';
import {classesFor,studentGrade} from './identity';
import {translate} from './i18n';
import type {Dispatch,SetStateAction} from 'react';
import {PhoneSettings} from './phone-settings';
import {StudentProfileEditor} from './student-profile-editor';
import {useState} from 'react';
import './personal-settings.css';

export function PersonalSettings({store,user,setStore}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>}){
 const [editing,setEditing]=useState(false);
 const classes=classesFor(store,user),org=store.orgs.find(o=>o.id===user.orgId);
 const fields:[string,string][]=[['姓名',user.name],['身份',translate(user.role)],['账号编号',user.id],['组织',org?.name||translate('未配置')]];
 if(user.role==='学生端'){
  fields.push(['学号',user.studentNumber||translate('未配置')],['入学年份及年级',user.admissionYear?`${user.admissionYear} · ${studentGrade(user)}`:translate('未配置')],['专业方向',user.major||translate('未配置')]);
 }
 return <div className="personal-settings">
 <div className="heading"><div><h1>个人设置</h1><p>查看个人身份及授权信息。</p></div></div>
 <section className="personal-profile-card"><div className="personal-profile-heading"><span className="personal-profile-avatar" aria-hidden="true">{user.name.slice(0,1)}</span><div><h2>{user.name}</h2><span className="personal-role">{translate(user.role)}</span></div></div>
 <div className="personal-profile-section-head"><h3>个人信息</h3>{user.role==='学生端'&&<button type="button" onClick={()=>setEditing(true)}>编辑个人信息</button>}</div><dl className="personal-profile-fields">{fields.map(([label,value])=><div key={label}><dt>{translate(label)}</dt><dd>{value}</dd></div>)}</dl></section>
 {editing&&<StudentProfileEditor store={store} user={user} onClose={()=>setEditing(false)} onSave={next=>{setStore(next);setEditing(false)}}/>}
 <PhoneSettings store={store} user={user} setStore={setStore}/>
 <section className="personal-profile-card"><h3>授权班级</h3>{classes.length?<ul className="personal-class-list">{classes.map(c=><li key={c.id}><b>{c.name}</b><small>{c.id}</small></li>)}</ul>:<p className="muted">暂无授权班级</p>}</section>
 </div>;
}
