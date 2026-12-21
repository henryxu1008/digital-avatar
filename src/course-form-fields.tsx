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

export function AuthorizedClassesField({store,classes,value,onChange}:{store:Store;classes:Classroom[];value:string[];onChange:(value:string[])=>void}){
 const [query,setQuery]=useState(''),[selectedOnly,setSelectedOnly]=useState(false);
 const groups=new Map<string,Classroom[]>();
 for(const cls of classes){const path=organizationPath(store,cls.orgId)||'组织未配置';if((!selectedOnly||value.includes(cls.id))&&[cls.name,cls.id,path,...classTeacherNames(store,cls)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))groups.set(path,[...(groups.get(path)||[]),cls])}
 const toggle=(id:string)=>onChange(value.includes(id)?value.filter(x=>x!==id):[...value,id]);
 return <fieldset className="course-multi-class"><legend>关联班级 <span>已选 {value.length} 个</span></legend>
  <div className="course-multi-class-tools"><input aria-label="搜索授权班级" placeholder="搜索班级、编号、组织或教师" value={query} onChange={e=>setQuery(e.target.value)}/><button type="button" aria-pressed={selectedOnly} onClick={()=>setSelectedOnly(!selectedOnly)}>{selectedOnly?'查看全部':'仅看已选'}</button></div>
  <div className="course-multi-class-list">{[...groups].map(([path,rows])=><div key={path}><div className="course-multi-class-path">{path}</div>{rows.map(c=><label key={c.id} className="course-multi-class-option"><input type="checkbox" checked={value.includes(c.id)} onChange={()=>toggle(c.id)}/><span><strong>{c.name} · {c.id}</strong><small>授课教师：{classTeacherNames(store,c).join('、')||'未分配'} · 学生 {c.studentIds.length} 人</small></span></label>)}</div>)}{!groups.size&&<p className="muted">{classes.length?'没有匹配的班级。':'暂无授权班级，请联系管理员分配。'}</p>}</div>
  <small className="muted">可选择多个授权班级。创建后可在班级教学计划中分别设置开课和结课日期。</small>
 </fieldset>;
}
