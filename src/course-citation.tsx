import {useState} from 'react';
import type {Course,Store} from './identity';
import {courseQAForCourse} from './identity';
import type {CourseCitation as Citation} from './market-conversations';
import {CourseDocumentPreview} from './course-document-ui';

export function CourseCitation({citation,course,store}:{citation:Citation;course?:Course;store:Store}){
 const [preview,setPreview]=useState(false);
 const material=citation.material;
 const available=!!course&&!!material&&course.materials.includes(material)&&course.materialAssets?.[material]?.id===citation.version;
 const qa=course&&citation.qaId?courseQAForCourse(store,course.id).find(q=>q.id===citation.qaId&&q.enabled):undefined;
 const revision=qa&&[qa,...qa.history].find(v=>String(v.version)===citation.version&&v.enabled);
 const label='来源 · '+citation.kind+' · '+citation.label;
 if(citation.kind==='问答库'&&revision)return <details className="course-citation"><summary>{label} · V{citation.version}</summary><strong>{revision.question}</strong><p>{revision.answer}</p></details>;
 return <div className="course-citation">
  {citation.kind==='课程资料'&&available?<button type="button" onClick={()=>setPreview(true)}>{label} · 查看原文</button>:<small className="muted">{label}{citation.kind==='课程资料'&&course?' · 原版本暂不可预览':''}</small>}
  {citation.kind==='会话附件'&&<small className="muted">可在本轮发送的附件中预览原文。</small>}
  {preview&&available&&course&&material&&<CourseDocumentPreview course={course} name={material} initialLabel={citation.section} onClose={()=>setPreview(false)}/>}
 </div>;
}
