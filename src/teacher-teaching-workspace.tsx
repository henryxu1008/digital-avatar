import {KnowledgeGraphButton} from './knowledge-graph-button';
import {ModelTestResponse} from './model-test-response';
import {teachingQuestionLimit,teachingQuestionTooLong} from '../shared/teaching-limits.mjs';
import {courseDisplayLabel} from './course-display';
import {CourseQARequestPanel} from './course-qa-request-ui';
import {teacherCourseQARequests} from './course-qa-requests';
import {handleCourseQARequests} from './course-qa-requests';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useStudyDay} from './use-study-day';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User,Work} from './identity';
import {studyInterventionStudentIds,recordCourseChat,resolvePublishedCourseQA,visibleCourseChats,scopedState,sendStudyIntervention,canManageSharedCourseQA,normalizeCourseQAQuestion,saveCourseQA,teacherCourseQA} from './identity';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import type {DocumentHit} from './course-file-meta';
import {materialSections} from './course-materials';
import {CourseDocumentPreview} from './course-document-ui';
import {notesFor,noteSourceAllowed,saveLearningNote} from './learning-notes';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {teachingScenes,teachingContext,teachingMessages,teachingQuote} from './teaching-intelligence';
import {useTeachingRecovery} from './use-teaching-recovery';
import type {TeachingRequest,PendingTeachingRequest} from './teaching-turn-recovery';
import type {TeachingQuiz,TeachingResult} from './teaching-intelligence';
import {teacherQuestions,saveQuestion} from './course-quiz';
import type {QuizInput} from './course-quiz';
import {resolveModelRoute} from './model-routing';
import {modelConnection} from './model-connection';
import {modelPointRates} from './model-point-pricing';

import {spendablePoints} from './wallet-allocation';
import {persistEditorStore} from './local-persistence';
import {contentBlocked} from './content-safety';
import {requestTeachingAI} from './teaching-ai-client';
import {isGeneratedStudyInsight,StudyInsightDraftStaleError,studyInsightDraftCurrent,teacherAIStudyInsightPrompt,validStudyInsightDraft} from './teacher-ai-study-insight';
import type {StudyInsightDraft} from './teacher-ai-study-insight';
import {translate} from './i18n';
import type {ClassStudyDays} from './class-study-analysis';
import {exportTeachingOutlinePpt,printTeachingOutlinePdf} from './teaching-outline-export';
import {Eye,FileText} from 'lucide-react';
import './teacher-teaching-workspace.css';

type Props={commitGraph:(next:Store)=>void;leaveGuard?:import('./use-management-leave-guard').ManagementLeaveGuard;store:Store;user:User;course:Course;initialStudyInsightDays?:ClassStudyDays;courses:Course[];onCourse:(id:number)=>void;saveStore:(next:Store)=>boolean;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onTool:(page:string,id:number)=>void;onNote:(id:string)=>void;onQA:(id:string,version:number)=>void;onCreateQA:(draft:{question:string;answer:string;source:string;requestIds?:string[];courseId?:number})=>void;onCreateQuiz:(draft:{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number})=>void};
const modes=['备课','出题','答疑','批阅','学情分析'] as const;
const reviewPromptPrefix='请基于已选课程资料整理定向复习建议：';
const scene:Record<typeof modes[number],string>={备课:'课前预习',出题:'考前冲刺',答疑:'课堂答疑',批阅:'作业辅导',学情分析:'学情分析'};
const guidance:Record<typeof modes[number],string>={备课:'备课建议：先核对概念，再安排课堂活动与课后练习。',出题:'出题建议：围绕原文确定知识点，在测验配置中填写选项和解析。',答疑:'答疑建议：核对原文和课程问答后，再向学生解释。',批阅:'批阅建议：结合原文核对关键得分点，在作业页面复核并发布成绩。',学情分析:'学情分析依据匿名汇总数据生成，请结合教学实际复核。'};
const modeGuides:Record<typeof modes[number],{title:string;prompts:string[]}>={
 备课:{title:'备课指令',prompts:['根据已选资料生成一份完整教学提纲，包含教学目标、重点难点、知识结构、课堂流程、互动练习和课后巩固，并将完整提纲放入 lesson 字段、标注资料来源。','设计一节 45 分钟的课堂流程，包含导入、讲解、互动练习和总结。','面向基础较弱的学生，设计分层教学活动与课后巩固任务。']},
 出题:{title:'出题指令',prompts:['根据已选资料生成 5 道单选题，覆盖主要知识点，并附正确答案和解析。','围绕资料中的核心案例生成 3 道分析题，附参考答案与评分要点。','按基础、进阶、挑战三个层次各出 2 道题，并附答案解析。']},
 答疑:{title:'答疑指令',prompts:['结合已选资料解释【概念】，说明定义、关键点，并举例说明。','比较【概念 A】与【概念 B】的异同，结合课程内容举例。','用通俗语言讲解【章节或问题】，并指出学生容易混淆的地方。']},
 批阅:{title:'批阅指令',prompts:['按评分标准分析匿名作答，列出得分依据、遗漏点和分项改进建议。评分标准：【粘贴】作答：【粘贴匿名答案】。','检查匿名作答是否覆盖课程关键概念，逐条说明依据并给出修改方向。作答：【粘贴匿名答案】。','对照评分要求写一段可执行的学习反馈，先不生成最终成绩。评分要求：【粘贴】作答：【粘贴匿名答案】。']},
 学情分析:{title:'学情分析',prompts:[]}
};
type QuizReviewDraft={key:string;point:string;question:string;options:string[];correct:number;explanation:string;material:string;selected:boolean;alreadySaved:boolean};
const iconPaths:Record<string,string>={
 book:'M4 5.5c3-1 5.5-.5 8 1.5 2.5-2 5-2.5 8-1.5v13c-3-1-5.5-.5-8 1.5-2.5-2-5-2.5-8-1.5z M12 7v13',
 chat:'M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M8 11h8 M8 14h5',
 outline:'M7 3h8l4 4v14H5V3z M14 3v5h5 M8 12h8 M8 16h6',
 quiz:'M6 3h12v18H6z M9 8l1.5 1.5L14 6 M9 14h6',
 qa:'M4 5h13v10H9l-4 3v-3H4z M18 9h2v10h-4l-2 2v-3',
 check:'M5 4h14v17H5z M8 12l3 3 5-6',
 chart:'M4 20h16 M7 16v-5 M12 16V6 M17 16V9',
 target:'M12 3a9 9 0 1 0 9 9 M12 7a5 5 0 1 0 5 5 M12 12l8-8 M16 4h4v4',
};
function TeachIcon({name}:{name:keyof typeof iconPaths}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]}/></svg>}
const studyInsightOnly=(m:{mode:string;sources:string[]})=>m.mode==='学情分析'&&m.sources.length===0;
function teachingAnswer(m:{mode:string;a:string;qaRef?:unknown;documentRef?:unknown;teachingResult?:unknown}){
 if(m.teachingResult)return m.a;
 const selected=modes.find(x=>scene[x]===m.mode)||'答疑';
 return m.qaRef||m.documentRef?m.a+'\n\n'+guidance[selected]:'未匹配到课程原文或已发布问答。请补充具体知识点，或检查所选资料。\n\n'+guidance[selected];
}

