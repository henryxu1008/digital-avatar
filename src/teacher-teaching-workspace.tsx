import {courseDisplayLabel} from './course-display';
import {CourseQARequestPanel} from './course-qa-request-ui';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User} from './identity';
import {recordCourseChat,resolvePublishedCourseQA,visibleCourseChats,scopedState} from './identity';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import type {DocumentHit} from './course-file-meta';
import {materialSections} from './course-materials';
import {CourseDocumentPreview} from './course-document-ui';
import {notesFor,noteSourceAllowed,saveLearningNote} from './learning-notes';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {teachingScenes,teachingContext,recommendTeachingFiles,teachingMessages,teachingQuote,commitTeachingTurn} from './teaching-intelligence';
import type {TeachingQuiz} from './teaching-intelligence';
import {resolveModelRoute} from './model-routing';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {modelPointRates} from './model-point-pricing';
import {providerKey} from './provider-catalog';
import {spendablePoints} from './wallet-allocation';
import {persistEditorStore} from './local-persistence';
import {contentBlocked} from './content-safety';
import {MediaStudio} from './media-studio';
import './teacher-teaching-workspace.css';

type Props={store:Store;user:User;course:Course;courses:Course[];onCourse:(id:number)=>void;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onTool:(page:string,id:number)=>void;onNote:(id:string)=>void;onQA:(id:string,version:number)=>void;onCreateQA:(draft:{question:string;answer:string;source:string;requestIds?:string[];courseId?:number})=>void;onCreateQuiz:(draft:{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number})=>void};
const modes=['备课','出题','答疑','批阅'] as const;
const prompts:Record<typeof modes[number],string>={备课:'请整理本次授课的教学重点',出题:'请根据所选资料生成练习题及解析',答疑:'请解释所选资料中的核心概念',批阅:'请按课程标准分析匿名作答并给出修改建议。评分标准：……；匿名作答：……。请勿直接发布成绩。'};
const scene:Record<typeof modes[number],string>={备课:'课前预习',出题:'考前冲刺',答疑:'课堂答疑',批阅:'作业辅导'};
const guidance:Record<typeof modes[number],string>={备课:'备课建议：先核对概念，再安排课堂活动与课后练习。',出题:'出题建议：围绕原文确定知识点，在测验配置中填写选项和解析。',答疑:'答疑建议：核对原文和课程问答后，再向学生解释。',批阅:'批阅建议：结合原文核对关键得分点，在作业页面复核并发布成绩。'};
const modeHints:Record<typeof modes[number],string>={备课:'结合课程资料整理教学重点与课堂活动。',出题:'提取知识点，准备练习题与解析。',答疑:'参考课程原文，解释概念与问题。',批阅:'输入评分标准和匿名作答，获得建议后由教师复核成绩。'};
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
function teachingAnswer(m:{mode:string;a:string;qaRef?:unknown;documentRef?:unknown;teachingResult?:unknown}){
 if(m.teachingResult)return m.a;
 const selected=modes.find(x=>scene[x]===m.mode)||'答疑';
 return m.qaRef||m.documentRef?m.a+'\n\n'+guidance[selected]:'未匹配到课程原文或已发布问答。请补充具体知识点，或检查所选资料。\n\n'+guidance[selected];
}

