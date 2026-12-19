import type {Classroom,Store} from './identity';
import {useState} from 'react';
import {organizationPath} from './organization-tree';
import {classTeacherIds,classTeacherNames} from './class-teachers';
import './course-form-fields.css';

export function currentAcademicYear(now=new Date()){
 const start=now.getFullYear()-(now.getMonth()<8?1:0);
 return `${start}–${start+1}`;
}

export function academicYearOptions(value:string,now=new Date()){
 const start=Number(currentAcademicYear(now).slice(0,4));
 const years=new Set([start-1,start,start+1]);
 const normalized=value.trim().replace(/[-—]/g,'–');
 if(/^\d{4}–\d{4}$/.test(normalized)&&Number(normalized.slice(5))===Number(normalized.slice(0,4))+1)years.add(Number(normalized.slice(0,4)));
 return [...years].sort((a,b)=>b-a).map(y=>`${String(y).padStart(4,'0')}–${String(y+1).padStart(4,'0')}`);
}

export function AcademicYearField({value,onChange}:{value:string;onChange:(value:string)=>void}){
 const normalized=value.trim().replace(/[-—]/g,'–');
 const common=academicYearOptions(''),options=academicYearOptions(value);
 const valid=options.includes(normalized),[expanded,setExpanded]=useState(()=>valid&&!common.includes(normalized));
 const latest=Number(currentAcademicYear().slice(0,4))+5;
 const starts=new Set(Array.from({length:latest-1899},(_,i)=>latest-i));
 if(valid)starts.add(Number(normalized.slice(0,4)));
 return <div className="academic-year-field">{expanded?<>
  <label className="field">学年起始年份<select aria-label="学年起始年份" value={valid?String(Number(normalized.slice(0,4))):''} onChange={e=>{const y=Number(e.target.value);if(y)onChange(`${String(y).padStart(4,'0')}–${String(y+1).padStart(4,'0')}`)}}>
   <option value="">请选择起始年份</option>{[...starts].sort((a,b)=>b-a).map(y=><option key={y} value={y}>{y} 年</option>)}
  </select></label>
  <div className="academic-year-preview"><span>{valid?`所选学年：${normalized}`:'选择起始年份后自动生成学年'}</span><button type="button" onClick={()=>setExpanded(false)}>返回常用学年</button></div>
 </>:<label className="field">学年<select aria-label="学年" value={valid?normalized:''} onChange={e=>{if(e.target.value==='__more__')setExpanded(true);else onChange(e.target.value)}}>
  <option value="">请选择学年</option>{options.map(y=><option key={y} value={y}>{y} 学年</option>)}<option value="__more__">更多学年…</option>
 </select></label>}</div>;
}

export function AuthorizedClassField({store,classes,value,onChange}:{store:Store;classes:Classroom[];value:string;onChange:(value:string)=>void}){
 const groups=new Map<string,Classroom[]>();
 for(const cls of classes){const path=organizationPath(store,cls.orgId)||'组织未配置';groups.set(path,[...(groups.get(path)||[]),cls])}
 const selected=classes.find(c=>c.id===value);
 return <div className="course-class-field"><label className="field">授权班级<select aria-label="授权班级" value={selected?.id||''} onChange={e=>onChange(e.target.value)} disabled={!classes.length}>
  <option value="">{classes.length?'请选择授权班级':'暂无授权班级'}</option>
  {[...groups].map(([path,rows])=><optgroup key={path} label={path}>{rows.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</optgroup>)}
 </select></label>
 {selected?<div className="course-class-context"><strong>{selected.name} · {selected.id}</strong><span>所属组织：{organizationPath(store,selected.orgId)||'未配置'}</span><span>授课教师：{classTeacherIds(selected).length?classTeacherNames(store,selected).join('、'):'未分配'} · 学生 {selected.studentIds.length} 人</span></div>:
  <small className="muted">{classes.length?'按组织路径分组，班级编号用于区分同名班级。':'请联系管理员分配授课班级。'}</small>}
 </div>;
}
