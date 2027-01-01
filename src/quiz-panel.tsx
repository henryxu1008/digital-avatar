import {bankRows,editionQuestion,newEditionId,useSchoolEditions} from './school-editions';
import {QuestionAnswer} from './remote-teaching/QuestionAnswer';
import {quizAttemptExpectedAnswer,quizAttemptIsCorrect} from './quiz-attempt.ts';
import {isCalculationAnswer,validStructuredAnswer,shuffled} from '../shared/question-types.ts';
import {QuizHistoryPanel} from './quiz-history-panel';
import {saveArtifact} from './learning-artifacts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {schoolQuizInput,submitPractice,type useSchoolPractice} from './school-practice';
import {errorMessage} from './remote-teaching/client';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {scopedState} from './identity';
import {teacherQuestions,saveQuestion,removeQuestion,studentQuestions,submitQuiz,visibleQuizAttempts,quizSummary,sharedQuizMaterials,quizIsAutoGradable,quizSelfTestEnabled,quizAssignmentEnabled,quizType,quizTypes} from './course-quiz';
import type {QuizInput,QuizType} from './course-quiz';
import './course-quiz-admin.css';
type Props={store:Store;user:User;courseId:number;setStore:(s:Store)=>void;notify:(s:string)=>void;seedDraft?:{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number;type?:QuizType;correctAnswers?:number[];answer?:string};onAssignQuestion?:(question:{id:string;version:number;point:string})=>void;onPublishQuizQuestion?:(question:{id:string;version:number;point:string})=>void};
const blank=():QuizInput=>({point:'',material:'',question:'',type:'单选题',options:['','','',''],matchingLeft:['','',''],matchingRight:['','',''],blankAnswers:[],tolerance:0,correct:0,correctAnswers:[],answer:'',explanation:'',enabled:false,selfTestEnabled:false,assignmentEnabled:false});
const PAGE_SIZE=8;
export function TeacherQuiz({store:base,user,courseId,setStore,notify,seedDraft,onAssignQuestion,onPublishQuizQuestion}:Props){
 const remote=useSchoolEditions(base.school,courseId,'quiz',notify);
 const store=bankRows(base,courseId,remote.rows);
 const opened=useRef(store.school),itemId=useRef('');
 const course=scopedState(store,user).courses.find(c=>c.id===courseId),materials=course?sharedQuizMaterials(store,course.id):[];
 const initial=seedDraft&&materials.includes(seedDraft.material)?{...blank(),...seedDraft,type:seedDraft.type||'单选题',correct:seedDraft.correct??-1,correctAnswers:seedDraft.correctAnswers||[],answer:seedDraft.answer||'',question:seedDraft.question.slice(0,500),explanation:seedDraft.explanation.slice(0,2000)}:null;
 const [draft,setDraft]=useState<QuizInput|null>(initial),[query,setQuery]=useState(''),[typeFilter,setTypeFilter]=useState<'全部'|QuizType>('全部'),[statusFilter,setStatusFilter]=useState<'全部'|'已启用'|'已停用'>('全部'),[source,setSource]=useState(seedDraft?.material||''),[page,setPage]=useState(0);
 const baseline=useRef(JSON.stringify(initial));
 const begin=(value:QuizInput)=>{opened.current=store.school;itemId.current=value.id||'';const type=quizType(value),normalized={...value,selfTestEnabled:value.selfTestEnabled??(value.enabled&&quizIsAutoGradable(type)),assignmentEnabled:value.assignmentEnabled??value.enabled};baseline.current=JSON.stringify(normalized);setSource('');setDraft(normalized)};
 const close=()=>{if(draft&&JSON.stringify(draft)!==baseline.current&&!window.confirm('放弃尚未保存的题目修改？'))return;setDraft(null)};
 const dialog=useDialogKeyboard(!!draft,close);
 if(!course)return <section className="empty">暂无授权课程</section>;
 const imported=new Set(remote.rows.filter(row=>row.readOnly).map(row=>row.id));
 const allRows=teacherQuestions(store,user,course.id),availableTypes=quizTypes.filter(type=>allRows.some(x=>quizType(x)===type));
 const rows=allRows.filter(x=>(typeFilter==='全部'||quizType(x)===typeFilter)&&(statusFilter==='全部'||(statusFilter==='已启用')===!!x.enabled)&&[x.question,x.point,quizType(x)].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const pageCount=Math.max(1,Math.ceil(rows.length/PAGE_SIZE)),currentPage=Math.min(page,pageCount-1),pageRows=rows.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE);
 const filtersActive=!!query.trim()||typeFilter!=='全部'||statusFilter!=='全部';
 const clearFilters=()=>{setQuery('');setTypeFilter('全部');setStatusFilter('全部');setPage(0)};
 const commit=async(input:QuizInput,success='题目已保存',editing=false)=>{
  const next=saveQuestion(store,user,course.id,input);
  if(next===store){notify('请检查课程权限、题型答案、重复题目及必填字段');return false}
  if(store.school){
   const row=next.quizQuestions?.find(x=>x.courseId===course.id&&(input.id?x.id===input.id:!store.quizQuestions?.some(old=>old.id===x.id)));
   if(!row)return false;
   const id=input.id||(itemId.current||=newEditionId()),prior=remote.rows.find(r=>r.id===id)?.version??0;
   if(!await remote.commit(editing?opened.current:store.school,id,prior,editionQuestion(row,id,prior+1)))return false;
  }else setStore(next);
  notify(success);return true;
 };
 const remove=async(q:ReturnType<typeof teacherQuestions>[number])=>{
  if(!window.confirm('确认从课程题库中删除这道题？已有答题记录和已布置作业会保留。'))return;
  if(store.school){
   if(!await remote.commit(store.school,q.id,q.version,editionQuestion(q,q.id,q.version+1),true))return;
  }else{
   const next=removeQuestion(store,user,course.id,q.id);
   if(next===store){notify('删除失败，请检查课程授权。');return}
   setStore(next);
  }
  notify('题目已删除');
 };
 const changeType=(type:QuizType)=>setDraft(d=>d?{...d,type,selfTestEnabled:quizIsAutoGradable(type)?d.selfTestEnabled:false,options:type==='判断题'?['正确','错误']:['单选题','多选题','排序题'].includes(type)?(d.options?.length?d.options:['','','','']):[],matchingLeft:d.matchingLeft?.length?d.matchingLeft:['','',''],matchingRight:d.matchingRight?.length?d.matchingRight:['','',''],blankAnswers:[],materialText:undefined,tolerance:0,correct:0,correctAnswers:type==='排序题'?(d.options||[]).map((_,i)=>i):type==='连线题'?(d.matchingLeft||['','','']).map((_,i)=>i):[],answer:''}:d);
 const autoGradable=draft?quizIsAutoGradable(quizType(draft)):false;
 return <section className="table-wrap course-quiz-admin"><div className="course-list-toolbar"><h2>课程题库</h2><div className="course-filters quiz-admin-filters"><select aria-label="按题型筛选" value={typeFilter} onChange={e=>{setTypeFilter(e.target.value as '全部'|QuizType);setPage(0)}}><option value="全部">全部题型</option>{availableTypes.map(type=><option key={type} value={type}>{type}</option>)}</select><select aria-label="按状态筛选" value={statusFilter} onChange={e=>{setStatusFilter(e.target.value as '全部'|'已启用'|'已停用');setPage(0)}}><option value="全部">全部状态</option><option value="已启用">已启用</option><option value="已停用">已停用</option></select><input aria-label="搜索题目" placeholder="搜索知识点或题目" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><span className="quiz-filter-count">{rows.length} / {allRows.length} 题</span>{filtersActive&&<button type="button" className="quiz-filter-clear" onClick={clearFilters}>清除</button>}<button className="primary" onClick={()=>begin(blank())}>＋ 新增题目</button></div></div><p className="muted">每道题可单独设置使用场景：开放自测的客观题会自动判分；布置作业后，主观题由教师批阅。</p><table><thead><tr><th>题目</th><th>题型</th><th>知识点</th><th>版本</th><th>使用场景</th><th>操作</th></tr></thead><tbody>{pageRows.map(q=>{const auto=quizIsAutoGradable(quizType(q)),selfTest=quizSelfTestEnabled(q),assignment=quizAssignmentEnabled(q),enableDefaults=!(q.selfTestEnabled||q.assignmentEnabled);return <tr key={q.id}><td><span className="quiz-question-clamp" title={q.question}>{q.question}</span></td><td>{quizType(q)}</td><td>{q.point}</td><td>V{q.version}</td><td>{!q.enabled?<span>未启用</span>:<span>{selfTest?'自测已开放':''}{selfTest&&assignment?' · ':''}{assignment?'作业可引用':''}{!selfTest&&!assignment?'已启用 · 未开放用途':''}</span>}</td><td><div className="actions"><button disabled={imported.has(q.id)} title={imported.has(q.id)?'校方导入题目由发布方维护':undefined} onClick={()=>begin({...q,type:quizType(q),options:[...(q.options||[])],correctAnswers:[...(q.correctAnswers??(q.type==='多选题'?[q.correct]:[]))],answer:q.answer||''})}>编辑</button><button disabled={imported.has(q.id)} onClick={()=>commit({...q,type:quizType(q),enabled:!q.enabled,...(!q.enabled&&enableDefaults?{selfTestEnabled:auto,assignmentEnabled:true}:{})},q.enabled?'题目已停用':'题目已启用')}>{q.enabled?'停用':'启用'}</button>{onAssignQuestion&&<button disabled={!quizAssignmentEnabled(q)} title={quizAssignmentEnabled(q)?'':'请先启用题目并允许布置作业'} onClick={()=>onAssignQuestion({id:q.id,version:q.version,point:q.point})}>布置作业</button>}{onPublishQuizQuestion&&<button type="button" className="quiz-publish-test" disabled={!quizAssignmentEnabled(q)} title={quizAssignmentEnabled(q)?'':'请先启用题目并允许布置作业'} onClick={()=>onPublishQuizQuestion({id:q.id,version:q.version,point:q.point})}>发布测验</button>}<button className="danger" disabled={imported.has(q.id)} onClick={()=>void remove(q)}>删除</button></div></td></tr>})}</tbody></table>{!rows.length&&<div className="empty quiz-filter-empty">{allRows.length?(filtersActive?<>没有符合条件的题目。 <button type="button" onClick={clearFilters}>清除筛选</button></>:`当前课程还没有题目。`):`当前课程还没有题目。`}</div>}<div className="quiz-pagination" role="navigation" aria-label="题库分页"><span>显示 {rows.length?currentPage*PAGE_SIZE+1:0}–{Math.min((currentPage+1)*PAGE_SIZE,rows.length)} 条，共 {rows.length} 道</span><div><button type="button" aria-label="上一页" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>上一页</button><span aria-live="polite">第 {currentPage+1} / {pageCount} 页</span><button type="button" aria-label="下一页" disabled={currentPage>=pageCount-1} onClick={()=>setPage(currentPage+1)}>下一页</button></div></div>{draft&&<div className="overlay" onClick={close}><div ref={dialog} className="modal quiz-edit-modal" role="dialog" aria-modal="true" aria-label="配置题库题目" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>{draft.id?'编辑题目':'新增题目'}</h2><p className="muted">题库是否启用与题目用途分别设置；请至少选择一个使用场景。</p></div><button aria-label="关闭题目编辑" onClick={close}>×</button></div>{source&&<p className="muted">来自资料：{source}。请核对题干、答案与解析。</p>}<label className="field">题型<select value={quizType(draft)} onChange={e=>changeType(e.target.value as QuizType)}>{quizTypes.map(type=><option key={type}>{type}</option>)}</select></label><label className="field">知识点<input maxLength={100} value={draft.point} onChange={e=>setDraft({...draft,point:e.target.value})}/></label><label className="field">关联资料<select value={draft.material||''} onChange={e=>setDraft({...draft,material:e.target.value})}><option value="">不指定</option>{materials.map(m=><option key={m}>{m}</option>)}</select></label><label className="field">题干<textarea aria-label="题干" maxLength={draft.type==='材料分析题'?6000:500} value={draft.question} onChange={e=>setDraft({...draft,question:e.target.value})}/></label>{(draft.type==='单选题'||draft.type==='多选题')&&<fieldset className="quiz-option-set"><legend>选项与标准答案</legend>{(draft.options||[]).map((option,index)=><div className="quiz-option-row" key={index}><label className="field">选项 {String.fromCharCode(65+index)}<input maxLength={200} value={option} onChange={e=>setDraft({...draft,options:(draft.options||[]).map((old,i)=>i===index?e.target.value:old)})}/></label>{draft.type==='多选题'?<label className="quiz-answer-choice"><input type="checkbox" checked={(draft.correctAnswers||[]).includes(index)} onChange={e=>setDraft({...draft,correctAnswers:e.target.checked?[...new Set([...(draft.correctAnswers||[]),index])]: (draft.correctAnswers||[]).filter(i=>i!==index)})}/>正确项</label>:<label className="quiz-answer-choice"><input type="radio" name="teacher-quiz-correct" checked={draft.correct===index} onChange={()=>setDraft({...draft,correct:index})}/>正确答案</label>}{(draft.options||[]).length>2&&<button type="button" className="quiz-option-remove" onClick={()=>setDraft({...draft,options:draft.options!.filter((_,i)=>i!==index),correct:Math.max(0,draft.correct>=index?draft.correct-1:draft.correct),correctAnswers:(draft.correctAnswers||[]).filter(i=>i!==index).map(i=>i>index?i-1:i)})}>移除</button>}</div>)}{(draft.options||[]).length<6&&<button type="button" onClick={()=>setDraft({...draft,options:[...(draft.options||[]),'']})}>＋ 添加选项</button>}</fieldset>}{draft.type==='判断题'&&<fieldset className="quiz-option-set"><legend>标准答案</legend>{['正确','错误'].map((option,index)=><label className="source" key={option}><input type="radio" name="teacher-quiz-correct" checked={draft.correct===index} onChange={()=>setDraft({...draft,correct:index})}/>{option}</label>)}</fieldset>}{draft.type==='排序题'&&<label className="field">题目条目（每行一项，学生将自行排序）<textarea rows={5} value={(draft.options||[]).join('\n')} onChange={e=>{const options=e.target.value.split(/\r?\n/).slice(0,10);setDraft({...draft,options,correctAnswers:options.map((_,i)=>i)})}}/></label>}{draft.type==='连线题'&&<fieldset className="quiz-option-set"><legend>连线项目与答案</legend><label className="field">左侧项目（每行一项）<textarea rows={4} value={(draft.matchingLeft||[]).join('\n')} onChange={e=>{const matchingLeft=e.target.value.split(/\r?\n/).slice(0,10),matchingRight=draft.matchingRight||[];setDraft({...draft,matchingLeft,correctAnswers:matchingLeft.map((_,i)=>Math.min(i,Math.max(0,matchingRight.length-1)))})}}/></label><label className="field">右侧答案（每行一项）<textarea rows={4} value={(draft.matchingRight||[]).join('\n')} onChange={e=>{const matchingRight=e.target.value.split(/\r?\n/).slice(0,10),matchingLeft=draft.matchingLeft||[];setDraft({...draft,matchingRight,correctAnswers:matchingLeft.map((_,i)=>Math.min(i,Math.max(0,matchingRight.length-1)))})}}/></label><div>{(draft.matchingLeft||[]).map((left,i)=><label className="field" key={i}>{left||`左侧 ${i+1} 对应`}<select value={(draft.correctAnswers||[])[i]??''} onChange={e=>setDraft({...draft,correctAnswers:(draft.matchingLeft||[]).map((_,j)=>j===i?Number(e.target.value):(draft.correctAnswers||[])[j]??0)})}><option value="">选择对应项</option>{(draft.matchingRight||[]).map((right,j)=><option key={j} value={j}>{right||`右侧 ${j+1}`}</option>)}</select></label>)}</div></fieldset>}{draft.type==='材料分析题'&&<label className="field">阅读材料（引用资料时必填）<textarea maxLength={6000} rows={4} value={draft.materialText??''} onChange={e=>setDraft({...draft,materialText:e.target.value})}/></label>}
 {draft.type==='计算题'&&<label className="field">允许误差（数值答案）<input type="number" min="0" max="1000000" step="any" value={draft.tolerance||0} onChange={e=>setDraft({...draft,tolerance:Number(e.target.value)||0})}/></label>}{draft.type==='填空题'&&<label className="field">多空答案（每行对应一空，多个可接受写法用 | 分隔）<textarea rows={3} value={(draft.blankAnswers||[]).map(row=>row.join('|')).join('\n')} onChange={e=>{const blankAnswers=e.target.value.split(/\r?\n/).map(line=>line.split('|'));setDraft({...draft,blankAnswers:e.target.value?blankAnswers:[]})}} placeholder="例如：GDP | 国内生产总值；另一个空另起一行"/></label>}{['填空题','简答题','论述题','案例分析题','计算题','材料分析题'].includes(quizType(draft))&&<label className="field">{draft.type==='填空题'?'标准答案（每行填写一种可接受写法）':draft.type==='计算题'?'数值参考答案':'参考答案与评分要点'}<textarea maxLength={6000} rows={4} value={draft.answer||''} placeholder={draft.type==='填空题'?'例如：公共物品\n公共品':'写出参考答案及评分要点'} onChange={e=>setDraft({...draft,answer:e.target.value})}/></label>}<label className="field">{['简答题','论述题','案例分析题','材料分析题'].includes(quizType(draft))?'评分标准与讲解':'答案解析'}<textarea maxLength={2000} rows={3} value={draft.explanation} onChange={e=>setDraft({...draft,explanation:e.target.value})}/></label><fieldset className="quiz-option-set quiz-usage-options"><legend>使用场景</legend><label className="source"><input type="checkbox" checked={!!draft.assignmentEnabled} onChange={e=>setDraft({...draft,assignmentEnabled:e.target.checked})}/>允许教师布置作业</label><label className="source"><input type="checkbox" checked={!!draft.selfTestEnabled} disabled={!autoGradable} onChange={e=>setDraft({...draft,selfTestEnabled:e.target.checked})}/>开放学生自测{!autoGradable&&<small> · 主观题需教师批阅，暂不支持自动自测</small>}</label></fieldset><label className="source"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>启用题目（总开关）</label><div className="modal-actions"><button onClick={close}>取消</button><button className="primary" onClick={async()=>{if(await commit({...draft,type:quizType(draft)},undefined,true))setDraft(null)}}>保存到题库</button></div></div></div>}</section>
}