export function TeacherTeachingWorkspace({store,user,course,courses,onCourse,setStore,notify,onTool,onNote,onQA,onCreateQA,onCreateQuiz}:Props){
 const storageKey='teacher-workspace:'+user.id+':'+course.id;
 const [initial]=useState(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved)return {
   sources:course.materials.filter(m=>!!course.materialAssets?.[m]&&(!Array.isArray(saved.sources)||saved.sources.includes(m))),
   mode:modes.find(m=>m===saved.mode)||'备课' as const,
   question:typeof saved.question==='string'?saved.question.slice(0,2000):'',
   citation:saved.citation&&course.materialAssets?.[saved.citation.material]?.id===saved.citation.assetId&&typeof saved.citation.label==='string'&&typeof saved.citation.excerpt==='string'&&saved.citation.excerpt.length<=800?saved.citation as DocumentHit:undefined
  }}catch{}
  return {sources:course.materials.filter(m=>!!course.materialAssets?.[m]),mode:'备课' as const,question:'',citation:undefined};
 });
 const [sources,setSources]=useState(initial.sources),[mode,setMode]=useState<typeof modes[number]>(initial.mode);
 const [sourceQuery,setSourceQuery]=useState('');
 const [feedback,setFeedback]=useState('');
 const [mediaOpen,setMediaOpen]=useState(false);
 const [historyQuery,setHistoryQuery]=useState(''),[historyMode,setHistoryMode]=useState('全部'),[historyLimit,setHistoryLimit]=useState(20);
 const [question,setQuestion]=useState(initial.question),[busy,setBusy]=useState(false),[preview,setPreview]=useState<{name:string;label?:string}|null>(null);
 const [citation,setCitation]=useState<DocumentHit|undefined>(initial.citation);const questionRef=useRef<HTMLTextAreaElement>(null);
 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const operation=useRef(0),activeOperation=useRef(false),historyAnchor=useRef<{height:number;top:number}|null>(null),fileCache=useRef(new Map<string,Promise<Awaited<ReturnType<typeof loadCourseFile>>['sections']>>());
 const [answerMode,setAnswerMode]=useState<'model'|'local'>(()=>resolveModelRoute(store,user,teachingScenes[initial.mode],course.id,true).modelId!==undefined?'model':'local'),[credential,setCredential]=useState({fingerprint:'',key:''});
 const abortRef=useRef<AbortController|null>(null),latestStore=useRef(store);latestStore.current=store;
 const route=resolveModelRoute(store,user,teachingScenes[mode],course.id,true);
 const selectedModel=store.models.find(m=>m.id===route.modelId),connection=selectedModel&&modelConnection(selectedModel);
 const rates=selectedModel&&modelPointRates(store,selectedModel.id);
 const modelError=route.error||(!selectedModel||!connection?'暂无可用模型':!rates?'模型尚未配置输入和输出积分费率':'');
 const modelFingerprint=JSON.stringify([selectedModel?.id,selectedModel?.name,connection]);
 const temporaryKey=credential.fingerprint===modelFingerprint?credential.key:'';
 const apiKey=temporaryKey.trim()||providerKey(user.id,selectedModel);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({sources:sources.filter(m=>course.materials.includes(m)),mode,question,citation}))}catch{}},[storageKey,sources,mode,question,citation,course.materials]);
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
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;abortRef.current?.abort()}},[]);
 const messages=visibleCourseChats(store,user,course.id),notes=notesFor(store,user).filter(n=>n.courseId===course.id&&noteSourceAllowed(store,user,n)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5);
 const matchingMessages=messages.filter(m=>(historyMode==='全部'||m.mode===scene[historyMode as typeof modes[number]])&&[m.q,m.a,...m.sources].join(' ').toLocaleLowerCase().includes(historyQuery.trim().toLocaleLowerCase()));
 const shownMessages=matchingMessages.slice(-historyLimit);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[messages.length]);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[historyQuery,historyMode]);
 useLayoutEffect(()=>{const el=messagesRef.current,anchor=historyAnchor.current;if(el&&anchor){el.scrollTop=anchor.top+el.scrollHeight-anchor.height;historyAnchor.current=null}},[historyLimit]);
 function moreHistory(){const el=messagesRef.current;if(el)historyAnchor.current={height:el.scrollHeight,top:el.scrollTop};setHistoryLimit(n=>n+20)}
 const cls=store.classes.find(c=>c.id===course.classId);
 const activeStudents=(cls?.studentIds||[]).filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));
 const courseWorks=scopedState(store,user).works.filter(w=>w.courseId===course.id);
 const pendingWorks=courseWorks.filter(w=>w.status==='待批阅').length;
 const {books,unassigned}=materialSections(course);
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
  async function worker(){while(cursor<selected.length&&operation.current===token&&mounted.current){const i=cursor++,material=selected[i],asset=course.materialAssets?.[material];
   if(asset)try{let pending=fileCache.current.get(asset.id);if(!pending){pending=loadCourseFile(asset).then(d=>d.sections).catch(e=>{fileCache.current.delete(asset.id);throw e});if(fileCache.current.size>=40){const oldest=fileCache.current.keys().next().value;if(oldest)fileCache.current.delete(oldest)}fileCache.current.set(asset.id,pending)}files[i]={material,assetId:asset.id,sections:await pending}}catch{}
   done++;if(operation.current===token&&mounted.current)setProgress({done,total:selected.length});
  }}
  await Promise.all(Array.from({length:Math.min(4,selected.length)},()=>worker()));
  return {files:files.filter((f):f is NonNullable<typeof f>=>!!f),unavailable:selected.filter(m=>!files.some(f=>f?.material===m))};
 }
 async function recommend(){
  if(activeOperation.current||!question.trim())return;
  const token=++operation.current;activeOperation.current=true;setBusy(true);setFeedback('');
  try{const {files}=await loadSelected(token,availableSources);if(!mounted.current||operation.current!==token)return;
   const matches=recommendTeachingFiles(files,question);
   if(!matches.length){setFeedback('未找到相关资料，请调整问题或手动选择。');return}
   setSources(old=>[...new Set([...old,...matches])]);setFeedback('已添加相关资料 · '+matches.join('、'));
  }catch{if(mounted.current&&operation.current===token)setFeedback('资料推荐失败，请手动选择。')}
  finally{if(mounted.current&&operation.current===token){activeOperation.current=false;setBusy(false);setProgress(null)}}
 }
 function cancelReading(){operation.current++;abortRef.current?.abort();activeOperation.current=false;setBusy(false);setProgress(null);setFeedback('已停止等待，输入内容已保留。模型服务可能已处理请求。')}
 function citeSection(name:string,section?:{label:string;text:string}){
  const asset=course.materialAssets?.[name];if(!asset||!section?.text.trim())return;
  setCitation({material:name,assetId:asset.id,label:section.label,excerpt:section.text.trim().slice(0,800)});
  setSources(old=>old.includes(name)?old:[...old,name]);setQuestion((old:string)=>old.trim()?old:'请解释所引用原文的核心概念');setPreview(null);
  requestAnimationFrame(()=>questionRef.current?.focus());
 }
 async function sendLocal(){
  const q=question.trim();if(activeOperation.current||!q||!sources.length)return;
  const token=++operation.current;activeOperation.current=true;setBusy(true);setFeedback('');
  try{
   const direct=citation&&sources.includes(citation.material)&&course.materialAssets?.[citation.material]?.id===citation.assetId?citation:undefined;
   const qa=direct?undefined:resolvePublishedCourseQA(store,user,course.id,q),loaded=qa||direct?{files:[],unavailable:[]}:await loadSelected(token),files=loaded.files;
   if(!mounted.current||operation.current!==token)return;
   if(!qa&&!direct&&!files.length){setFeedback('所选资料原文无法读取，请预览检查或重新上传。问题已保留。');return}
   const hit=direct||matchDocumentSections(files,q),input={courseId:course.id,q,mode:scene[mode],sources:qa?sources:direct?[direct.material]:files.map(f=>f.material),documentHit:hit,preferDocument:!!direct};
   const next=recordCourseChat(store,user,input);if(next===store){setFeedback('未发送，请检查课程授权和所选资料。');return}
   setStore(s=>recordCourseChat(s,user,input));setQuestion('');setCitation(undefined);setHistoryQuery('');setHistoryMode('全部');setHistoryLimit(20);
   if(loaded.unavailable.length)setFeedback('部分资料无法读取，已使用其余资料。');else if(!qa&&!hit)setFeedback('未匹配到资料原文，可补充章节名称或更具体的问题。');
  }catch{if(mounted.current&&operation.current===token)setFeedback('发送失败，请检查资料后重试。问题已保留。')}finally{if(mounted.current&&operation.current===token){activeOperation.current=false;setBusy(false);setProgress(null)}}
 }
 async function send(lessonRequest?:string){
  if(answerMode==='local'){await sendLocal();return}
  const q=(lessonRequest||question).trim(),turnMode=lessonRequest?'备课':mode;
  const turnRoute=resolveModelRoute(store,user,teachingScenes[turnMode],course.id,true);
  const selectedModel=store.models.find(m=>m.id===turnRoute.modelId),connection=selectedModel&&modelConnection(selectedModel);
  const rates=selectedModel&&modelPointRates(store,selectedModel.id);
  const fingerprint=JSON.stringify([selectedModel?.id,selectedModel?.name,connection]);
  const apiKey=(credential.fingerprint===fingerprint?credential.key.trim():'')||providerKey(user.id,selectedModel);
  const modelError=turnRoute.error||(!selectedModel||!connection?'暂无可用模型':!rates?'模型尚未配置输入和输出积分费率':'');
  if(activeOperation.current||!q||!sources.length)return;
  if(modelError||!selectedModel||!connection||!rates){setFeedback(modelError||'模型配置不可用。');return}
  if(!isLocalConnection(connection)&&!apiKey){setFeedback('请填写本次临时 API Key，或联系管理员配置模型。');return}
  if(contentBlocked(store,q,'对话输入')){setFeedback('问题未通过内容安全规则。');return}
  const token=++operation.current,controller=new AbortController();abortRef.current=controller;
  activeOperation.current=true;setBusy(true);setFeedback('');
  try{
   const loaded=await loadSelected(token);if(!mounted.current||operation.current!==token)return;
   const hits=teachingContext(loaded.files,q);if(!hits.length){setFeedback('所选资料没有可读取的原文，请检查文件。');return}
   const messages=teachingMessages(turnMode,q,hits,visibleCourseChats(store,user,course.id).filter(h=>h.sources.every(s=>sources.includes(s))));
   const estimate=teachingQuote(messages,rates),wallet=store.personal[user.id];
   const available=wallet?Math.min(wallet.points,spendablePoints(wallet.ledger)):0;
   if(available<estimate){setFeedback('共享积分不足，预计需 '+estimate.toFixed(4)+' 积分。');return}
   if(!window.confirm('使用 '+selectedModel.name+' 生成教学内容？预估参考 '+estimate.toFixed(4)+' 积分，实际按返回 Token 结算。所选原文将发送至配置的模型服务。'))return;
   setProgress(null);setFeedback('正在生成教学内容。');
   const result=await requestModelConnection(connection,selectedModel.name,apiKey,messages,controller.signal,true);
   if(!mounted.current||operation.current!==token)return;
   const current=latestStore.current,next=commitTeachingTurn(current,user,{id:crypto.randomUUID(),courseId:course.id,mode:turnMode,question:q,hits,modelId:selectedModel.id,modelFingerprint:JSON.stringify(selectedModel),result});
   if(next===current){setFeedback('课程权限、模型配置、余额或内容规则已变化，本轮未入账。请核对后重试。');return}
   persistEditorStore(next,current);latestStore.current=next;setStore(next);
   setQuestion('');setCitation(undefined);setHistoryQuery('');setHistoryMode('全部');setHistoryLimit(20);
   setFeedback(loaded.unavailable.length?'已生成，部分资料无法读取。':'教学内容已生成。');
   if(lessonRequest){const last=next.personal[user.id].courseChats?.at(-1),lesson=last?.teachingResult?.lesson;
    if(lesson){const d={title:(course.name+' · 教案提纲').slice(0,120),content:lesson};const versions=Object.fromEntries(hits.map(h=>[h.material,h.assetId]));
     setDraftSources(Object.keys(versions));setSavedDraft({...d,sources:Object.keys(versions),versions});setDraft(d)}
   }
  }catch(e){if(mounted.current&&operation.current===token)setFeedback(controller.signal.aborted?'已停止等待。模型服务可能已处理请求。':e instanceof Error?e.message:'生成失败，请重试。')}
  finally{if(mounted.current&&operation.current===token){activeOperation.current=false;setBusy(false);setProgress(null);abortRef.current=null}}
 }
 async function outline(){
  if(activeOperation.current)return;if(savedDraft){setDraft({title:savedDraft.title,content:savedDraft.content});setDraftSources(savedDraft.sources);return}if(!sources.length)return;
  if(answerMode==='model'){await send('请根据所选资料生成可编辑的教学提纲，包含目标、重点难点、课时安排、活动和练习，填写 lesson 字段。');return}
  const token=++operation.current;activeOperation.current=true;setBusy(true);setFeedback('');
  try{
   const {files,unavailable}=await loadSelected(token);if(!mounted.current||operation.current!==token)return;
   const excerpts=files.flatMap(f=>f.sections.filter(s=>s.text.trim()).slice(0,2).map(s=>({source:f.material+' · '+s.label,text:s.text.trim().slice(0,400)})));
   if(!excerpts.length){setFeedback('所选资料没有可读取的原文，请预览检查或重新上传课程资料。');return}
   let remaining=17500;const included=excerpts.filter(x=>{const size=x.source.length+x.text.length+12;if(size>remaining)return false;remaining-=size;return true});
   setDraftSources(files.map(f=>f.material));
   const next={title:(course.name+' · 教学提纲').slice(0,120),content:'一、教学目标\n请结合课程要求填写教学目标。\n\n二、核心内容（原文摘录）\n'+included.map(x=>'• '+x.text+'\n  来源：'+x.source).join('\n\n')+'\n\n三、课堂活动\n请补充活动安排与时间。\n\n四、课后练习\n请补充练习与评价标准。'};
   setSavedDraft({...next,sources:files.map(f=>f.material),versions:Object.fromEntries(files.map(f=>[f.material,f.assetId]))});setDraft(next);
   if(included.length<excerpts.length)setFeedback('资料较多，提纲仅摘录部分原文，可继续补充。');else if(unavailable.length)setFeedback('部分资料无法读取，提纲仅使用可读取资料。');
  }catch{if(mounted.current&&operation.current===token)setFeedback('提纲整理失败，请检查资料后重试。')}finally{if(mounted.current&&operation.current===token){activeOperation.current=false;setBusy(false);setProgress(null)}}
 }
 function saveDraft(){
  if(!draft)return;
  const next=saveLearningNote(store,user,{...draft,courseId:course.id,sourceMaterials:draftSources,sourceVersions:savedDraft?.versions});
  if(next===store){notify('保存失败，请检查内容与课程资料授权。');return}
  setStore(next);setDraft(null);setSavedDraft(null);notify('已保存至备课笔记，仅本人可见。');
 }
 const sourceRow=(name:string)=><div className="teach-source-row" key={name}><label><input type="checkbox" checked={sources.includes(name)} disabled={busy||!course.materialAssets?.[name]} onChange={()=>toggle(name)}/><span>{name}{!course.materialAssets?.[name]&&<small className="teach-missing-source">未上传原文</small>}</span></label><button type="button" aria-label={'预览 '+name} disabled={busy||!course.materialAssets?.[name]} onClick={()=>setPreview({name})}>预览</button></div>;
 function editQuestion(q:string){if(question.trim()&&question!==q&&!window.confirm('用此问题替换当前未发送的内容？'))return;setQuestion(q);setFeedback('');requestAnimationFrame(()=>questionRef.current?.focus())}
 function toggleGroup(names:string[]){setSources(old=>names.every(n=>old.includes(n))?old.filter(n=>!names.includes(n)):[...new Set([...old,...names])])}
 return <div className="teach-workspace">
  <header className="teach-heading"><div className="teach-heading-title"><span className="teach-heading-icon"><TeachIcon name="book"/></span><div><h1>教学工作台</h1><p>围绕授权课程备课、整理问答与开展教学辅助。</p></div></div>
   <div className="teach-course-context"><label><span>授课课程</span><select aria-label="教学工作台课程" disabled={busy} value={course.id} onChange={e=>onCourse(Number(e.target.value))}>{courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label>
   <span className="teach-class">授课班级 · {cls?.name||'未分配'}</span></div></header>
  <div className="teach-grid">
   <section className="teach-panel teach-sources"><h2>课程与资料</h2><p className="teach-hint">勾选本次使用的资料 · 已选 {sources.length} / 可用 {availableSources.length}</p>
    {!!course.materials.length&&<><input className="teach-source-search" aria-label="搜索课程资料" placeholder="搜索资料、书名或章节" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/><div className="teach-source-actions"><button disabled={busy||!visibleSources.some(m=>!sources.includes(m))} onClick={selectVisible}>{sourceQuery.trim()?'全选结果':'全选'}</button><button disabled={busy||!sources.length} onClick={()=>setSources([])}>清空选择</button>{sourceQuery&&<button onClick={()=>setSourceQuery('')}>清除搜索</button>}</div></>}
    <div className="teach-source-list">
    {filteredBooks.map(b=><div className="teach-book" key={b.book}><h3>{b.book}</h3>{b.chapters.map(ch=>{const files=(books.find(x=>x.book===b.book)?.chapters.find(x=>x.chapter===ch.chapter)?.files||[]).filter(n=>!!course.materialAssets?.[n]);return <div key={ch.chapter}><div className="teach-chapter-head"><h4>{ch.chapter}</h4>{files.length>1&&<button disabled={busy} onClick={()=>toggleGroup(files)}>{files.every(n=>sources.includes(n))?'取消本章':'选择本章'}</button>}</div>{ch.files.map(sourceRow)}</div>})}</div>)}
    {!!filteredOther.length&&<div className="teach-book"><h3>其他资料</h3>{filteredOther.map(sourceRow)}</div>}
    {!!course.materials.length&&!filteredBooks.length&&!filteredOther.length&&<p className="teach-hint">没有匹配的资料，请调整搜索词。</p>}
    {!course.materials.length&&<p className="teach-hint">暂无课程资料，请先管理教材与资料并发布文件。</p>}
    </div>
    <button type="button" onClick={()=>onTool('教材与资料',course.id)}>管理教材与资料 →</button>
   </section>
   <section className="teach-panel teach-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>AI教学助手</h2><span className="teach-local-label">{answerMode==='model'?'模型生成':'本地资料检索'}</span></div>
    <div className="teach-tabs" aria-label="教学场景">{modes.map(m=><button key={m} disabled={busy} aria-pressed={mode===m} onClick={()=>{setMode(m);setFeedback('')}}>{m}</button>)}</div>
    <div className="teach-engine"><label>处理方式 <select aria-label="教学助手处理方式" disabled={busy} value={answerMode} onChange={e=>{setAnswerMode(e.target.value as 'model'|'local');setFeedback('')}}><option value="model">模型生成</option><option value="local">本地原文检索</option></select></label>
     {answerMode==='model'&&<><small>{modelError||('模型 '+selectedModel?.name+' · 输入 '+rates?.inputRate+' / 输出 '+rates?.outputRate+' 积分 / 1000 Token')}</small>
      {connection&&!isLocalConnection(connection)&&<label>临时 API Key<input type="password" autoComplete="off" disabled={busy} value={temporaryKey} placeholder={apiKey&&!temporaryKey?'使用已配置密钥':'仅本次页面使用'} onChange={e=>setCredential({fingerprint:modelFingerprint,key:e.target.value})}/></label>}</>}
     {answerMode==='local'&&<small>匹配课程原文和已发布问答，不调用模型。</small>}
    </div>
    {!!messages.length&&<div className="teach-history-filter"><input aria-label="搜索教学对话" placeholder="搜索本课程对话" value={historyQuery} onChange={e=>{setHistoryQuery(e.target.value);setHistoryLimit(20)}}/><select aria-label="筛选对话场景" value={historyMode} onChange={e=>{setHistoryMode(e.target.value);setHistoryLimit(20)}}><option>全部</option>{modes.map(m=><option key={m}>{m}</option>)}</select></div>}
    <div className="teach-messages" ref={messagesRef} role="log" aria-label="教学对话">{!messages.length&&<div className="teach-chat-empty"><span><TeachIcon name="chat"/></span><strong>{mode}助手</strong><p>{modeHints[mode]}<br/>选择课程资料后输入问题，或使用快捷提问。</p></div>}
     {!!messages.length&&!matchingMessages.length&&<div className="teach-history-empty"><p className="teach-hint">没有匹配的对话，请调整搜索或场景。</p><button onClick={()=>{setHistoryQuery('');setHistoryMode('全部');setHistoryLimit(20)}}>清除对话筛选</button></div>}
     {matchingMessages.length>historyLimit&&<button onClick={moreHistory}>查看更多历史对话</button>}
     {shownMessages.map(m=><article key={m.time}>
      <small className="teach-message-meta">{modes.find(x=>scene[x]===m.mode)||m.mode} · {new Date(m.time).toLocaleString('zh-CN')}</small>
      <p className="teach-question">{m.q}</p><div className="teach-answer"><div>{teachingAnswer(m)}</div>
       {m.teachingResult?.lesson&&m.teachingResult.lesson!==m.a&&<details><summary>查看教案草稿</summary><div>{m.teachingResult.lesson}</div></details>}
       {!!m.teachingResult?.quizzes.length&&<div className="teach-generated-list">{m.teachingResult.quizzes.map((q:TeachingQuiz,i:number)=><div key={i}><span>{i+1}. {q.question}</span><button onClick={()=>onCreateQuiz(q)}>编辑为自测题</button></div>)}</div>}
       <div className="teach-answer-actions">
        {m.teachingResult&&<>
         {m.teachingResult.lesson&&<button onClick={()=>{const d={title:(course.name+' · 教案提纲').slice(0,120),content:m.teachingResult!.lesson!};const versions=m.sourceVersions||{};const materials=m.sources;setDraftSources(materials);setSavedDraft({...d,sources:materials,versions});setDraft(d)}}>编辑教案草稿</button>}
         {m.teachingResult.citations.map((h,i)=><button key={i} onClick={()=>setPreview({name:h.material,label:h.label})}>来源 {i+1} · {h.label}</button>)}
         {m.teachingResult.qa&&<button onClick={()=>onCreateQA({...m.teachingResult!.qa!,source:m.teachingResult!.citations[0]?.material||m.sources[0]})}>整理为课程问答</button>}
         <button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 教学草稿').slice(0,120),content:m.teachingResult?.lesson||m.a,courseId:course.id,chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>保存备课笔记</button>
         <small>{m.modelUsage?.model} · {m.modelUsage?.points.toFixed(4)} 积分</small>
        </>}
        {m.documentRef&&<button onClick={()=>setPreview({name:m.documentRef!.material,label:m.documentRef!.label})}>查看来源 · {m.documentRef.label}</button>}
        {m.qaRef&&<button onClick={()=>onQA(m.qaRef!.id,m.qaRef!.version)}>查看课程问答 · V{m.qaRef.version}</button>}
        {m.documentRef&&<><button onClick={()=>onCreateQuiz({question:m.q.slice(0,500),material:m.documentRef!.material,explanation:m.documentRef!.excerpt.slice(0,1000)})}>整理为自测题</button>
         <button onClick={()=>onCreateQA({question:m.q.slice(0,300),answer:m.documentRef!.excerpt,source:m.documentRef!.material+' · '+m.documentRef!.label})}>整理为课程问答</button></>}
        {!m.teachingResult&&(!m.documentRef&&!m.qaRef?<button onClick={()=>editQuestion(m.q)}>调整提问</button>:
         <button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 备课记录').slice(0,120),content:m.q+'\n\n'+teachingAnswer(m),courseId:course.id,chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'已保存备课笔记':'保存备课笔记'}</button>)}
       </div>
      </div>
     </article>)}
    </div>
    <div className="teach-shortcuts">{!question.trim()?<button onClick={()=>editQuestion(prompts[mode]+(sources[0]?'（资料：'+sources[0]+'）':''))} disabled={busy||!sources.length}>填入{mode}提问</button>:
     <button disabled={busy||!availableSources.length} onClick={()=>void recommend()}>按问题添加相关资料</button>}</div>
    {citation&&<div className="teach-citation-context"><span>引用原文 · {citation.material} / {citation.label}</span><button disabled={busy} onClick={()=>setCitation(undefined)}>移除引用</button></div>}
    {busy&&<div className="teach-read-progress" role="status">{progress?<><span>读取资料 {progress.done}/{progress.total}</span><progress value={progress.done} max={progress.total}/></>:<span>正在生成教学内容</span>}<button onClick={cancelReading}>{progress?'取消读取':'停止等待'}</button></div>}
    {feedback&&<p className="teach-feedback" role="status">{feedback}</p>}
    <form onSubmit={e=>{e.preventDefault();void send()}}><textarea ref={questionRef} aria-label="教学问题" placeholder="输入教学问题或备课要求" maxLength={2000} disabled={busy} value={question} onChange={e=>{setQuestion(e.target.value);setFeedback('')}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     <div className="teach-compose-actions"><small>{sources.length?(answerMode==='model'?'模型生成 · ':'本地检索 · ')+'Ctrl/⌘ + Enter 发送':'请先勾选课程资料'}</small><button className="primary" disabled={busy||!question.trim()||!sources.length}>{busy?'处理中…':'发送'}</button></div></form>
   </section>
   <section className="teach-panel teach-tools"><h2>教学工具</h2>
    <button className="teach-tool teach-outline-tool" disabled={busy||(!sources.length&&!savedDraft)} onClick={()=>void outline()}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>{savedDraft?'继续编辑教案提纲':'生成教案提纲'}</b><small>{savedDraft?'恢复本次浏览器会话中未保存的提纲':sources.length?'摘录所选原文，整理可编辑草稿':'请先勾选课程资料'}</small></span></button>
    {[['配置自测题','AI出题','维护并发布课程自测题','quiz'],['整理课程问答','问答库','维护学生可用的标准答案','qa'],[pendingWorks?'批阅作业':'查看作业','作业与测验',pendingWorks?'待批阅 '+pendingWorks+' 份':courseWorks.length?'查看本课程作业与成绩':'暂无作业，可查看课程作业列表','check'],['查看课程学情','学情分析','查看学习记录与自测表现','chart'],['定向复习资料','教学干预',activeStudents.length?'向学生或班级发送复习内容':'暂无授权学生，请先维护班级名单','target']].map(([label,page,desc,icon])=><button className="teach-tool teach-tool-link" key={page} disabled={page==='教学干预'&&!activeStudents.length} onClick={()=>onTool(page,course.id)}><span className="teach-tool-icon"><TeachIcon name={icon}/></span><span><b>{label}</b><small>{desc}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>)}
    <button className="teach-tool teach-tool-link" onClick={()=>setMediaOpen(true)}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>生成教学媒体</b><small>按需生成课程配图、音频或视频</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <CourseQARequestPanel store={store} user={user} courseId={course.id} setStore={setStore} notify={notify} onCreate={onCreateQA}/>
    <h2 className="teach-recent-title">最近备课笔记</h2>
    {notes.length?notes.map(n=><button key={n.id} className="teach-note" onClick={()=>onNote(n.id)}>{n.title}</button>):<p className="teach-hint">暂无本课程备课笔记。</p>}
    {!!notes.length&&<button onClick={()=>onTool('学习笔记',course.id)}>查看备课笔记 →</button>}
   </section>
  </div>
  {preview&&<CourseDocumentPreview course={course} name={preview.name} initialLabel={preview.label} onClose={()=>setPreview(null)} studyLabel="引用本页提问" onStudy={section=>citeSection(preview.name,section)}/>}
  {mediaOpen&&<TeachingMediaDialog store={store} user={user} course={course} setStore={setStore} onClose={()=>setMediaOpen(false)} onView={()=>{setMediaOpen(false);onTool('学习产物',course.id)}}/>}
  {draft&&<TeachingDraftDialog draft={draft} onChange={changeDraft} onClose={()=>setDraft(null)} onDiscard={()=>{setDraft(null);setSavedDraft(null)}} onSave={saveDraft}/>}
 </div>;
}

function TeachingMediaDialog({store,user,course,setStore,onClose,onView}:{store:Store;user:User;course:Course;setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void;onView:()=>void}){
 const [busy,setBusy]=useState(false);
 const close=()=>{if(!busy)onClose()};
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay"><div className="modal teach-draft-modal" ref={ref} role="dialog" aria-modal="true" aria-label="生成教学媒体"><div className="modal-head"><h2>生成教学媒体</h2><button disabled={busy} onClick={close} aria-label="关闭">×</button></div><p className="teach-hint">关联课程 · {course.name}</p><MediaStudio store={store} user={user} setStore={setStore} courseId={course.id} onViewArtifacts={()=>{if(!busy)onView()}} onBusyChange={setBusy}/></div></div>;
}

function TeachingDraftDialog({draft,onChange,onClose,onDiscard,onSave}:{draft:{title:string;content:string};onChange:(d:{title:string;content:string})=>void;onClose:()=>void;onDiscard:()=>void;onSave:()=>void}){
 const close=()=>onClose();
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay"><div className="modal teach-draft-modal" ref={ref} role="dialog" aria-modal="true" aria-label="编辑教案提纲"><div className="modal-head"><h2>编辑教案提纲</h2><button onClick={close} aria-label="关闭">×</button></div>
  <label className="field">标题<input maxLength={120} value={draft.title} onChange={e=>onChange({...draft,title:e.target.value})}/></label>
  <label className="field">提纲内容<textarea maxLength={20000} rows={14} value={draft.content} onChange={e=>onChange({...draft,content:e.target.value})}/></label>
  <p className="teach-hint">关闭后可在本次浏览器会话中继续编辑。</p>
  <div className="modal-actions"><button onClick={()=>{if(window.confirm('确定丢弃这份未保存的提纲？'))onDiscard()}}>丢弃草稿</button><button onClick={close}>稍后编辑</button><button className="primary" disabled={!draft.title.trim()||!draft.content.trim()} onClick={onSave}>保存至备课笔记</button></div>
 </div></div>;
}
