import {BookOpen, FileText, Eye} from 'lucide-react';
import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User} from './identity';
import {materialSections} from './course-materials';
import {isClassroomPromptShortcut} from './learning-notes';
import type {LearningNote} from './learning-notes';
import {PublishedLearningNoteView} from './published-learning-note-view';
import {SchoolSharedFlashcards} from './school-flashcards';
import './student-source-list.css';

type TeacherSupplement=Pick<LearningNote,'id'|'title'|'content'|'sourceMaterials'|'sourceVersions'|'courseId'|'courseName'|'material'|'book'|'chapter'|'sections'|'updatedAt'|'studioOutput'|'chatSnapshot'|'origin'|'studentScene'|'studentPrompts'|'attachments'>;
export function StudentSourceList({course,selected,onChange,onPreview,teacherNotes=[],store,user,setStore,notify}:{course:Course;selected:string[];onChange:(value:string[])=>void;onPreview:(material:string)=>void;teacherNotes?:TeacherSupplement[];store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void}){
 const [previewNote,setPreviewNote]=useState<TeacherSupplement|null>(null);
 const {books,unassigned}=materialSections(course),selection=new Set(selected);
 function notesForBook(book:{book:string;chapters:{chapter:string;files:string[]}[]},index:number){
  return teacherNotes.filter(note=>{
   const declaredBook=note.book||note.sections?.find(section=>section.book)?.book;
   if(declaredBook)return declaredBook===book.book;
   const declaredChapter=note.chapter||note.sections?.find(section=>section.chapter)?.chapter;
   if(declaredChapter)return book.chapters.some(chapter=>chapter.chapter===declaredChapter);
   const materials=note.sourceMaterials||(note.material?[note.material]:[]);
   if(materials.length)return book.chapters.some(chapter=>chapter.files.some(file=>materials.includes(file)));
   return index===0;
  });
 }
 function supplements(notes:TeacherSupplement[]){
  const visible=notes.filter(note=>!isClassroomPromptShortcut(note));
  return visible.length>0&&<div className="student-source-supplements"><div className="student-source-supplements-heading">教师补充资料</div>{visible.map(note=><div className="student-source-supplement" key={note.id}><span title={note.title}>{note.title}</span><button type="button" className="student-source-preview" onClick={()=>setPreviewNote(note)} aria-label={'预览教师补充资料：'+note.title}><Eye size={15} aria-hidden="true"/><span>预览</span></button></div>)}</div>;
 }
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
  {books.map((book,index)=><section className="student-source-group" key={book.book}>
   <h4><BookOpen size={16} aria-hidden="true"/><span>{book.book}</span></h4>
   {book.chapters.map(ch=><div className="student-source-chapter" key={ch.chapter}>
    {ch.files.length>1&&<label className="student-source-chapter-label"><input type="checkbox" checked={ch.files.every(m=>selection.has(m))} onChange={e=>toggle(ch.files,e.target.checked)}/>{ch.chapter}</label>}
    {ch.files.map(m=>row(m,ch.files.length===1?ch.chapter:undefined))}
   </div>)}
   {supplements(notesForBook(book,index))}
  </section>)}
  {!!unassigned.length&&<section className="student-source-group"><h4><BookOpen size={16} aria-hidden="true"/>其他资料</h4>{unassigned.map(m=>row(m))}{books.length===0&&supplements(teacherNotes)}</section>}
  {store.school?.role==='学生端'&&store.school.userId===user.id&&<SchoolSharedFlashcards me={store.school} store={store} user={user} setStore={setStore} notify={notify} courseId={course.id}/>}
  {previewNote&&<div className="overlay student-source-note-overlay" onMouseDown={event=>{if(event.target===event.currentTarget)setPreviewNote(null)}}><section className="modal student-source-note-preview" role="dialog" aria-modal="true" aria-label={'预览教师补充资料：'+previewNote.title}><header><div><small>教师补充资料</small><h2>{previewNote.title}</h2></div><button type="button" aria-label="关闭预览" onClick={()=>setPreviewNote(null)}>×</button></header><div className="student-source-note-preview-content learning-document-content"><PublishedLearningNoteView note={previewNote} store={store} user={user} setStore={setStore} notify={notify}/></div></section></div>}
 </div>;
}