export function StudentQuiz({store,user,courseId,setStore,notify,initialMaterial,initialPoint,materials,questionIds,refreshPractice}:Props&{refreshPractice?:ReturnType<typeof useSchoolPractice>;initialMaterial?:string;initialPoint?:string;materials?:string[];questionIds?:string[]}){
 const bank=studentQuestions(store,user,courseId);
 const versions=useRef<Record<string,number>|undefined>(undefined);
 if(questionIds&&!versions.current&&bank.length)versions.current=Object.fromEntries(bank.filter(q=>questionIds.includes(q.id)).map(q=>[q.id,q.version]));
 const questions=bank.filter(q=>(!questionIds||questionIds.includes(q.id)&&versions.current?.[q.id]===q.version)&&(!materials||!!q.material&&materials.includes(q.material))),attempts=visibleQuizAttempts(store,user,courseId).filter(a=>(!questionIds||questionIds.includes(a.questionId))&&(!materials||!!a.material&&materials.includes(a.material)));
 const [qid,setQid]=useState(()=>questions.find(q=>initialPoint?q.point===initialPoint:initialMaterial?q.material===initialMaterial:false)?.id||questions[0]?.id||''),[selected,setSelected]=useState<number|string|null>(null),[resultId,setResultId]=useState('');
 const q=questions.find(q=>q.id===qid),result=attempts.find(a=>a.id===resultId),summary=quizSummary(attempts);
 const [busy,setBusy]=useState(false);
 const sending=useRef(false);
 const qIndex=questions.findIndex(x=>x.id===qid);
 const first=questions[0]?.id;
 // A second device may have answered or the teacher may have replaced the
 // question while the learner was choosing. Never rebase that answer.
 useEffect(()=>{
  if(!store.school)return;
  if(!q&&first)setQid(first);
  if(!result){setSelected(null);setResultId('')}
 },[store.school,q?.id,q?.version,q?.schoolPractice?.revision,first]);
 async function submit(){
  if(!q||selected===null||sending.current)return;
  if(store.school){
   if(!refreshPractice)return;
   sending.current=true;setBusy(true);
   try{
    const id=await submitPractice(store.school,courseId,schoolQuizInput(q,selected));
    const snapshot=await refreshPractice();
    if(!snapshot?.attempts.some(a=>a.id===id)){notify('自测记录已更新，请核对本人答题历史。');return}
    setResultId(id);
   }catch(error){
    notify(errorMessage(error));
    await refreshPractice().catch(()=>{});
   }finally{sending.current=false;setBusy(false)}
   return;
  }
  const id=crypto.randomUUID(),next=submitQuiz(store,user,courseId,q.id,q.version,selected,id);
  if(next===store){notify('题目已更新或权限失效，请重新选择');return}
  setStore(saveArtifact(next,user,'自测报告',String(courseId)));setResultId(id);
 }
 const resetAnswer=()=>{setResultId('');setSelected(null)};
 const displayOrder=useMemo(()=>q?.type==='排序题'?shuffled(q.options):q?.type==='连线题'?shuffled(q.matchingRight??[]):undefined,[q?.id,q?.version,courseId]);
 const structured=q?.type&&q.type!=='单选题'&&q.type!=='判断题'?{...q,type:q.type,
  ...(q.type==='排序题'?{options:displayOrder}:q.type==='连线题'?{matchingRight:displayOrder}:{})}:undefined;
 const value=typeof selected==='string'?selected:'';
 const complete=structured?validStructuredAnswer(structured,value)&&(structured.type!=='计算题'||isCalculationAnswer(value)):typeof selected==='number';
 return <div className="course-quiz"><div className="course-list-toolbar"><h2>知识点自测</h2><span className="muted">已答 {summary.answered} 题 · 当前错题 {summary.wrong.length} 题</span></div>{!questions.length?<p className="empty">{questionIds?'关联题目已停用或更新，请返回学情重新选择。':'教师尚未开放可自动核对的课程题目。请教师在课程题库中启用客观题，主观题请通过作业完成。'}</p>:<><div className="quiz-question-list">{questions.map(x=><button key={x.id} disabled={busy} className={qid===x.id?'selected':''} onClick={()=>{setQid(x.id);resetAnswer()}}><span>{x.point}</span><b>{x.question}</b></button>)}</div>{q&&<div className="quiz-question-body"><div className="quiz-sequence-meta"><small className="quiz-type-badge">{quizType(q)} · {q.point}</small><span>第 {qIndex+1} / {questions.length} 题</span></div><h3>{q.question}</h3>{structured?<fieldset disabled={busy||!!result}>
  <QuestionAnswer item={structured} index={1} value={value} edit={setSelected} practice/>
 </fieldset>:q.options.map((o,i)=><label className="source" key={i}><input type="radio" name={'quiz-'+courseId} checked={selected===i} disabled={busy||!!result} onChange={()=>setSelected(i)}/>{String.fromCharCode(65+i)}. {o}</label>)}{result?<div className="notice"><b>{quizAttemptIsCorrect(result)?'回答正确':'回答错误'}</b><p>正确答案：{quizAttemptExpectedAnswer(result)}</p><p>{result.explanation}</p><button onClick={resetAnswer}>再练一次</button><button type="button" onClick={()=>{setQid(questions[(qIndex+1)%questions.length].id);resetAnswer()}}>{qIndex<questions.length-1?'下一题':'再练一轮'}</button></div>:<button className="primary" disabled={busy||!complete} onClick={()=>void submit()}>提交答案</button>}</div>}</>}<QuizHistoryPanel key={user.id+':'+courseId} store={store} user={user} courseId={courseId}/></div>
}