export function TeacherTeachingWorkspace({commitGraph,leaveGuard,store,user,course,initialStudyInsightDays,courses,onCourse,setStore,saveStore,notify,onTool,onNote,onQA,onCreateQA,onCreateQuiz}:Props){
 const storageKey='teacher-workspace:'+user.id+':'+course.id;
 const [initial]=useState(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved){
   const raw=typeof saved.question==='string'?saved.question:'';
   const studyInsightDraft=validStudyInsightDraft(saved.studyInsightDraft)&&saved.studyInsightDraft.courseId===course.id&&saved.studyInsightDraft.classId===course.classId?saved.studyInsightDraft:undefined;
   // Prior versions stored automatic study summaries without provenance and
   // could include private topic labels. Do not restore those as sendable text.
   const legacyInsight=!studyInsightDraft&&isGeneratedStudyInsight(raw);
   return {
   sources:course.materials.filter(m=>!!course.materialAssets?.[m]&&(!Array.isArray(saved.sources)||saved.sources.includes(m))),
   mode:legacyInsight?'学情分析' as const:modes.find(m=>m===saved.mode)||'备课' as const,
   question:legacyInsight?'':raw,studyInsightDraft,studyInsightRefreshNeeded:legacyInsight||saved.studyInsightRefreshNeeded===true,
   citation:saved.citation&&course.materialAssets?.[saved.citation.material]?.id===saved.citation.assetId&&typeof saved.citation.label==='string'&&typeof saved.citation.excerpt==='string'&&saved.citation.excerpt.length<=800?saved.citation as DocumentHit:undefined
  }}}catch{}
  return {sources:course.materials.filter(m=>!!course.materialAssets?.[m]),mode:'备课' as const,question:'',citation:undefined,studyInsightDraft:undefined,studyInsightRefreshNeeded:false};
 });
 const [sources,setSources]=useState(initial.sources),[mode,setMode]=useState<typeof modes[number]>(initial.mode);
 const [sourceQuery,setSourceQuery]=useState('');
 const [feedback,setFeedback]=useState('');
 const [reviewWorkId,setReviewWorkId]=useState<number|undefined>();
 const [toolsOpen,setToolsOpen]=useState(false);
 const [qaReviewLaunch,setQaReviewLaunch]=useState(0);
 const [qaReviewAnswers,setQaReviewAnswers]=useState<Record<number,string>>({});
 const [quizReviewSourceTime,setQuizReviewSourceTime]=useState<number|undefined>(),[quizReviewRows,setQuizReviewRows]=useState<QuizReviewDraft[]>([]),[quizReviewError,setQuizReviewError]=useState('');
 const [questionPromptPickerOpen,setQuestionPromptPickerOpen]=useState(false);
 const [prepPromptPickerOpen,setPrepPromptPickerOpen]=useState(false);
 const [historyLimit,setHistoryLimit]=useState(20);
 const [question,setQuestion]=useState(initial.question),[busy,setBusy]=useState(false),[backgroundGenerating,setBackgroundGenerating]=useState(false),[pendingTurn,setPendingTurn]=useState<{question:string;mode:string}|null>(null),[preview,setPreview]=useState<{name:string;label?:string}|null>(null);
 const overLimit=teachingQuestionTooLong(mode,question);
 const [studyInsightDraft,setStudyInsightDraft]=useState<StudyInsightDraft|undefined>(initial.studyInsightDraft),[studyInsightRefreshNeeded,setStudyInsightRefreshNeeded]=useState(initial.studyInsightRefreshNeeded);
 const [citation,setCitation]=useState<DocumentHit|undefined>(initial.citation);const questionRef=useRef<HTMLTextAreaElement>(null);
 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const [reviewSend,setReviewSend]=useState<{sourceTime:number;recipient:string;material:string;message:string;published?:boolean;recipientCount?:number}|null>(null);
 const operation=useRef(0),activeOperation=useRef(false),historyAnchor=useRef<{height:number;top:number}|null>(null),fileCache=useRef(new Map<string,Promise<Awaited<ReturnType<typeof loadCourseFile>>['sections']>>());
 const abortRef=useRef<AbortController|null>(null),keepTurnRunning=useRef(false),latestStore=useRef(store);latestStore.current=store;
 const recovery=useTeachingRecovery(user,course.id,latestStore,setStore);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({sources:sources.filter(m=>course.materials.includes(m)),mode,question,citation,studyInsightDraft,studyInsightRefreshNeeded}))}catch{}},[storageKey,sources,mode,question,citation,course.materials,studyInsightDraft,studyInsightRefreshNeeded]);
 useEffect(()=>{if(citation&&(!sources.includes(citation.material)||course.materialAssets?.[citation.material]?.id!==citation.assetId))setCitation(undefined)},[citation,sources,course.materialAssets]);
 useEffect(()=>{setSources(old=>old.every(m=>course.materials.includes(m)&&!!course.materialAssets?.[m])?old:old.filter(m=>course.materials.includes(m)&&!!course.materialAssets?.[m]))},[course.materials,course.materialAssets]);
 const draftKey=storageKey+':outline';
 const [savedDraft,setSavedDraft]=useState<{title:string;content:string;sources:string[];versions:Record<string,string>}|null>(()=>{try{const d=JSON.parse(sessionStorage.getItem(draftKey)||'null');return d&&typeof d.title==='string'&&typeof d.content==='string'&&Array.isArray(d.sources)&&d.sources.every((m:string)=>course.materials.includes(m)&&(!d.versions?.[m]||course.materialAssets?.[m]?.id===d.versions[m]))?d:null}catch{return null}});
 const [draft,setDraft]=useState<{title:string;content:string}|null>(null),[draftSources,setDraftSources]=useState<string[]>([]);
 useEffect(()=>{try{if(savedDraft)sessionStorage.setItem(draftKey,JSON.stringify(savedDraft));else sessionStorage.removeItem(draftKey)}catch{}},[draftKey,savedDraft]);
 useEffect(()=>{
  if(savedDraft&&savedDraft.sources.some(m=>!course.materials.includes(m)||!!savedDraft.versions?.[m]&&course.materialAssets?.[m]?.id!==savedDraft.versions?.[m])){
   setDraft(null);setSavedDraft(null);setDraftSources([]);setFeedback('教案草稿的资料授权或版本已变化，请重新整理提纲。');
  }
 },[savedDraft,course.materials,course.materialAssets]);
 const messagesRef=useRef<HTMLDivElement>(null);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(!keepTurnRunning.current)abortRef.current?.abort()}},[]);
 const {messages,notes,generatedQuizRows,pendingQARequests,savedQuizTexts,activeStudents,pendingWorkRows}=useMemo(()=>{
  const messages=visibleCourseChats(store,user,course.id,{includeStudyInsight:true});
  return {
   messages,
   notes:notesFor(store,user).filter(n=>n.courseId===course.id&&noteSourceAllowed(store,user,n)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5),
   generatedQuizRows:messages.filter(m=>!studyInsightOnly(m)).flatMap(m=>(m.teachingResult?.quizzes||[]).map((q:TeachingQuiz,i:number)=>({key:String(m.time)+':'+i,q,source:m.sources[0]||''}))),
   pendingQARequests:teacherCourseQARequests(store,user,course.id,false),
   savedQuizTexts:new Set(teacherQuestions(store,user,course.id).map(q=>q.question.trim())),
   activeStudents:studyInterventionStudentIds(store,user,course.id),
   pendingWorkRows:scopedState(store,user).works.filter(w=>w.courseId===course.id&&w.status==='待批阅'),
  };
 },[store,user,course.id]);
 function openQuizReview(sourceTime:number,extra?:{key:string;q:TeachingQuiz;source:string}){
  const toDraft=(key:string,q:TeachingQuiz,source:string):QuizReviewDraft=>{const question=typeof q.question==='string'?q.question:'',options=Array.isArray(q.options)?q.options.filter((option):option is string=>typeof option==='string').slice(0,6):[];while(options.length<2)options.push('');const material=typeof q.material==='string'&&course.materials.includes(q.material)?q.material:course.materials.includes(source)?source:'';const alreadySaved=savedQuizTexts.has(question.trim());return {key,point:typeof q.point==='string'?q.point:'',question,options,correct:Number.isInteger(q.correct)&&q.correct>=0&&q.correct<options.length?q.correct:0,explanation:typeof q.explanation==='string'?q.explanation:'',material,selected:!alreadySaved,alreadySaved}};
  const rows=generatedQuizRows.filter(row=>row.key.startsWith(String(sourceTime)+':')).map(row=>toDraft(row.key,row.q,row.source));
  if(extra&&!rows.some(row=>row.key===extra.key))rows.push(toDraft(extra.key,extra.q,extra.source));
  setQuizReviewError('');
  setQuizReviewRows(rows);
  setQuizReviewSourceTime(sourceTime);
 }
 function updateQuizReview(key:string,patch:Partial<QuizReviewDraft>){setQuizReviewRows(rows=>rows.map(row=>row.key===key?{...row,...patch}:row))}
 function saveQuizReview(){
  const selected=quizReviewRows.filter(row=>row.selected&&!row.alreadySaved);
  if(!selected.length){setQuizReviewError('请先勾选需要整理的题目。');return}
  const invalid=selected.some(row=>!row.point.trim()||!row.question.trim()||!row.explanation.trim()||row.options.length<2||row.options.length>6||row.options.some(option=>!option.trim())||new Set(row.options.map(option=>option.trim())).size!==row.options.length||!Number.isInteger(row.correct)||row.correct<0||row.correct>=row.options.length||row.material&&!course.materials.includes(row.material));
  if(invalid){setQuizReviewError('请补全所选题目的知识点、题干、选项、正确答案和解析，并检查关联资料。');return}
  let next=store,added=0,duplicates=0;const seen=new Set(teacherQuestions(store,user,course.id).map(q=>q.question.trim()));
  for(const row of selected){const question=row.question.trim();if(seen.has(question)){duplicates++;continue}const input:QuizInput={point:row.point.trim(),question,options:row.options.map(option=>option.trim()),correct:row.correct,explanation:row.explanation.trim(),material:row.material||undefined,enabled:false};const updated=saveQuestion(next,user,course.id,input);if(updated===next){setQuizReviewError('保存未完成，请检查题目内容或当前课程权限。');return}next=updated;seen.add(question);added++}
  if(added)setStore(next);
  setQuizReviewSourceTime(undefined);
  setQuizReviewError('');
  notify(added?`${added} 道题已加入课程题库，均为未发布${duplicates?`；另有 ${duplicates} 道重复题已跳过`:''}。`:'所选题目已存在于课程题库。');
 }
 const shownMessages=messages.slice(-historyLimit);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[messages.length,pendingTurn]);
 useLayoutEffect(()=>{const el=messagesRef.current,anchor=historyAnchor.current;if(el&&anchor){el.scrollTop=anchor.top+el.scrollHeight-anchor.height;historyAnchor.current=null}},[historyLimit]);
 function moreHistory(){const el=messagesRef.current;if(el)historyAnchor.current={height:el.scrollHeight,top:el.scrollTop};setHistoryLimit(n=>n+20)}
 const cls=store.classes.find(c=>c.id===course.classId);
 const recipientsAvailable=activeStudents.length>0&&(!reviewSend||reviewSend.recipient==='全部'||activeStudents.includes(reviewSend.recipient));
 useEffect(()=>{
  if(reviewSend&&!reviewSend.published&&!recipientsAvailable){
   setReviewSend(null);
   setFeedback(translate('课程关联或接收范围已变化，未发布教学干预。'));
  }
 },[reviewSend,recipientsAvailable]);
 const insightDays=studyInsightDraft?.days??initialStudyInsightDays??7;
 // Reuse the display snapshot only. Opening and sending a draft still check
 // the latest store and clock independently of the editor's render cycle.
 const today=useStudyDay();
 const studyInsight=useMemo(()=>teacherAIStudyInsightPrompt(store,user,course,insightDays),
  [store,user,course.id,course.classId,insightDays,today]);
 const insightOutdated=!!studyInsightDraft&&(mode!=='学情分析'||!studyInsight.hasData||studyInsightDraft.courseId!==course.id||studyInsightDraft.classId!==course.classId||studyInsightDraft.prompt!==studyInsight.prompt||question.trim()!==studyInsightDraft.prompt);
 const insightOpened=useRef(false);
 useEffect(()=>{if(initialStudyInsightDays!==undefined&&!insightOpened.current){insightOpened.current=true;openStudyInsight(initialStudyInsightDays)}},[initialStudyInsightDays]);
 const pendingWorks=pendingWorkRows.length;
 const reviewWork=pendingWorkRows.find(w=>w.id===reviewWorkId)||pendingWorkRows[0];
 const {books,unassigned}=useMemo(()=>materialSections(course),[course]);
 const toggle=(name:string)=>setSources(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name]);
 const matchesSource=(name:string)=>!sourceQuery.trim()||[name,course.materialOutline?.[name]?.book,course.materialOutline?.[name]?.chapter].some(v=>v?.toLowerCase().includes(sourceQuery.trim().toLowerCase()));
 const filteredBooks=books.map(b=>({...b,chapters:b.chapters.map(ch=>({...ch,files:ch.files.filter(matchesSource)})).filter(ch=>ch.files.length)})).filter(b=>b.chapters.length);
 const filteredOther=unassigned.filter(matchesSource);
 const availableSources=course.materials.filter(m=>!!course.materialAssets?.[m]);
 const visibleSources=availableSources.filter(matchesSource);
 function selectVisible(){setSources(old=>[...new Set([...old,...visibleSources])])}
 function changeDraft(next:{title:string;content:string}){setDraft(next);setSavedDraft(old=>old?{...old,...next}:old)}
 async function loadSelected(token:number,selected=sources){
  const files:({material:string;assetId:string;sections:Awaited<ReturnType<typeof loadCourseFile>>['sections']}|null)[]=Array(selected.length).fill(null);
  let cursor=0,done=0;setProgress({done:0,total:selected.length});
  async function worker(){while(cursor<selected.length&&operation.current===token){const i=cursor++,material=selected[i],asset=course.materialAssets?.[material];
   if(asset)try{let pending=fileCache.current.get(asset.id);if(!pending){pending=loadCourseFile(asset).then(d=>d.sections).catch(e=>{fileCache.current.delete(asset.id);throw e});if(fileCache.current.size>=40){const oldest=fileCache.current.keys().next().value;if(oldest)fileCache.current.delete(oldest)}fileCache.current.set(asset.id,pending)}files[i]={material,assetId:asset.id,sections:await pending}}catch{}
   done++;if(operation.current===token&&mounted.current)setProgress({done,total:selected.length});
  }}
  await Promise.all(Array.from({length:Math.min(4,selected.length)},()=>worker()));
  return {files:files.filter((f):f is NonNullable<typeof f>=>!!f),unavailable:selected.filter(m=>!files.some(f=>f?.material===m))};
 }
 function cancelReading(){operation.current++;keepTurnRunning.current=false;abortRef.current?.abort();activeOperation.current=false;setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null);recovery.refresh();setFeedback('已停止等待。模型服务可能已处理请求，请核对上次请求。')}
 function citeSection(name:string,section?:{label:string;text:string}){
  const asset=course.materialAssets?.[name];if(!asset||!section?.text.trim())return;
  setCitation({material:name,assetId:asset.id,label:section.label,excerpt:section.text.trim().slice(0,800)});
  setSources(old=>old.includes(name)?old:[...old,name]);setQuestion((old:string)=>old.trim()?old:'请解释所引用原文的核心概念');setPreview(null);
  requestAnimationFrame(()=>questionRef.current?.focus());
 }
 async function sendLocal(){
  const q=question.trim();if(activeOperation.current||!q||!sources.length)return;
  const token=++operation.current;activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('');
  try{
   const direct=citation&&sources.includes(citation.material)&&course.materialAssets?.[citation.material]?.id===citation.assetId?citation:undefined;
   const qa=direct?undefined:resolvePublishedCourseQA(store,user,course.id,q),loaded=qa||direct?{files:[],unavailable:[]}:await loadSelected(token),files=loaded.files;
   if(operation.current!==token)return;
   if(!qa&&!direct&&!files.length){setFeedback('所选资料原文无法读取，请预览检查或重新上传。问题已保留。');return}
   const hit=direct||matchDocumentSections(files,q),input={courseId:course.id,q,mode:scene[mode],sources:qa?sources:direct?[direct.material]:files.map(f=>f.material),documentHit:hit,preferDocument:!!direct};
   const next=recordCourseChat(store,user,input);if(next===store){setFeedback('未发送，请检查课程授权和所选资料。');return}
   setStore(s=>recordCourseChat(s,user,input));if(mounted.current){setQuestion('');setCitation(undefined);setHistoryLimit(20);if(loaded.unavailable.length)setFeedback('部分资料无法读取，已使用其余资料。');else if(!qa&&!hit)setFeedback('未匹配到资料原文，可补充章节名称或更具体的问题。');else setFeedback('当前暂无可用模型，已展示本地资料检索结果。')}
  }catch{if(mounted.current&&operation.current===token)setFeedback('发送失败，请检查资料后重试。问题已保留。')}finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){setBusy(false);setProgress(null)}}}
 }
 function replaceQuestion(text:string){setQuestion(text);setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false)}
 function verifyStudyInsight(q:string,turnMode:typeof modes[number],draft?:StudyInsightDraft,needsRefresh=false){
  if(!draft&&!needsRefresh&&!isGeneratedStudyInsight(q))return true;
  if(!needsRefresh&&draft&&q===draft.prompt&&turnMode==='学情分析'&&studyInsightDraftCurrent(latestStore.current,user,course,draft))return true;
  setStudyInsightRefreshNeeded(true);setFeedback(translate('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。'));return false;
 }
 // A check never starts generation. A send may retry an unknown request
 // only after confirmation and a second comparison of the exact payload.
 async function checkPrevious(sending:boolean):Promise<PendingTeachingRequest|false|null>{
  if(activeOperation.current)return false;
  const controller=new AbortController(),token=++operation.current;
  activeOperation.current=true;abortRef.current=controller;
  try{
   if(!recovery.read())return null;
   setBusy(true);setFeedback('');
   const previous=await recovery.reconcile(controller.signal);
   if(operation.current!==token||!mounted.current||previous.state==='empty')return false;
   if(previous.request.mode==='实验验收'){
    setFeedback(previous.state==='complete'?translate('验收建议已恢复，请在对应实验的教师初验中查看。'):
     previous.state==='pending'?translate('上次请求仍在处理中，请稍后再次核对。'):translate('暂未查到验收回执，请在原实验的教师初验中核对。'));
    return false;
   }
   if(previous.state==='complete'){
    setHistoryLimit(20);
    if(!previous.request.qaRequest&&questionRef.current?.value.trim()===previous.request.prompt)replaceQuestion('');
    setFeedback('已恢复上次教学回答，本次未发起新的模型调用。');return false;
   }
   if(previous.state==='pending'){setFeedback('上次请求仍在处理中，请稍后再次核对。');return false}
   if(sending)return previous.request;
   if(!questionRef.current?.value.trim()&&!previous.request.qaRequest&&previous.request.studyInsightKind!=='summary'){
    setMode(previous.request.mode);replaceQuestion(previous.request.prompt);
   }
   setFeedback('暂未查到回执。核对积分用量后，可按原内容重试。');return false;
  }catch(e){
   if(mounted.current&&operation.current===token)setFeedback(e instanceof Error?e.message:'核对失败，请稍后再试。');
   return false;
  }finally{
   if(operation.current===token){activeOperation.current=false;abortRef.current=null;if(mounted.current){setBusy(false);recovery.refresh()}}
  }
 }
 async function send(inputQuestion?:string,inputMode?:typeof modes[number],qaRequest?:{question:string;requestIds:string[]}):Promise<TeachingResult|undefined>{
  // Retrieve course material locally, then let the configured model compose
  // the response using those excerpts and any matching published answer.
  const turnMode=inputMode||mode,q=(inputQuestion??question).trim(),insightDraft=inputQuestion===undefined?studyInsightDraft:undefined;
  const insightNeedsRefresh=inputQuestion===undefined&&studyInsightRefreshNeeded;
  if(teachingQuestionTooLong(turnMode,inputQuestion??question)){
   if(inputQuestion!==undefined)setFeedback(translate('教学问题过长，请缩短后发送。'));
   return;
  }
  if(!q||!verifyStudyInsight(q,turnMode,insightDraft,insightNeedsRefresh))return;
  const retry=await checkPrevious(true);
  if(retry===false||!mounted.current)return;
  if(retry&&(retry.mode!==turnMode||retry.prompt!==q)){setFeedback('上次教学请求尚未确认，请先核对记录。');return}
  const turnRoute=resolveModelRoute(store,user,teachingScenes[turnMode],course.id,true);
  if(turnRoute.modelId===undefined){if(retry||inputQuestion||turnMode==='学情分析'){setFeedback(turnRoute.error||'当前没有可用的教学模型，请检查模型配置。');return}await sendLocal();return}
  const selectedModel=store.models.find(m=>m.id===turnRoute.modelId),connection=selectedModel&&modelConnection(selectedModel);
  const rates=selectedModel&&modelPointRates(store,selectedModel.id);

  const modelError=turnRoute.error||(!selectedModel||!connection?'暂无可用模型':!rates?'模型尚未配置输入和输出积分费率':'');
  if(activeOperation.current||!q||(turnMode!=='学情分析'&&!sources.length))return;
  if(modelError||!selectedModel||!connection||!rates){setFeedback(modelError||'模型配置不可用。');return}

  if(contentBlocked(store,q,'对话输入')){setFeedback('问题未通过内容安全规则。');return}
  const token=++operation.current,controller=new AbortController();abortRef.current=controller;
  activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('');
  try{
   const loaded=turnMode==='学情分析'?{files:[],unavailable:[]}:await loadSelected(token);if(operation.current!==token)return;
   const contextLimits=turnMode==='出题'?{maxChars:6000,maxHits:10,excerptChars:700,maxPerSection:3}:turnMode==='批阅'?{maxChars:5000,maxHits:8,excerptChars:700,maxPerSection:2}:turnMode==='答疑'?{maxChars:5500,maxHits:8,excerptChars:700,maxPerSection:2}:{maxChars:7500,maxHits:12,excerptChars:800,maxPerSection:4};
   const hits=turnMode==='学情分析'?[]:teachingContext(loaded.files,q,contextLimits);if(!hits.length&&turnMode!=='学情分析'){setFeedback('所选资料没有可读取的原文，请检查文件。');return}
   const publishedQA=turnMode==='答疑'&&!citation?resolvePublishedCourseQA(store,user,course.id,q):undefined;
   const messages=teachingMessages(turnMode,q,hits,turnMode==='学情分析'?[]:visibleCourseChats(store,user,course.id).filter(h=>h.sources.every(s=>sources.includes(s))),publishedQA?{question:publishedQA.qaRef.question,answer:publishedQA.answer}:undefined);
   const estimate=teachingQuote(messages,rates),wallet=store.personal[user.id];
   const available=wallet?Math.min(wallet.points,spendablePoints(wallet.ledger)):0;
   if(available<estimate){setFeedback('可用积分不足，预计需 '+estimate.toFixed(4)+' 积分。');return}
   const confirmation=insightDraft?'将匿名课程汇总数据发送至当前教学模型进行分析，不包含学生姓名、个人记录或对话。':turnMode==='学情分析'?'将手工输入的问题发送至教学模型，请先移除个人信息。':'生成教学内容？所选原文将发送至平台模型服务。';
    if((retry||!qaRequest)&&!window.confirm((retry?'上次请求暂无回执，将使用原编号重试。':'')+confirmation+' 预估 '+estimate.toFixed(4)+' 积分，实际按返回用量结算。继续吗？'))return;
    // Recheck the same draft immediately before external handoff as well as
    // before model selection. A changed roster/permissions/date needs review.
    if(!verifyStudyInsight(q,turnMode,insightDraft,insightNeedsRefresh))return;
    setQuestionPromptPickerOpen(false);if(!qaRequest)replaceQuestion('');setCitation(undefined);setProgress(null);setPendingTurn({question:qaRequest?.question||q,mode:turnMode});setBackgroundGenerating(true);setFeedback('');
   const request:TeachingRequest={id:retry?.id??crypto.randomUUID(),userId:user.id,courseId:course.id,mode:turnMode,
    question:qaRequest?.question||q,prompt:q,hits,modelId:selectedModel.id,modelFingerprint:JSON.stringify(selectedModel),qaRequest,
    studyInsightKind:turnMode==='学情分析'?(insightDraft?'summary':'manual'):undefined};
   const result=await requestTeachingAI(store,user,selectedModel,request,messages,controller.signal,retry,()=>{
    if(insightDraft&&(!mounted.current||!studyInsightDraftCurrent(latestStore.current,user,course,insightDraft)))throw new StudyInsightDraftStaleError();
    if(!mounted.current||operation.current!==token||latestStore.current!==store)throw Error('课程或数据已变化，本次未发送。请重新核对。');
   });
   if(operation.current!==token)return;
   const answer=await recovery.finish(request,result);
   setHistoryLimit(20);
   if(mounted.current)setFeedback(loaded.unavailable.length?'已生成，部分资料无法读取。':'教学内容已生成，已保存到课程对话。');
   return answer;
  }catch(e){if(mounted.current&&operation.current===token){if(!qaRequest&&!questionRef.current?.value.trim()){setQuestion(q);setStudyInsightDraft(insightDraft);if(e instanceof StudyInsightDraftStaleError)setStudyInsightRefreshNeeded(true)}setFeedback(controller.signal.aborted?'已停止等待。模型服务可能已处理请求。':e instanceof StudyInsightDraftStaleError?translate(e.message):e instanceof Error?e.message:'生成失败，请重试。')}}
  finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){recovery.refresh();setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null)}abortRef.current=null}}
 }
 function aiDraftStudentQuestion(studentQuestion:string,requestIds:string[]){
  setMode('答疑');
  const prompt='请根据本轮已选课程资料，为学生问题起草一条可复用的课程标准答案。只回答资料能支持的内容，不要补充外部知识；资料不足时明确写出不确定处。语言准确、简洁、适合学生阅读，必要时用分点说明。只输出答案正文，不要重复问题，不要寒暄。学生问题：'+studentQuestion;
  void send(prompt,'答疑',{question:studentQuestion,requestIds});
 }
 function publishReviewedQuestion(m:{time:number;qaRequest?:{question:string;requestIds:string[]};teachingResult?:TeachingResult;a:string}){
  if(!m.qaRequest)return;
  const answer=(qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a).trim(),questionText=m.qaRequest.question.trim();
  if(!questionText||!answer){setFeedback('请补全标准答案后再启用。');return}
  const scope=canManageSharedCourseQA(store,user,course.id)?'course':'class',normalized=normalizeCourseQAQuestion(questionText);
  const existing=teacherCourseQA(store,user,course.id).find(row=>(row.scope==='course'?'course':'class')===scope&&normalizeCourseQAQuestion(row.question)===normalized);
  let next=saveCourseQA(store,user,course.id,{id:existing?.id,scope,question:questionText,answer,tags:existing?.tags||[],enabled:true});
  if(next===store){setFeedback('标准答案未能启用，请检查问答权限或重复问题。');return}
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(next.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  const previous=latestStore.current;persistEditorStore(next,previous);latestStore.current=next;setStore(next);setFeedback('审核通过：标准答案已启用，关联学生疑问已处理。');notify('标准答案已启用，关联学生疑问已处理。');
 }
 function markReviewedQuestionHandled(m:{qaRequest?:{requestIds:string[]}}){
  if(!m.qaRequest)return;
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(store.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  let next=store;for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  if(next===store){setFeedback('没有可处理的疑问，可能已经被处理。');return}
  persistEditorStore(next,store);latestStore.current=next;setStore(next);notify('已标记为处理，不会发布课程标准答案。');
 }
 function saveDraft(){
  if(!draft)return;
  const next=saveLearningNote(store,user,{...draft,courseId:course.id,sourceMaterials:draftSources,sourceVersions:savedDraft?.versions});
  if(next===store){notify('保存失败，请检查内容与课程资料授权。');return}
  setStore(next);setDraft(null);setSavedDraft(null);notify('已保存至备课笔记，仅本人可见。');
 }
 const sourceRow=(name:string)=><div className={'teach-source-row'+(sources.includes(name)?' is-selected':'')} key={name}><label><input type="checkbox" checked={sources.includes(name)} disabled={busy||!course.materialAssets?.[name]} onChange={()=>toggle(name)}/><span><FileText size={15} aria-hidden="true"/> <span>{name}{!course.materialAssets?.[name]&&<small className="teach-missing-source">未上传原文</small>}</span></span></label><button type="button" aria-label={'预览 '+name} disabled={busy||!course.materialAssets?.[name]} onClick={()=>setPreview({name})}><Eye size={14} aria-hidden="true"/> 预览</button></div>;
 function editQuestion(q:string){if(question.trim()&&question!==q&&!window.confirm('用此问题替换当前未发送的内容？'))return;replaceQuestion(q);setFeedback('');requestAnimationFrame(()=>questionRef.current?.focus())}
 function openAIQuestionReview(){
  if(question.trim()&&!window.confirm('会话输入框中已有内容。清空后选择新的出题要求吗？'))return;
  setMode('出题');replaceQuestion('');setQuestionPromptPickerOpen(true);setQuizReviewSourceTime(undefined);setFeedback('请选择出题要求；选中后可修改指令，再发送给 AI。');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function openStudyInsight(days:ClassStudyDays=insightDays){
  const current=teacherAIStudyInsightPrompt(latestStore.current,user,course,days);
  if(!current.hasData){setFeedback('当前课程还没有可分析的自测、成绩或复习记录。');return}
  if(question.trim()&&question!==current.prompt&&!window.confirm('会话输入框中已有内容。用当前课程的匿名学情摘要替换它吗？'))return;
  setMode('学情分析');setQuestion(current.prompt);setStudyInsightDraft({courseId:course.id,classId:course.classId,days,prompt:current.prompt});setStudyInsightRefreshNeeded(false);setFeedback('已将匿名课程汇总数据放入会话输入框，核对内容后发送即可。');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function loadWorkForAIReview(work:Work|undefined){
  if(!work){setFeedback('当前课程没有待批阅的作业。');return}
  const student=store.users.find(u=>u.id===work.studentId)?.name||work.studentId;
  const answers=work.items?.length?work.items.map((item,index)=>[
   `${index+1}. ${item.question}`,
   `分值：${item.max}`,
   item.referenceAnswer?`参考答案：${item.referenceAnswer}`:'',
   `学生作答：${item.answer||'（空）'}`
  ].filter(Boolean).join('\n')).join('\n\n'):`题目：${work.question}\n参考答案：${work.referenceAnswer||'未提供'}\n学生作答：${work.answer||'（空）'}`;
  const context=`请结合已选课程资料，对下面这份作业提供批阅建议。逐题说明建议得分、课程依据、遗漏或错误，并给出简洁评语草稿；最后汇总建议总分。资料不足时请明确指出。仅提供建议，不自动保存成绩或发布评语。\n\n课程：${course.name}\n作业：${work.title}\n学生：${student}\n\n${answers}`;
  setReviewWorkId(work.id);setMode('批阅');replaceQuestion(context);setFeedback('');setToolsOpen(false);requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function prepareReviewPrompt(){
  setMode('备课');replaceQuestion(reviewPromptPrefix+'列出复习重点、建议顺序和一个自查任务。只使用资料中有依据的内容，控制在 800 字以内。');setFeedback('已准备复习资料整理指令；可补充章节或知识点后发送。');requestAnimationFrame(()=>questionRef.current?.focus());
 }
 function openAIPrep(){
  setMode('备课');setPrepPromptPickerOpen(true);setQuestionPromptPickerOpen(false);setFeedback('');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function openReviewSend(message:{time:number;a:string;sources:string[]}){
  if(!activeStudents.length)return;
  const material=message.sources.find(name=>course.materials.includes(name))||'';
  setReviewSend({sourceTime:message.time,recipient:'全部',material,message:message.a.slice(0,1000)});
 }
 function publishReviewSend(){
  if(!reviewSend||reviewSend.published)return;
  if(!recipientsAvailable)return;
  if(reviewSend.recipient==='全部'&&!window.confirm(`将这段复习建议发送给本班 ${activeStudents.length} 位学生，确认发布？`))return;
  const next=sendStudyIntervention(store,user,{courseId:course.id,studentId:reviewSend.recipient,kind:'复习资料',message:reviewSend.message,material:reviewSend.material||undefined});
  if(next===store){setFeedback('发送失败，请检查班级授权、接收学生和内容。');return}
  if(!saveStore(next))return;
  latestStore.current=next;
  setReviewSend({...reviewSend,published:true,recipientCount:reviewSend.recipient==='全部'?activeStudents.length:1});
  notify(`定向复习资料已发送给 ${reviewSend.recipient==='全部'?activeStudents.length+' 位学生':'指定学生'}。`);
 }
 function toggleGroup(names:string[]){setSources(old=>names.every(n=>old.includes(n))?old.filter(n=>!names.includes(n)):[...new Set([...old,...names])])}
 return <div className="teach-workspace">
  <header className="teach-heading"><div className="teach-heading-title"><span className="teach-heading-icon"><TeachIcon name="book"/></span><div><h1>教学工作台</h1><p>围绕授权课程备课、整理问答与开展教学辅助。</p></div></div>
   <div className="teach-course-context"><label><span>授课课程</span><select aria-label="教学工作台课程" disabled={busy} value={course.id} onChange={e=>onCourse(Number(e.target.value))}>{courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label>
   <span className="teach-class">授课班级 · {cls?.name||'未分配'}</span></div></header>
   <div className={'teach-grid'+(toolsOpen?' teach-tools-open':'')}>
   <section className="teach-panel teach-sources"><div className="kg-source-head"><h2>课程与资料</h2><KnowledgeGraphButton leaveGuard={leaveGuard} commitGraph={next=>{commitGraph(next);latestStore.current=next}} scope="course" store={store} user={user} courseId={course.id} onSource={name=>setPreview({name})}/></div><p className="teach-hint">勾选本次使用的资料 · 已选 {sources.length} / 可用 {availableSources.length}</p>
    {!!course.materials.length&&<><input className="teach-source-search" aria-label="搜索课程资料" placeholder="搜索资料、书名或章节" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/><div className="teach-source-actions"><button disabled={busy||!visibleSources.some(m=>!sources.includes(m))} onClick={selectVisible}>{sourceQuery.trim()?'全选结果':'全选'}</button><button disabled={busy||!sources.length} onClick={()=>setSources([])}>清空选择</button>{sourceQuery&&<button onClick={()=>setSourceQuery('')}>清除搜索</button>}</div></>}
    <div className="teach-source-list">
    {filteredBooks.map(b=><div className="teach-book" key={b.book}><h3>{b.book}</h3>{b.chapters.map(ch=>{const files=(books.find(x=>x.book===b.book)?.chapters.find(x=>x.chapter===ch.chapter)?.files||[]).filter(n=>!!course.materialAssets?.[n]);return <div key={ch.chapter}><div className="teach-chapter-head"><h4>{ch.chapter}</h4>{files.length>1&&<button disabled={busy} onClick={()=>toggleGroup(files)}>{files.every(n=>sources.includes(n))?'取消本章':'选择本章'}</button>}</div>{ch.files.map(sourceRow)}</div>})}</div>)}
    {!!filteredOther.length&&<div className="teach-book"><h3>其他资料</h3>{filteredOther.map(sourceRow)}</div>}
    {!!course.materials.length&&!filteredBooks.length&&!filteredOther.length&&<p className="teach-hint">没有匹配的资料，请调整搜索词。</p>}
    {!course.materials.length&&<p className="teach-hint">暂无课程资料，请先管理教材与资料并发布文件。</p>}
    </div>
    <button type="button" onClick={()=>onTool('教材与资料',course.id)}>管理教材与资料 →</button>
   </section>
    <section className="teach-panel teach-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>AI教学助手</h2><small className="teach-current-mode">会话模式 · {mode}</small><button type="button" className="teach-tools-toggle" aria-expanded={toolsOpen} onClick={()=>setToolsOpen(v=>!v)}>{toolsOpen?'收起工具':'教学工具'}</button></div>
    <div className="teach-messages" ref={messagesRef} role="log" aria-label="教学对话">{!messages.length&&!pendingTurn&&<div className="teach-chat-empty"><p>当前暂无会话，按上方指引输入问题即可开始。</p></div>}
     {messages.length>historyLimit&&<button onClick={moreHistory}>查看更多历史对话</button>}
     {shownMessages.map(m=><article key={m.time}>
      <small className="teach-message-meta">{modes.find(x=>scene[x]===m.mode)||m.mode} · {new Date(m.time).toLocaleString('zh-CN')}</small>
      <p className="teach-question">{m.q}</p><div className="teach-answer"><ModelTestResponse text={teachingAnswer(m)} organize/>
       {!studyInsightOnly(m)&&m.teachingResult?.lesson&&m.teachingResult.lesson!==m.a&&<details className="teach-outline-details"><summary>查看教案草稿</summary><ModelTestResponse text={m.teachingResult.lesson} organize/></details>}
        {!studyInsightOnly(m)&&!!m.teachingResult?.quizzes.length&&<div className="teach-generated-list"><div className="teach-generated-head"><b>生成题目 · {m.teachingResult.quizzes.length} 道</b><button type="button" onClick={()=>openQuizReview(m.time)}>审核题目</button></div>{m.teachingResult.quizzes.map((q:TeachingQuiz,i:number)=><div className="teach-generated-item" key={i}><span>{i+1}. {q.question}</span><small>{savedQuizTexts.has(q.question.trim())?'已加入题库':'待整理'}</small></div>)}</div>}
       {m.qaRequest&&<section className="teach-qa-review-inline"><header><b>学生疑问 · 审核后处理</b><small>核对 AI 拟答与上方资料来源，确认后再向学生提供。</small></header><label>标准答案<textarea maxLength={5000} value={qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a} onChange={e=>setQaReviewAnswers(old=>({...old,[m.time]:e.target.value}))}/><small>{(qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a).length}/5000 字</small></label>{m.qaRequest.requestIds.some(id=>store.courseQARequests?.some(row=>row.id===id&&!row.handledAt))?<div className="teach-qa-review-actions"><button type="button" onClick={()=>markReviewedQuestionHandled(m)}>只标记已处理</button><button type="button" className="primary" onClick={()=>publishReviewedQuestion(m)}>审核通过并启用答案</button></div>:<small className="teach-qa-review-done">此疑问已处理</small>}</section>}
       <div className="teach-answer-actions">
        {studyInsightOnly(m)&&m.teachingResult&&<small>{m.modelUsage?.model} · {m.modelUsage?.points.toFixed(4)} 积分</small>}
        {!studyInsightOnly(m)&&m.teachingResult&&<>
         {m.teachingResult.lesson&&<><button onClick={()=>{const d={title:(course.name+' · 教案提纲').slice(0,120),content:m.teachingResult!.lesson!};const versions=m.sourceVersions||{};const materials=m.sources;setDraftSources(materials);setSavedDraft({...d,sources:materials,versions});setDraft(d)}}>编辑教案草稿</button><button onClick={()=>{void exportTeachingOutlinePpt((course.name+' · 教学提纲').slice(0,120),m.teachingResult!.lesson!).catch(e=>setFeedback(e instanceof Error?e.message:'PPT 导出失败，请重试。'))}}>导出 PPT</button><button onClick={()=>{try{printTeachingOutlinePdf((course.name+' · 教学提纲').slice(0,120),m.teachingResult!.lesson!)}catch(e){setFeedback(e instanceof Error?e.message:'PDF 导出失败，请重试。')}}}>保存 PDF</button></>}
         {m.teachingResult.citations.map((h,i)=><button key={i} onClick={()=>setPreview({name:h.material,label:h.label})}>来源 {i+1} · {h.label}</button>)}
         {m.teachingResult.qa&&<button onClick={()=>onCreateQA({...m.teachingResult!.qa!,source:m.teachingResult!.citations[0]?.material||m.sources[0]})}>整理为课程问答</button>}
          {m.mode===scene['备课']&&m.q.startsWith(reviewPromptPrefix)&&!!activeStudents.length&&<button type="button" onClick={()=>openReviewSend(m)}>整理为定向复习资料</button>}
         <button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 教学草稿').slice(0,120),content:m.teachingResult?.lesson||m.a,courseId:course.id,chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>保存备课笔记</button>
         <small>{m.modelUsage?.model} · {m.modelUsage?.points.toFixed(4)} 积分</small>
        </>}
        {m.documentRef&&<button onClick={()=>setPreview({name:m.documentRef!.material,label:m.documentRef!.label})}>查看来源 · {m.documentRef.label}</button>}
        {m.qaRef&&<button onClick={()=>onQA(m.qaRef!.id,m.qaRef!.version)}>查看课程问答 · V{m.qaRef.version}</button>}
         {m.documentRef&&<><button onClick={()=>openQuizReview(m.time,{key:'document:'+m.time,q:{point:m.documentRef!.label.slice(0,100),question:m.q.slice(0,500),options:['',''],correct:0,explanation:m.documentRef!.excerpt.slice(0,1000),material:m.documentRef!.material},source:m.documentRef!.material})}>整理为课程题目</button>
         <button onClick={()=>onCreateQA({question:m.q.slice(0,300),answer:m.documentRef!.excerpt,source:m.documentRef!.material+' · '+m.documentRef!.label})}>整理为课程问答</button></>}
        {!m.teachingResult&&(!m.documentRef&&!m.qaRef?<button onClick={()=>editQuestion(m.q)}>调整提问</button>:
         <button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 备课记录').slice(0,120),content:m.q+'\n\n'+teachingAnswer(m),courseId:course.id,chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'已保存备课笔记':'保存备课笔记'}</button>)}
       </div>
        {reviewSend?.sourceTime===m.time&&<div className="teach-review-send"><div className="teach-review-send-heading"><b>{reviewSend.published?'复习资料已发送':'发送为定向复习资料'}</b><button type="button" onClick={()=>setReviewSend(null)} aria-label="关闭复习资料编辑">×</button></div>{reviewSend.published?<p>已发送给 {reviewSend.recipientCount} 位学生，可在「教学干预」中查看反馈。</p>:<><div className="teach-review-send-fields"><label>接收对象<select value={reviewSend.recipient} onChange={e=>setReviewSend({...reviewSend,recipient:e.target.value})}><option value="全部">全班（{activeStudents.length} 人）</option>{activeStudents.map(id=><option key={id} value={id}>{store.users.find(u=>u.id===id)?.name||id}</option>)}</select></label><label>关联资料<select value={reviewSend.material} onChange={e=>setReviewSend({...reviewSend,material:e.target.value})}><option value="">不指定资料</option>{course.materials.map(name=><option key={name} value={name}>{name}</option>)}</select></label></div><label className="teach-review-send-message">发送内容<textarea maxLength={1000} value={reviewSend.message} onChange={e=>setReviewSend({...reviewSend,message:e.target.value})}/></label><div className="teach-review-send-footer"><small>AI 草稿已带入，可在发送前修改。</small><button type="button" className="primary" disabled={!reviewSend.message.trim()} onClick={publishReviewSend}>确认发送</button></div></>}</div>}
        {quizReviewSourceTime===m.time&&<section className="teach-quiz-inline-review" aria-label="题目审校"><header><div><span>题目审校</span><b>核对后加入课程题库</b><small>加入题库后仍为未发布状态，发布由教师另行确认。</small></div><button type="button" aria-label="关闭题目审校" onClick={()=>setQuizReviewSourceTime(undefined)}>×</button></header>{quizReviewRows.length?<><div className="teach-quiz-batch-toolbar"><label><input type="checkbox" checked={quizReviewRows.filter(row=>!row.alreadySaved).length>0&&quizReviewRows.filter(row=>!row.alreadySaved).every(row=>row.selected)} onChange={e=>setQuizReviewRows(rows=>rows.map(row=>row.alreadySaved?row:{...row,selected:e.target.checked}))}/>选择全部待审校题目</label><span>{quizReviewRows.filter(row=>row.selected&&!row.alreadySaved).length} 道待加入 · {quizReviewRows.filter(row=>row.alreadySaved).length} 道已在题库</span></div>{quizReviewError&&<p className="teach-quiz-review-error" role="status">{quizReviewError}</p>}<div className="teach-quiz-inline-list">{quizReviewRows.map((row,index)=><article className={'teach-quiz-review'+(row.alreadySaved?' is-saved':'')} key={row.key}><div className="teach-quiz-review-summary"><label><input type="checkbox" disabled={row.alreadySaved} checked={row.selected} onChange={e=>updateQuizReview(row.key,{selected:e.target.checked})}/><span><b>{index+1}. {row.question||'未填写题目'}</b><small>{row.point||'未填写知识点'}{row.material?' · '+row.material:''}</small></span></label><span className="teach-quiz-status">{row.alreadySaved?'已在题库':row.selected?'待加入':'未选择'}</span></div><details><summary>核对并编辑题目</summary><div className="teach-quiz-edit-grid"><label className="field">知识点<input maxLength={100} value={row.point} onChange={e=>updateQuizReview(row.key,{point:e.target.value})}/></label><label className="field">关联资料<select value={row.material} onChange={e=>updateQuizReview(row.key,{material:e.target.value})}><option value="">不指定</option>{course.materials.map(material=><option key={material} value={material}>{material}</option>)}</select></label><label className="field teach-quiz-question-field">题干<textarea rows={2} maxLength={500} value={row.question} onChange={e=>updateQuizReview(row.key,{question:e.target.value})}/></label>{row.options.map((option,optionIndex)=><label className="field" key={optionIndex}>选项 {String.fromCharCode(65+optionIndex)}<input maxLength={200} value={option} onChange={e=>updateQuizReview(row.key,{options:row.options.map((old,i)=>i===optionIndex?e.target.value:old)})}/></label>)}<label className="field">正确选项<select value={row.correct} onChange={e=>updateQuizReview(row.key,{correct:Number(e.target.value)})}>{row.options.map((_,optionIndex)=><option key={optionIndex} value={optionIndex}>{String.fromCharCode(65+optionIndex)}</option>)}</select></label><label className="field teach-quiz-question-field">答案解析<textarea rows={2} maxLength={1000} value={row.explanation} onChange={e=>updateQuizReview(row.key,{explanation:e.target.value})}/></label></div></details></article>)}</div><div className="teach-quiz-inline-footer"><small>仅保存所选题目，不会自动发布给学生。</small><div><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>取消</button><button type="button" className="primary" onClick={saveQuizReview}>加入课程题库</button></div></div></>:<div className="teach-quiz-batch-empty"><b>这条回复没有可整理的题目</b><p>选择上方“AI 出题”，先生成题目后即可在这里审核。</p><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>关闭</button></div>}</section>}
      </div>
     </article>)}
     {pendingTurn&&<article className="teach-pending-turn" aria-live="polite"><small className="teach-message-meta">{pendingTurn.mode} · 已发送</small><p className="teach-question">{pendingTurn.question}</p><div className="teach-pending-answer">正在生成回复…</div></article>}
    </div>
    {citation&&<div className="teach-citation-context"><span>引用原文 · {citation.material} / {citation.label}</span><button disabled={busy} onClick={()=>setCitation(undefined)}>移除引用</button></div>}
    {busy&&<div className="teach-read-progress" role="status">{progress?<><span>读取资料 {progress.done}/{progress.total}</span><progress value={progress.done} max={progress.total}/></>:<span>{backgroundGenerating?'已发送 · 正在后台生成，可继续输入':'正在准备教学内容'}</span>}<button onClick={cancelReading}>{progress?'取消读取':'停止等待'}</button></div>}
    {feedback&&<p className="teach-feedback" role="status">{feedback}</p>}
    {overLimit&&<p className="teach-feedback" id="teaching-question-limit" role="alert">{translate('教学问题过长，请缩短后发送。')} {question.length}/{teachingQuestionLimit(mode)}</p>}
    {recovery.pending&&!busy&&<div className="teach-study-insight-refresh">
     <p>有一笔教学请求待核对。查询回执不会再次调用模型。</p>
     <button type="button" onClick={()=>void checkPrevious(false)}>核对上次请求</button>
     {recovery.reviewed&&<button type="button" onClick={()=>void recovery.dismiss().catch(e=>setFeedback(e.message))}>清除已核对记录</button>}
    </div>}
    {(insightOutdated||studyInsightRefreshNeeded)&&<div className="teach-study-insight-refresh"><p role="status">自动汇总需要重新生成并核对，旧汇总不会发送。也可以清空输入后手工提问。</p><button type="button" disabled={busy||!studyInsight.hasData} onClick={()=>openStudyInsight()}>重新生成匿名摘要</button></div>}
    {mode==='批阅'&&<div className="teach-review-work-picker"><label>待批阅作业<select aria-label="选择待批阅作业" value={reviewWork?.id||''} onChange={e=>setReviewWorkId(Number(e.target.value)||undefined)}><option value="" disabled>请选择待批阅作业</option>{pendingWorkRows.map(work=><option key={work.id} value={work.id}>{work.title} · {store.users.find(u=>u.id===work.studentId)?.name||work.studentId}</option>)}</select></label><button type="button" disabled={!reviewWork||busy} onClick={()=>loadWorkForAIReview(reviewWork)}>载入到对话框</button></div>}
    {prepPromptPickerOpen&&mode==='备课'&&<section className="teach-question-prompt-picker" aria-label="AI 备课示例"><div className="teach-question-prompt-heading"><div><span>AI 备课</span><b>从一个备课示例开始</b><small>点击示例填入下方输入框，可继续修改后发送。</small></div><button type="button" aria-label="收起备课示例" onClick={()=>setPrepPromptPickerOpen(false)}>×</button></div><div className="teach-question-prompt-options">{modeGuides['备课'].prompts.map((prompt,index)=><button type="button" className={'teach-question-prompt-option'+(question===prompt?' is-selected':'')} key={prompt} disabled={busy} aria-pressed={question===prompt} onClick={()=>{replaceQuestion(prompt);setFeedback('');requestAnimationFrame(()=>questionRef.current?.focus())}}><span>{String(index+1).padStart(2,'0')}</span><b>{prompt}</b><i aria-hidden="true">{question===prompt?'✓':'＋'}</i></button>)}</div></section>}
    {questionPromptPickerOpen&&mode==='出题'&&<section className="teach-question-prompt-picker" aria-label="出题提示"><div className="teach-question-prompt-heading"><div><span>AI 出题</span><b>选择一个出题方向</b><small>选择后会在当前会话生成题目，生成后可直接审校。</small></div><button type="button" aria-label="关闭出题提示" onClick={()=>setQuestionPromptPickerOpen(false)}>×</button></div><div className="teach-question-prompt-options">{modeGuides['出题'].prompts.map((prompt,index)=><button type="button" className="teach-question-prompt-option" key={prompt} disabled={busy} onClick={()=>{replaceQuestion(prompt);setQuestionPromptPickerOpen(false);setFeedback('正在准备出题请求…');void send(prompt,'出题')}}><span>{String(index+1).padStart(2,'0')}</span><b>{prompt}</b><i aria-hidden="true">→</i></button>)}</div></section>}
    <form onSubmit={e=>{e.preventDefault();void send()}}><textarea ref={questionRef} aria-label="教学问题" placeholder={backgroundGenerating?'可继续输入下一条教学问题':'输入教学问题或备课要求'} aria-invalid={overLimit} aria-describedby={overLimit?'teaching-question-limit':undefined} disabled={busy&&!backgroundGenerating} value={question} onChange={e=>{const text=e.target.value;setQuestion(text);setFeedback('');if(!text.trim()||!studyInsightDraft&&!isGeneratedStudyInsight(text)){setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false)}}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     <div className="teach-compose-actions"><button type="button" className="teach-review-shortcut" disabled={busy||!sources.length} onClick={prepareReviewPrompt}>AI 整理复习资料</button><small>{backgroundGenerating?'当前内容已发送 · 可继续输入，完成后发送下一条':mode==='学情分析'?'基于匿名课程汇总数据 · Ctrl/⌘ + Enter 发送':sources.length?'结合所选课程资料 · Ctrl/⌘ + Enter 发送':'请先勾选课程资料'}</small><button className="primary" disabled={busy||overLimit||!question.trim()||(mode!=='学情分析'&&!sources.length)}>{backgroundGenerating?'生成中…':busy?'处理中…':'发送'}</button></div></form>
   </section>
    <section className="teach-panel teach-tools" aria-label="教学工具"><div className="teach-tools-heading"><h2>教学工具</h2><button type="button" onClick={()=>setToolsOpen(false)} aria-label="收起教学工具">×</button></div>
      <div className="teach-tool-section"><div className="teach-tool-section-heading"><h3>AI 教学辅助</h3><span>生成后在会话中处理</span></div>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||!sources.length} onClick={openAIPrep}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>AI 备课</b><small>{sources.length?'结合已选课程资料生成教学内容':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||!sources.length} onClick={openAIQuestionReview}><span className="teach-tool-icon"><TeachIcon name="quiz"/></span><span><b>AI 出题</b><small>{sources.length?'选择出题方向，生成后直接在会话中审校':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingQARequests.length||busy||!sources.length} onClick={()=>setQaReviewLaunch(value=>value+1)} aria-label={pendingQARequests.length?`AI 学生疑问整理，${pendingQARequests.length} 组待处理`:'当前没有待处理的学生疑问'}><span className="teach-tool-icon"><TeachIcon name="qa"/></span><span><b>AI 学生疑问整理{pendingQARequests.length?' · '+pendingQARequests.length+' 组待处理':''}</b><small>{!pendingQARequests.length?'当前课程暂无待处理问题':!sources.length?'请先勾选课程资料':'结合已选资料拟答，审核后加入问答库'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingWorks} onClick={()=>loadWorkForAIReview(pendingWorkRows[0])} aria-label={pendingWorks?`AI 辅助批阅，${pendingWorks} 份待批阅作业`:'当前没有待批阅作业'}><span className="teach-tool-icon"><TeachIcon name="check"/></span><span><b>AI 辅助批阅{pendingWorks>0?' · '+pendingWorks+' 份待批阅':''}</b><small>{pendingWorks?'载入学生作答，在会话中结合课程资料生成批阅建议':'当前课程暂无待批阅作业'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!studyInsight.hasData||busy} onClick={()=>openStudyInsight()} aria-label={studyInsight.hasData?'AI 学情分析，打开会话并预填匿名课程汇总数据':'暂无课程学习记录可分析'}><span className="teach-tool-icon"><TeachIcon name="chart"/></span><span><b>AI 学情分析</b><small>{studyInsight.hasData?studyInsight.summary:'暂无自测、成绩或复习记录'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    </div>
    <CourseQARequestPanel store={store} user={user} courseId={course.id} setStore={setStore} notify={notify} onAIDraft={aiDraftStudentQuestion} disabled={busy||!sources.length} launchToken={qaReviewLaunch}/>
    <h2 className="teach-recent-title">最近备课笔记</h2>
    {notes.length?notes.map(n=><button key={n.id} className="teach-note" onClick={()=>onNote(n.id)}>{n.title}</button>):<p className="teach-hint">暂无本课程备课笔记。</p>}
    {!!notes.length&&<button onClick={()=>onTool('学习笔记',course.id)}>查看备课笔记 →</button>}
   </section>
  </div>
  {preview&&<CourseDocumentPreview course={course} name={preview.name} initialLabel={preview.label} onClose={()=>setPreview(null)} studyLabel="引用本页提问" onStudy={busy?undefined:section=>citeSection(preview.name,section)}/>}
  {draft&&<TeachingDraftDialog draft={draft} onChange={changeDraft} onClose={()=>setDraft(null)} onDiscard={()=>{setDraft(null);setSavedDraft(null)}} onSave={saveDraft}/>}
 </div>;
}

function escapeDraftHtml(value:string){return value.replace(/[&<>\"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[char]||char))}
function draftMarkdownToHtml(value:string){
 const lines=value.replace(/\r\n?/g,'\n').split('\n'),out:string[]=[];let listType:''|'ul'|'ol'='';
 const closeList=()=>{if(listType){out.push(`</${listType}>`);listType=''}};
 for(const raw of lines){const line=raw.trim();if(!line){closeList();continue}const heading=line.match(/^(#{1,4})\s+(.+)$/),item=line.match(/^([-*+] |\d+\. )(.+)$/);
  if(heading){closeList();const level=Math.min(4,heading[1].length);out.push(`<h${level}>${escapeDraftHtml(heading[2])}</h${level}>`);continue}
  if(item){const type=/^\d/.test(item[1])?'ol':'ul';if(listType!==type){closeList();listType=type;out.push(`<${type}>`)}out.push(`<li>${escapeDraftHtml(item[2])}</li>`);continue}
  closeList();out.push(`<p>${escapeDraftHtml(line)}</p>`)
 }
 closeList();return out.join('')||'<p><br></p>';
}
function draftHtmlToMarkdown(root:HTMLElement){
 const lines:string[]=[];
 const walk=(node:Node,depth=0):string=>{
  if(node.nodeType===Node.TEXT_NODE)return node.textContent||'';
  if(!(node instanceof HTMLElement))return Array.from(node.childNodes).map(child=>walk(child,depth)).join('');
  const tag=node.tagName.toLowerCase(),text=Array.from(node.childNodes).map(child=>walk(child,depth+(tag==='ul'||tag==='ol'?1:0))).join('');
  if(/^h[1-4]$/.test(tag))return `${'#'.repeat(Number(tag[1]))} ${text.trim()}\n\n`;
  if(tag==='p'||tag==='div')return `${text.trim()}\n\n`;
  if(tag==='li')return `${'  '.repeat(Math.max(0,depth-1))}${node.parentElement?.tagName==='OL'?'1.':'-'} ${text.trim()}\n`;
  if(tag==='ul'||tag==='ol')return `${text}\n`;
  if(tag==='br')return '\n';
  return text;
 };
 for(const child of Array.from(root.childNodes))lines.push(walk(child));
 return lines.join('').replace(/\n{3,}/g,'\n\n').trim();
}

function TeachingDraftDialog({draft,onChange,onClose,onDiscard,onSave}:{draft:{title:string;content:string};onChange:(d:{title:string;content:string})=>void;onClose:()=>void;onDiscard:()=>void;onSave:()=>void}){
 const close=()=>onClose();
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay"><div className="modal teach-draft-modal" ref={ref} role="dialog" aria-modal="true" aria-label="编辑教案提纲">
  <div className="teach-draft-head"><div><span>AI 备课草稿</span><h2>编辑教案提纲</h2><p>可直接在排版后的正文中修改标题、段落和分点内容。</p></div><div className="teach-draft-head-actions"><button onClick={close} aria-label="关闭">×</button></div></div>
  <label className="field teach-draft-title">标题<input maxLength={120} value={draft.title} onChange={e=>onChange({...draft,title:e.target.value})}/></label>
  <section className="teach-draft-document" aria-label="可编辑教案提纲"><header><b>教案提纲</b><small>点击正文即可编辑 · 标题与列表格式会保留</small></header><div className="teach-draft-document-content teach-draft-editable" contentEditable suppressContentEditableWarning role="textbox" aria-label="可编辑提纲正文" aria-multiline="true" dangerouslySetInnerHTML={{__html:draftMarkdownToHtml(draft.content||'')}} onBlur={event=>{const content=draftHtmlToMarkdown(event.currentTarget);if(content!==draft.content)onChange({...draft,content})}}/></section>
  <div className="teach-draft-footer"><p className="teach-hint">关闭后可在本次浏览器会话中继续编辑。</p><div className="modal-actions"><button onClick={()=>{if(window.confirm('确定丢弃这份未保存的提纲？'))onDiscard()}}>丢弃草稿</button><button onClick={close}>稍后编辑</button><button className="primary" disabled={!draft.title.trim()||!draft.content.trim()} onClick={onSave}>保存至备课笔记</button></div></div>
 </div></div>;
}
