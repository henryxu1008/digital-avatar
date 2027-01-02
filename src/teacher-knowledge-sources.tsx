import type {KnowledgeSourceType} from './personal-knowledge';

const sources:{type:KnowledgeSourceType;label:string;description:string;path:string;group?:string}[]=[
 {type:'课程资料',label:'课程资料',description:'从授权课程选择',path:'M4 6h7l2 2h7v11H4z M4 6V4h7l2 2'},
 {type:'上传文件',label:'本地文件',description:'上传教材与讲义',path:'M7 3h7l4 4v14H7z M14 3v5h4 M12 17v-6 M9 14l3-3 3 3'},
 {type:'手工文本',label:'手动录入',description:'编写教学知识条目',path:'M5 5h10 M5 10h7 M5 15h5 M13 17l6-6 2 2-6 6-3 1z'},
 {type:'学习笔记',label:'备课笔记',description:'引用已有笔记',group:'已有资料',path:'M6 4h13v16H6z M9 4v16 M12 9h4 M12 13h4'},
 {type:'学习产物',label:'教学产物',description:'引用已完成的成果',group:'已有资料',path:'M5 8h14v12H5z M8 8V5h8v3 M9 13h6 M9 16h4'}
];
export function TeacherKnowledgeSources({value,disabled,onChange,audience='teacher'}:{value:KnowledgeSourceType;disabled:boolean;onChange:(t:KnowledgeSourceType)=>void;audience?:'teacher'|'student'}){
 const label=(type:KnowledgeSourceType)=>audience==='teacher'?type==='上传文件'?'本地文件':type==='手工文本'?'手动录入':type==='学习笔记'?'备课笔记':type==='学习产物'?'教学产物':type:type==='上传文件'?'上传文件':type==='手工文本'?'手工文本':type;
 const description=(type:KnowledgeSourceType)=>type==='课程资料'?'从授权课程选择':type==='上传文件'?(audience==='teacher'?'上传教材与讲义':'上传个人资料'):type==='手工文本'?(audience==='teacher'?'编写教学知识条目':'录入个人知识内容'):type==='学习笔记'?'引用已有笔记':'引用已完成的成果';
 return <nav className="teacher-knowledge-nav" aria-label={audience==='teacher'?'教学资料来源':'学习资料来源'}>
  {sources.map(s=><div key={s.type}>{s.group&&s.type==='学习笔记'&&<div className="teacher-source-group">{s.group}</div>}
   <button type="button" disabled={disabled} aria-pressed={value===s.type} className={value===s.type?'active':''} onClick={()=>onChange(s.type)}>
    <span className="teacher-source-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={s.path}/></svg></span>
    <span><b>{label(s.type)}</b><small>{description(s.type)}</small></span>
   </button>
  </div>)}
 </nav>;
}
export function teacherSourceTitle(type:KnowledgeSourceType,audience:'teacher'|'student'='teacher'){
 if(audience==='student')return type;
 return sources.find(s=>s.type===type)?.label||type;
}
export function teacherSourceDescription(type:KnowledgeSourceType,audience:'teacher'|'student'='teacher'){
 return type==='课程资料'?'从授权课程中选择资料':type==='上传文件'?(audience==='teacher'?'上传本地教材、课件或讲义':'上传本地学习资料'):type==='手工文本'?(audience==='teacher'?'录入可复用的知识点、概念解释或教学问答':'录入可复用的学习内容或知识点'):type==='学习笔记'?'从本人已有笔记中选择':audience==='teacher'?'从已完成的教学成果中选择':'从已完成的学习成果中选择';
}
export function TeacherSourceMark({type,fileName}:{type:KnowledgeSourceType;fileName?:string}){
 const source=sources.find(s=>s.type===type);
 const file=type==='课程资料'&&!!fileName;
 return <span className="teacher-content-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={file?'M6 3h8l5 5v13H6z M14 3v6h5 M9 13h7 M9 17h5':source?.path}/></svg></span>;
}
