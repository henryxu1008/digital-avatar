import {faqRows,newEditionId,useSchoolEditions} from './school-editions';
import {useRef,useState} from 'react';
import type {CourseQA,Store,User} from './identity';
import {scopedState,teacherCourseQA,saveCourseQA,removeCourseQA,courseQAReferenced,canManageSharedCourseQA,normalizeCourseQAQuestion} from './identity';
import {courseDisplayLabel} from './course-display';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {teacherCourseQARequests,handleCourseQARequests} from './course-qa-requests';
import {ModelTestResponse} from './model-test-response';
import {editableHtmlToMarkdown} from './editable-markdown';
import './course-qa.css';

type Scope='course'|'class';
type Draft={id?:string;question:string;answer:string;tags:string;enabled:boolean;scope:Scope};
const blank=(scope:Scope):Draft=>({question:'',answer:'',tags:'',enabled:true,scope});
function tidyAnswer(value:string){
 return value.replace(/\r\n?/g,'\n').split('\n').map(line=>{
  const trimmed=line.trim();if(!trimmed)return '';
  const heading=trimmed.match(/^(?:#{1,6}\s*|\d+[.)、]\s+\*\*)(.+?)(?:\*\*)?$/);
  if(heading)return `【${heading[1].replace(/\*\*/g,'').trim()}】`;
  return line.replace(/\*\*(.+?)\*\*/g,'$1').replace(/__(.+?)__/g,'$1').replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,'$1$2').replace(/`([^`\n]+)`/g,'$1').replace(/^(\s*)[-*+]\s+/,'$1• ').replace(/[ \t]+$/,'');
 }).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}

export type TeachingQASeed={question:string;answer:string;source:string;requestIds?:string[];courseId?:number;items?:{question:string;answer:string}[];scope?:'class'|'course'};
export function CourseQAPanel({store:base,user,courseId,onCourse,setStore,notify,reference,seedDraft}:{store:Store;user:User;courseId:number;onCourse:(id:number)=>void;setStore:(next:Store)=>void;notify:(msg:string)=>void;reference?:{id:string;version:number};seedDraft?:TeachingQASeed}){
 const remote=useSchoolEditions(base.school,courseId,'faq',notify);
 const store=faqRows(base,courseId,remote.rows);
 const opened=useRef(store.school),itemId=useRef(''),answerEdited=useRef(false);
 const courses=scopedState(store,user).courses;
 const course=courses.find(c=>c.id===courseId)||courses[0];
 const groupKey=(c:typeof courses[number])=>c.courseGroupId?'group:'+JSON.stringify([c.courseGroupId,store.school?c.semester:'']):'id:'+c.id;
 const groups=courses.filter((c,i)=>courses.findIndex(x=>groupKey(x)===groupKey(c))===i);
 const members=course?courses.filter(c=>groupKey(c)===groupKey(course)):[];
 const initialReference=reference?teacherCourseQA(store,user,courseId).find(x=>x.id===reference.id):undefined;
 const initialScope:Scope=seedDraft?.scope==='class'?'class':initialReference?(initialReference.scope==='course'?'course':'class'):course&&!canManageSharedCourseQA(store,user,course.id)?'class':'course';
 const [scope,setScope]=useState<Scope>(initialScope);
 const [query,setQuery]=useState(''),[tag,setTag]=useState('全部'),[status,setStatus]=useState('全部');
 const [draft,setDraft]=useState<Draft|null>(()=>seedDraft&&course?{...blank(initialScope),question:seedDraft.question.slice(0,300),answer:tidyAnswer(seedDraft.answer).slice(0,5000),enabled:false}:null);
 const [history,setHistory]=useState<CourseQA|null>(initialReference||null);
 const [error,setError]=useState(''),[page,setPage]=useState(1);
 const [referencedVersion,setReferencedVersion]=useState(reference?.version);
 const [draftSource,setDraftSource]=useState(seedDraft?.source||'');
 const baseline=useRef(JSON.stringify(draft)),draftCourse=useRef<number|undefined>(draft?course?.id:undefined);
 const remaining=useRef(seedDraft?.items?.slice(1)??[]);
 const requestIds=useRef<string[]>(seedDraft?.requestIds||[]);
 const begin=(value:Draft,keepRequests=false)=>{answerEdited.current=false;opened.current=store.school;itemId.current=value.id||'';const formatted={...value,answer:tidyAnswer(value.answer)};setError('');if(!keepRequests){setDraftSource('');requestIds.current=[];remaining.current=[]}baseline.current=JSON.stringify(formatted);draftCourse.current=course?.id;setDraft(formatted)};
 const close=()=>{if(draft&&(remaining.current.length||JSON.stringify(draft)!==baseline.current)&&!window.confirm('放弃尚未保存的问答修改？'))return;remaining.current=[];setDraft(null)};
 const dialog=useDialogKeyboard(!!draft||!!history,()=>{if(draft)close();else setHistory(null)});
 const allRows=course?teacherCourseQA(store,user,course.id):[];
 const rows=allRows.filter(x=>scope==='course'?x.scope==='course':x.scope!=='course');
 const sharedEditable=!!course&&canManageSharedCourseQA(store,user,course.id);
 const imported=new Set(remote.rows.filter(row=>row.readOnly).map(row=>row.id));
 const editable=scope==='class'||sharedEditable;
 const tags=[...new Set(rows.flatMap(x=>x.tags))];
 const filtered=rows.filter(x=>(status==='全部'||(x.enabled?'启用':'停用')===status)&&(tag==='全部'||x.tags.includes(tag))&&[x.question,x.answer,...x.tags].join(' ').includes(query.trim()));
 const reset=()=>{setQuery('');setTag('全部');setStatus('全部');setPage(1);setReferencedVersion(undefined)};
 const changeCourse=(id:number)=>{onCourse(id);reset();setHistory(null)};
 const changeScope=(value:Scope)=>{setScope(value);reset()};
 const commit=async(next:Store,editing=false)=>{
  if(next===store||!course){notify('未保存，请检查权限、重复问题及必填内容');return false}
  if(store.school){
   const prior=store.courseQA??[],fresh=next.courseQA??[];
   const saved=fresh.find(x=>!prior.includes(x)),item=saved??prior.find(x=>!fresh.includes(x));
   if(!item)return false;
   if(item.answer.length>2000){notify('标准答案最多 2000 字，请精简后保存。');return false}
   const old=prior.find(x=>x.id===item.id);
   const id=old?.id??(editing?(itemId.current||=newEditionId()):newEditionId());
   const {question,answer,enabled,tags,scope='class'}=item;
   if(!await remote.commit(editing?opened.current:store.school,id,old?.version??0,{kind:'faq',question,answer,enabled,tags,scope},!saved,
    undefined,editing&&saved&&enabled?requestIds.current:undefined))return false;
  }else setStore(next);
  notify('已保存');return true;
 };
 const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(page,pages),shown=filtered.slice((currentPage-1)*10,currentPage*10);
 const duplicate=draft?allRows.find(x=>x.id!==draft.id&&(x.scope==='course'?'course':'class')===draft.scope&&normalizeCourseQAQuestion(x.question)===normalizeCourseQAQuestion(draft.question)&&!!normalizeCourseQAQuestion(draft.question)):undefined;
 const sharedMatch=draft?.scope==='class'&&!draft.id?allRows.find(x=>x.scope==='course'&&x.enabled&&normalizeCourseQAQuestion(x.question)===normalizeCourseQAQuestion(draft.question)&&!!normalizeCourseQAQuestion(draft.question)):undefined;
 const edit=(x:CourseQA)=>begin({id:x.id,question:x.question,answer:x.answer,tags:x.tags.join('、'),enabled:x.enabled,scope});
 const save=async()=>{
  if(!draft||!course||draftCourse.current!==course.id){notify('课程已切换或失去授权，请重新打开问答');return}
  const answer=tidyAnswer(draft.answer);if(!draft.question.trim()||!answer.trim()){setError('请填写问题和标准答案。');return}
  if(answer.length>(store.school?2000:5000)){setError('标准答案最多 '+(store.school?2000:5000)+' 字，请精简后保存。');return}
  if(duplicate){setError('当前范围已存在相同问题，请编辑原问答。');return}
  let next=saveCourseQA(store,user,course.id,{...draft,answer,tags:draft.tags.split(/[、，,]/)});
  if(next!==store&&draft.enabled&&requestIds.current.length){
   const allowed=new Set(teacherCourseQARequests(next,user,course.id,draft.scope==='course').flatMap(g=>g.ids));
   const ids=requestIds.current.filter(id=>allowed.has(id));
   if(ids.length)next=handleCourseQARequests(next,user,course.id,ids);
  }
  if(await commit(next,true)){requestIds.current=[];setScope(draft.scope);reset();const next=remaining.current.shift();if(next)begin({...blank(draft.scope),...next,enabled:false},true);else setDraft(null)}
 };
 const copyShared=(x:CourseQA)=>{
  if(!course)return;
  if(allRows.some(r=>r.scope==='course'&&r.question===x.question)){notify('课程共享库已存在相同问题');return}
  if(window.confirm('复制到课程共享库？原班级问答将保留。'))commit(saveCourseQA(store,user,course.id,{scope:'course',question:x.question,answer:x.answer,tags:x.tags,enabled:x.enabled}));
 };
 return <>
  <div className="heading"><div><h1>问答库</h1><p>维护课程共享问答，必要时为班级设置专用答案。</p></div>{course&&editable&&<button className="primary" onClick={()=>begin(blank(scope))}>＋ 新增问答</button>}</div>
  {!course?<section className="empty">暂无授权课程</section>:<section className="table-wrap course-admin-table">
   <div className="course-list-toolbar">
    <select aria-label="问答所属课程" value={groupKey(course)} onChange={e=>{const c=groups.find(g=>groupKey(g)===e.target.value);if(c)changeCourse(c.id)}}>
     {groups.map(c=><option key={groupKey(c)} value={groupKey(c)}>{c.name} · {c.academicYear||'未设置学年'} {c.semester||''}</option>)}
    </select>
    <div className="course-filters"><input aria-label="搜索问答" placeholder="搜索问题、答案或标签" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
     <select aria-label="问答标签" value={tag} onChange={e=>{setTag(e.target.value);setPage(1)}}><option value="全部">全部标签</option>{tags.map(t=><option key={t}>{t}</option>)}</select>
     <select aria-label="问答状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}>{['全部','启用','停用'].map(t=><option key={t}>{t}</option>)}</select>
    </div>
   </div>
   <div className="qa-scope-bar" style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',margin:'14px 0'}}>
    <button className={scope==='course'?'primary':''} onClick={()=>changeScope('course')}>课程共享</button>
    <button className={scope==='class'?'primary':''} onClick={()=>changeScope('class')}>班级专用</button>
    {scope==='class'?<select aria-label="问答所属班级" value={course.id} onChange={e=>changeCourse(Number(e.target.value))}>{members.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select>:<span className="muted">适用于关联班级</span>}
   </div>
   {scope==='course'&&!sharedEditable&&<p className="muted">当前账号未获得全部关联班级授权，课程共享问答仅可查看。</p>}
   <table><thead><tr><th>问题</th><th>标签</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>{shown.map(x=><tr key={x.id}>
    <td><strong>{x.question}</strong><p className="qa-answer-preview">{tidyAnswer(x.answer)}</p></td><td>{x.tags.join('、')||'—'}</td><td>V{x.version}</td><td>{x.enabled?'启用':'停用'}</td>
    <td><div className="actions">
     {editable&&!imported.has(x.id)&&<button onClick={()=>edit(x)}>编辑</button>}
     <button disabled={imported.has(x.id)} title={imported.has(x.id)?'校方问答由发布方维护':undefined} onClick={()=>{setReferencedVersion(undefined);setHistory(x)}}>版本记录</button>
     {editable&&!imported.has(x.id)&&<><button onClick={()=>commit(saveCourseQA(store,user,course.id,{...x,enabled:!x.enabled}))}>{x.enabled?'停用':'启用'}</button>
      <button disabled={courseQAReferenced(store,user,course.id,x.id)} title={courseQAReferenced(store,user,course.id,x.id)?'已有答疑引用，请停用以保留版本':'删除问答及版本记录'} onClick={()=>{if(window.confirm('确认删除该问答及版本记录？'))commit(removeCourseQA(store,user,course.id,x.id))}}>删除</button></>}
     {scope==='class'&&sharedEditable&&!imported.has(x.id)&&<button onClick={()=>copyShared(x)}>复制到共享库</button>}
    </div></td>
   </tr>)}</tbody></table>
   {pages>1&&<div className="teacher-course-pagination"><span>第 {currentPage} / {pages} 页 · 共 {filtered.length} 条</span><button disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
   {!filtered.length&&<div className="empty">{rows.length?'没有匹配的问答':scope==='course'?'暂无课程共享问答。已有班级问答可复制到共享库。':'暂无该班级专用问答。'}</div>}
  </section>}
  {draft&&course&&<div className="overlay" onClick={close}><div ref={dialog} className="modal course-qa-edit-modal" role="dialog" aria-modal="true" aria-label="课程问答配置" onClick={e=>e.stopPropagation()}>
   <div className="course-qa-edit-head"><div><span>课程问答库</span><h2>{draft.id?'编辑问答':'新增问答'}</h2><p>整理可复用的标准答案，学生在课堂答疑中可直接检索。</p></div><button type="button" aria-label="关闭问答配置" onClick={close}>×</button></div>
   <div className="course-qa-edit-meta">{!draft.id&&<label className="field">适用范围<select value={draft.scope} onChange={e=>{setDraft({...draft,scope:e.target.value as Scope});setError('')}}><option value="course" disabled={!sharedEditable}>课程共享</option><option value="class">班级专用</option></select></label>}<span className="course-qa-scope-pill">{draft.scope==='course'?'课程共享 · 关联班级可使用':'班级专用 · '+courseDisplayLabel(store,course)}</span>{requestIds.current.length>0&&<span className="course-qa-review-hint">保存并启用后会标记对应疑问已处理</span>}</div>
   {!!remaining.current.length&&<p>本条保存后继续核对其余 {remaining.current.length} 条问答。</p>}
   {draftSource&&<details className="course-qa-source"><summary>核对资料来源</summary><p>{draftSource}</p></details>}
   <div className="course-qa-edit-fields"><label className="field course-qa-question-field"><span>问题</span><input data-dialog-initial-focus maxLength={300} placeholder="输入学生可能提出的问题" value={draft.question} onChange={e=>setDraft({...draft,question:e.target.value})}/></label><label className="field course-qa-tags-field"><span>标签 <small>用逗号分隔，可留空</small></span><input maxLength={300} placeholder="例如：公共物品、外部性" value={draft.tags} onChange={e=>setDraft({...draft,tags:e.target.value})}/></label></div>
   <section className="course-qa-answer-section"><div className="course-qa-answer-heading"><div><b>标准答案</b><small>会话回复样式 · 点击正文直接编辑</small></div><span>{draft.answer.length}/{store.school?2000:5000}</span></div><div className="course-qa-answer-surface" onInputCapture={()=>{answerEdited.current=true}}><ModelTestResponse className="course-qa-answer-editor" text={draft.answer} organize editable editorElement={el=>el?.setAttribute('aria-label','标准答案，可直接编辑')} onEdit={element=>{if(!answerEdited.current)return;answerEdited.current=false;const answer=editableHtmlToMarkdown(element);setDraft(current=>current?{...current,answer}:current)}}/></div></section>
   <label className="course-qa-enable"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/><span><b>启用问答</b><small>启用后，学生可在课堂答疑中使用此答案</small></span></label>
   {duplicate&&<div className="course-qa-inline-message" role="status">已存在相同问题 · V{duplicate.version} · {duplicate.enabled?'启用':'停用'} {(!draft.id&&!imported.has(duplicate.id)&&(!duplicate.scope||duplicate.scope==='class'||sharedEditable))&&<button type="button" onClick={()=>{if(window.confirm('打开已有问答编辑？当前草稿内容将被替换。')){const next:Draft={id:duplicate.id,scope:draft.scope,question:duplicate.question,answer:duplicate.answer,tags:duplicate.tags.join('、'),enabled:duplicate.enabled};begin(next,true)}}}>编辑已有问答</button>}</div>}
   {sharedMatch&&!duplicate&&<div className="course-qa-inline-message" role="status">课程共享库已有相同问题 · V{sharedMatch.version}。班级专用答案保存启用后将优先使用。</div>}
   {error&&<p className="course-qa-error" role="alert">{error}</p>}<div className="course-qa-edit-footer"><span>问题与答案保存为同一版本，之后可在版本记录中查看。</span><div><button type="button" onClick={close}>取消</button><button type="button" className="primary" onClick={save}>保存问答</button></div></div>
  </div></div>}
  {history&&course&&allRows.some(r=>r.id===history.id)&&<div className="overlay" onClick={()=>setHistory(null)}><div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="问答版本记录" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2>版本记录</h2><button onClick={()=>setHistory(null)}>×</button></div>
   {[history,...history.history].sort((a,b)=>Number(b.version===referencedVersion)-Number(a.version===referencedVersion)).map(v=><div className="qa-version" key={v.version}><div><b>V{v.version}{v.version===referencedVersion?' · 对话引用版本':''}</b><small>{new Date(v.updatedAt).toLocaleString()} · {v.enabled?'启用':'停用'}</small></div><strong>{v.question}</strong><p>{tidyAnswer(v.answer)}</p></div>)}
   <div className="modal-actions"><button onClick={()=>setHistory(null)}>关闭</button></div>
  </div></div>}
 </>;
}
