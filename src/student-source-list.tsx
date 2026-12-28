import {BookOpen, FileText, Eye} from 'lucide-react';
import type {Course} from './identity';
import {materialSections} from './course-materials';
import './student-source-list.css';

export function StudentSourceList({course,selected,onChange,onPreview}:{course:Course;selected:string[];onChange:(value:string[])=>void;onPreview:(material:string)=>void}){
 const {books,unassigned}=materialSections(course),selection=new Set(selected);
 function toggle(files:string[],checked:boolean){
  const group=new Set(files);
  onChange(checked?[...new Set([...selected,...files])]:selected.filter(m=>!group.has(m)));
 }
 function row(material:string,chapter?:string){
  const checked=selection.has(material);
  return <div className={'student-source-card'+(checked?' is-selected':'')} key={material}>
   <label className="student-source-select">
    <input type="checkbox" checked={checked} onChange={e=>toggle([material],e.target.checked)}/>
    <span className="student-source-text"><strong>{chapter||material}</strong></span>
   </label>
   <button type="button" className="student-source-preview" onClick={()=>onPreview(material)} aria-label={'预览 '+material}><Eye size={15}/><span>预览</span></button>
   {chapter&&<div className="student-source-filename" title={material}><FileText size={14} aria-hidden="true"/><span>{material}</span></div>}
  </div>;
 }
 return <div className="student-source-list">
  {!course.materials.length&&<p className="muted">暂无课程资料，请联系教师发布资料。</p>}
  {books.map(book=><section className="student-source-group" key={book.book}>
   <h4><BookOpen size={16} aria-hidden="true"/><span>{book.book}</span></h4>
   {book.chapters.map(ch=><div className="student-source-chapter" key={ch.chapter}>
    {ch.files.length>1&&<label className="student-source-chapter-label"><input type="checkbox" checked={ch.files.every(m=>selection.has(m))} onChange={e=>toggle(ch.files,e.target.checked)}/>{ch.chapter}</label>}
    {ch.files.map(m=>row(m,ch.files.length===1?ch.chapter:undefined))}
   </div>)}
  </section>)}
  {!!unassigned.length&&<section className="student-source-group"><h4><BookOpen size={16} aria-hidden="true"/>其他资料</h4>{unassigned.map(m=>row(m))}</section>}
 </div>;
}
