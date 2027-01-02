import {SchoolPersonalStudioHistory,submitPersonalStudio,usePersonalStudioModels,PersonalStudioModelField} from './school-personal-studio-history';
import {generateLocalPersonalStudio} from './student-studio-ai';
import {settleToken} from './token-accounting';
import {isPersonalStudioRole,personalSpec} from '../shared/personal-studio.ts';
import {studioKindLabel} from './studio-tasks';
import {reserveAction,operationKey} from './school-paid-action';
import {isCardDeckPlan,type StudentQuizType,type StudioSourceRef} from '../shared/studio-batch.mjs';
import {loadStudioRecord} from './studio-library';
import {isOutlineKind,outlineText} from './studio-outline';
import {StudioMap} from './studio-map';
import {downloadStudioFile,studioPresentationFile} from './studio-download';
import {OutlineDetails,OutlineCoverageView,OutlinePartSelector,useOutlineCoverage} from './studio-outline-view';
import {StudioLibrary} from './studio-library-panel';
import {savedCount} from './studio-batch-state';
import {StudioTaskDeleteButton} from './studio-task-delete';
import {ArtifactReadStatus,StudioRunHistory} from './studio-run-history';
import {sameArtifactVersion,useArtifactBody,useTaskPage} from './artifact-reader';
import './studio-quiz.css';
import './studio-dialog.css';
import {createPortal} from 'react-dom';
import {QuizHistoryPanel} from './quiz-history-panel';
import {useStudioStudy} from './studio-study';
import {useStudioNote} from './studio-note';
import {StudioQuizView} from './studio-quiz-view';
import {validQuizCount} from './quiz-counts';
import './studio-flashcards.css';
import {exportFlashcardsPdf} from './studio-flashcard-export';
import {SchoolFlashcardDownload} from './school-flashcard-download';
import {actorKey,request} from './remote-teaching/client';
import {meSchema} from '../shared/teaching-api.ts';
import {listEditions} from './school-editions';
import equal from 'fast-deep-equal';
import {studioInfographicDataUrl,downloadStudioInfographic,downloadStudioInfographicPng} from './studio-infographic';
import {MIN_QUIZ_COUNT,MAX_QUIZ_COUNT} from './quiz-counts';
export {StudioTaskRunner} from './studio-task-runner';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {studentQuestions} from './course-quiz';
import {lazy,Suspense,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User} from './identity';
import {CourseDocumentPreview} from './course-document-ui';
import {locateStudioCitation} from './studio-citation-location';
import {scopedState,SESSION_KEY} from './identity';
import {artifactsFor,removeArtifact} from './learning-artifacts';
import {notesFor,saveLearningNote} from './learning-notes';
import {exportTeachingOutlineDocx,exportTeachingOutlinePpt,printTeachingOutlinePdf} from './teaching-outline-export';
import type {LearningArtifact} from './learning-artifacts';
import {studioKinds,studioTasksFor,studioRetryAllowed,schoolStudioKind,createStudioTasks,startStudioTask} from './studio-tasks';
import type {StudioKind,StudioTask} from './studio-tasks';
type Props={onNote?:(id:string)=>void;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
const StudioDeck=lazy(()=>import('./studio-deck'));
export const studioIconGlyph:Record<StudioKind,string>={'自测题':'✓','记忆闪卡':'▱','思维导图':'⌘','课件PPT':'▣','音频播客':'♫','知识信息图':'▥','知识卡片与学习笔记':'▤'};
function useCurrentArtifact({item,store,user}:Pick<Props,'store'|'user'>&{item:LearningArtifact}){
 const latest=useRef<{store:Store;user:User;item:LearningArtifact}|null>(null);
 useLayoutEffect(()=>{
  latest.current={store,user,item};
  return ()=>{latest.current=null};
 },[store,user,item]);
 // Download the loaded body, not the lightweight row. Check the committed
 // owner and version again after asynchronous rendering or imports.
 return ()=>{
  const live=latest.current;
  if(!live||live.user.id!==user.id||live.user.role!==user.role||
   (live.store.school?actorKey(live.store.school):'')!==(store.school?actorKey(store.school):'')||!sameArtifactVersion(live.item,item))return;
  const summary=artifactsFor(live.store,live.user).find(a=>a.id===item.id);
  return summary&&sameArtifactVersion(summary,item)?item:undefined;
 };
}
export function ArtifactDownload({item,store,user,notify}:Pick<Props,'store'|'user'|'notify'>&{item:LearningArtifact}){
 const [busy,setBusy]=useState(false),current=useCurrentArtifact({item,store,user});
 const me=store.school;
 const cardTask=me&&item.studio?.kind==='记忆闪卡'&&studioTasksFor(store,user).find(t=>t.id===item.taskId&&t.artifactId===item.id&&t.status==='已完成');
 async function readCourseFlashcards(signal:AbortSignal):Promise<LearningArtifact>{
  const a=current();
  if(!a?.studio||!me||me.userId!==user.id||me.role!==user.role||!a.courseId||!a.taskId||!cardTask||
   cardTask.courseId!==a.courseId||cardTask.kind!=='记忆闪卡'||cardTask.run?.backend!=='queue'||!cardTask.run.digest)
   throw Error('闪卡成果已不可访问，请先找回原云端任务。');
  const record=await loadStudioRecord(user.id,a.courseId,a.taskId,signal);
  if(record.plan.teacherConversation||record.state!=='completed'||record.plan.kind!=='记忆闪卡'||record.artifact?.id!==a.id||
   record.digest!==cardTask.run.digest||!equal(record.artifact.output,a.studio))throw Error('原闪卡版本已变化，请重新打开成果。');
  // Old batches predate edition pins. Use only the original immutable file
  // IDs recorded on the generating device, not a same-named replacement or
  // a source guessed from a restored browser cache.
  const names=[...new Set(record.plan.sources.map(s=>s.material))];
  const pins=record.plan.sourceRefs??names.map(material=>{
   const asset=store.courses.find(c=>c.id===a.courseId)?.materialAssets?.[material],ref=asset?.school;
   if(!a.sourceVersions?.[material]||a.sourceVersions[material]!==cardTask.versions[material]||
    a.sourceVersions[material]!==asset?.id||!ref||ref.courseId!==a.courseId||ref.file?.fileId!==asset.id)
    throw Error('旧闪卡缺少可核验的原件版本，请依据当前课程资料重新创作。');
   return {material,edition:ref.resourceId,revision:ref.revision,fileId:asset.id};
  });
  const fresh=await request('/me?workspace=upstream',meSchema,me,signal);
  if(actorKey(fresh)!==actorKey(me)||!fresh.courses.some(c=>c.id===a.courseId))throw Error('课程访问授权已失效。');
  const rows=await listEditions(fresh,a.courseId,'material',signal);
  const normalized=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'');
  if(pins.length!==names.length||!pins.every(pin=>names.includes(pin.material)&&rows.some(row=>row.id===pin.edition&&row.version===pin.revision&&
   row.content.kind==='material'&&row.content.name===pin.material&&row.content.fileId===pin.fileId&&row.file?.fileId===pin.fileId&&row.targets.includes(a.courseId!)&&
   record.plan.sources.filter(s=>s.material===pin.material).every(s=>row.content.kind==='material'&&!!normalized(s.text)&&normalized(row.content.text).includes(normalized(s.text))))))
   throw Error('课程原件已变更或撤回，已停止下载。');
  // Confirm the original task again after the independent material reads,
  // so a deletion or loss of course access cannot release the cached cards.
  const latest=await loadStudioRecord(user.id,a.courseId,a.taskId,signal);
  if(!current()||latest.digest!==record.digest||!equal(latest.artifact,record.artifact))throw Error('原闪卡版本已变化，请重新打开成果。');
  return {id:a.id,sourceId:a.sourceId,taskId:a.taskId,kind:a.kind,courseId:a.courseId,courseName:a.courseName,title:a.title,createdAt:a.createdAt,
   materials:a.materials,content:a.content,sourceVersions:a.sourceVersions,studio:record.artifact.output};
 }
 const save=async(format?:'pdf'|'word'|'ppt')=>{if(busy||!current())return;setBusy(true);try{
  const filename=(item.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'学习产物');
  if(item.kind==='教学产物'&&item.studio?.kind!=='课件PPT'){
   const a=current();if(!a||a.kind!=='教学产物')throw Error('教学产物已不可访问');
   if(format==='pdf')printTeachingOutlinePdf(a.title,a.content);
   else if(format==='word')exportTeachingOutlineDocx(a.title,a.content);
   else if(format==='ppt')await exportTeachingOutlinePpt(a.title,a.content);
   else throw Error('请选择导出格式');
  }else if(item.studio?.kind==='记忆闪卡'){
   const a=current();if(!a?.studio||a.studio.kind!=='记忆闪卡')throw Error('闪卡成果已不可访问');
   exportFlashcardsPdf(a);
  }else if(item.studio?.kind==='课件PPT'){
   const a=current();if(!a?.studio||a.studio.kind!=='课件PPT')throw Error('成果已不可访问');
   const file=await studioPresentationFile(a.title,a.studio);
   if(current())downloadStudioFile(file,filename+'.pptx');
  }else{
   const a=current();if(!a)throw Error('成果已不可访问');
   let formalDeck:string|undefined;
   if(store.school&&isCardDeckPlan(a.studio??{kind:a.kind})){
    if(!a.taskId||!a.courseId)throw Error('成果已不可访问');
    const record=await loadStudioRecord(user.id,a.courseId,a.taskId,AbortSignal.timeout(20000));
    if(record.artifact?.id!==a.id||record.plan.kind!==a.kind||!current())throw Error('成果已不可访问');
    formalDeck=record.artifact.output.cards.map(c=>c.heading+'\n'+c.text+'\n原文依据：'+c.evidence+'\n来源：'+c.source+' · '+c.label).join('\n\n');
   }
   const quiz=a.studio?.quiz?.map((q,i)=>(i+1)+'. '+q.question+'\n'+q.options.join(' / ')+'\n正确答案：'+q.answer+(q.explanation?'\n解析：'+q.explanation:'')+(q.evidence?'\n原文依据：'+q.evidence:'')+'\n来源：'+q.source+' · '+q.label).join('\n\n');
   const mapped=a.studio&&isOutlineKind(a.studio.kind)?a.studio:undefined;
   const files=mapped?[...new Set(mapped.cards.map(c=>c.source))]:a.materials;
   const body=formalDeck??(quiz||(mapped?outlineText(mapped):a.content));
   const blob=new Blob([[a.title,a.kind,a.courseName||'',files.length?'来源：'+files.join('、'):'',body].filter(Boolean).join('\n\n')],{type:'text/plain;charset=utf-8'});
   downloadStudioFile(blob,filename+'.txt');
  }
 }catch(e){notify(e instanceof Error?e.message:'下载失败，请重试')}finally{setBusy(false)}};
 if(me&&item.studio?.kind==='记忆闪卡')return <SchoolFlashcardDownload scope={JSON.stringify([actorKey(me),item.id,item.taskId,cardTask&&cardTask.run?.digest,item.sourceVersions])} read={readCourseFlashcards} notify={notify}/>;
 if(item.kind==='教学产物'&&item.studio?.kind!=='课件PPT')return <div className="teaching-artifact-exports" role="group" aria-label="导出教学产物"><span>{busy?'正在导出':'导出'}</span><button disabled={busy} onClick={()=>void save('pdf')}>PDF</button><button disabled={busy} onClick={()=>void save('word')}>Word</button><button disabled={busy} onClick={()=>void save('ppt')}>PPT</button></div>;
 return <button disabled={busy} onClick={()=>void save()}>{busy?'正在准备文件…':item.studio?.kind==='课件PPT'?'下载PPT':item.studio?.kind==='记忆闪卡'?'下载 PDF':'下载文本'}</button>
}
export function StudioArtifactView({item,store,user,setStore,notify,onNote,initialQuizIndex,retryQuiz,onExit,preview:initialPreview=false,publicView=false,editable=false,onOutputChange,deckSourcePrefix}:Props&{item:LearningArtifact;initialQuizIndex?:number;retryQuiz?:boolean;onExit?:()=>void;preview?:boolean;publicView?:boolean;editable?:boolean;deckSourcePrefix?:string;onOutputChange?:(output:import('./studio-tasks').StudioOutput)=>void}){
 const teacherPreview=user.role==='教师端'&&!publicView&&item.studio?.kind==='记忆闪卡',preview=initialPreview||publicView||teacherPreview;
 const output=item.studio!,[index,setIndex]=useState(0),[flip,setFlip]=useState(false),[noteTab,setNoteTab]=useState<'卡片'|'笔记'>('卡片'),[citation,setCitation]=useState<{source:string;label:string;evidence?:string}|null>(null),[previewMastered,setPreviewMastered]=useState<number[]>([]);
 const progress=preview?{answers:{},mastered:previewMastered}:item.studyProgress||{answers:{},mastered:[]};
 const savedNote=!preview&&notesFor(store,user).find(n=>n.sourceArtifactId===item.id);
 const cards=output.cards,card=cards[Math.min(index,cards.length-1)];
 const current=useCurrentArtifact({item,store,user});
 const saveProgress=useStudioStudy({item,store,user,setStore,notify,preview,current});
 const noteSave=useStudioNote({item,store,user,setStore,notify,preview,current});
 const authorizedCourse=scopedState(store,user).courses.find(c=>c.id===item.courseId);
 const latestInfo=useRef<{item:LearningArtifact;store:Store;user:User}|null>(null);
 useLayoutEffect(()=>{latestInfo.current={item,store,user};return()=>{latestInfo.current=null}},[item,store,user]);
 const schoolTeacherInfo=preview&&!publicView&&store.school?.role==='教师端'&&item.sourceId?.startsWith('teacher-studio:')&&item.courseId!==undefined;
 const infoDownloadAllowed=!publicView&&(!preview||!store.school||schoolTeacherInfo);
 async function downloadInfo(format:'svg'|'png'){
  if(!infoDownloadAllowed)return;
  const live=latestInfo.current,valid=()=>!!live&&live===latestInfo.current&&(preview||!!current());
  if(!valid())return;
  try{
   if(schoolTeacherInfo){
    const {teacherStudioRead}=await import('./school-teacher-studio');
    if(!valid())return;
    const record=await teacherStudioRead(store.school!,item.courseId!,item.sourceId!.slice('teacher-studio:'.length),AbortSignal.timeout(10000));
    if(!record.artifact||!valid())return;
    const versions=record.plan.sourceRefs??[];
    if(!item.materials.every(name=>versions.some(ref=>ref.material===name&&ref.fileId===item.sourceVersions?.[name]))||!record.artifact.output||record.artifact.output.kind!=='知识信息图')throw Error('原资料权限或版本已变化。');
   }
   if(!valid())return;
   const title=(item.courseName||'课程')+' · 知识信息图';
   if(format==='svg')downloadStudioInfographic(title,output);else downloadStudioInfographicPng(title,output,valid);
  }catch{notify('未能核对原信息图及来源，未下载。')}
 }
 const editHeading=(i:number,value:string)=>editable&&!publicView?<input className="studio-inline-heading-edit" aria-label={'编辑第 '+(i+1)+' 张标题'} value={value} maxLength={160} onChange={e=>onOutputChange?.({...output,cards:cards.map((c,j)=>i===j?{...c,heading:e.target.value}:c)})}/>:value;
 const editText=(i:number,value:string)=>editable&&!publicView?<textarea className="studio-inline-text-edit" aria-label={'编辑第 '+(i+1)+' 张内容'} value={value} maxLength={6000} onChange={e=>onOutputChange?.({...output,cards:cards.map((c,j)=>i===j?{...c,text:e.target.value}:c)})}/>:value;
 const canPreview=(name:string)=>!publicView&&!!authorizedCourse?.materialAssets?.[name]&&item.sourceVersions?.[name]===authorizedCourse.materialAssets[name].id;
 const source=(c:{source:string;label:string;evidence?:string})=><small className="studio-citation">{canPreview(c.source)?<button type="button" className="wb-citation" onClick={()=>setCitation(c)}>来源：{c.source} · {c.label}</button>:<>来源：{c.source} · {c.label}</>}</small>;
 const editFlashHeading=(cardIndex:number,value:string)=>editable&&!publicView?<span className="studio-inline-heading-edit" contentEditable suppressContentEditableWarning role="textbox" aria-label={`编辑第 ${cardIndex+1} 张标题`} onBlur={event=>{const next=event.currentTarget.innerText.slice(0,160);if(next!==value)onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,heading:next}:row)})}}>{value}</span>:value;
 const editFlashText=(cardIndex:number,value:string)=>editable&&!publicView?<span className="studio-inline-text-edit" contentEditable suppressContentEditableWarning role="textbox" aria-label={`编辑第 ${cardIndex+1} 张答案`} aria-multiline="true" onBlur={event=>{const next=event.currentTarget.innerText.slice(0,6000);if(next!==value)onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,text:next}:row)})}}>{value}</span>:value;
 const flashFaceContent=card&&<><span className="studio-flash-face-label">{flip?'答案解析':'回忆问题'}</span>{flip&&<strong className="studio-flash-face-question">{editFlashHeading(index,card.heading)}</strong>}<p>{flip?editFlashText(index,card.text):editFlashHeading(index,card.heading)}</p><span className="studio-flash-face-hint"><i aria-hidden="true">↻</i>{editable?'点击文字可直接修改':flip?'点击返回问题':'先想一想，再翻开答案'}</span></>;
 return <div className="studio-result-view">
  {!preview&&isOutlineKind(output.kind)&&<OutlineDetails output={output}
   allowed={item.sourceVersions?()=>(store.school?store.school.userId===user.id:sessionStorage.getItem(SESSION_KEY)===user.id)&&!!current()&&
    !!output.coverage?.courseIndex?.chapters.every(ch=>canPreview(ch.material)):undefined}/>}
 {output.kind!=='自测题'&&!(preview&&isOutlineKind(output.kind))&&!output.cards.some(c=>c.evidence)&&<p className="muted">历史本地模板内容，请结合原始教材核对。</p>}{output.kind==='自测题'&&!output.quiz?.some(q=>q.evidence)&&<p className="muted">历史模板题目，建议重新生成以获取原文依据和解析。</p>}
 {output.kind==='自测题'?<StudioQuizView questions={output.quiz||[]} initialIndex={initialQuizIndex} startRetry={retryQuiz} progress={progress.answers} preview={preview} source={source} onExit={onExit} revision={item.studyProgress?.revision??0} onSubmit={(answers,revision)=>saveProgress({answers,partial:!!retryQuiz&&initialQuizIndex!==undefined},revision)}/>:output.kind==='记忆闪卡'?<section className={'studio-flash-review'+(initialPreview||publicView?' is-preview':'')+(teacherPreview?' is-teacher-preview':'')} aria-label={teacherPreview?'教师闪卡预览':preview?'记忆闪卡发布预览':'记忆闪卡复习'}>
  <header className="studio-flash-progress-head"><div><span>{teacherPreview?'闪卡预览':'记忆复习'}</span><b>第 {String(index+1).padStart(2,'0')} 张</b></div><small>共 {cards.length} 张</small></header>
  <div className="studio-flash-progress-track" role="progressbar" aria-label="闪卡浏览进度" aria-valuemin={1} aria-valuemax={cards.length} aria-valuenow={index+1}><i style={{width:`${((index+1)/cards.length)*100}%`}}/></div>
  {editable&&!publicView?<div className={'studio-flash-face is-editing'+(flip?' is-answer':'')} aria-label="编辑记忆闪卡">{flashFaceContent}</div>:<button type="button" className={'studio-flash-face'+(flip?' is-answer':'')} onClick={()=>setFlip(!flip)} aria-label={flip?'返回问题面':'翻开答案'}>{flashFaceContent}</button>}
  {editable&&!publicView&&<button type="button" onClick={()=>setFlip(!flip)}>{flip?'返回问题面':'翻开答案'}</button>}
 {flip&&card.evidence&&(canPreview(card.source)||!item.sourceVersions)&&<div className="quiz-evidence flash-evidence"><small>原文摘录</small><blockquote>{card.evidence}</blockquote></div>}
  <div className="studio-flash-source-row">{source(card)}{!teacherPreview&&<span>{progress.mastered.includes(index)?'已掌握':'待复习'}</span>}</div>
  <div className="studio-flash-footer">{!teacherPreview&&<div className="studio-flash-mastered"><b>{progress.mastered.length}</b><span> / {cards.length} 张已掌握</span></div>}<div className="studio-flash-actions">
   <button type="button" disabled={index<=0} onClick={()=>{setIndex(i=>i-1);setFlip(false)}}>上一张</button>
   {!teacherPreview&&<button type="button" className={progress.mastered.includes(index)?'studio-flash-mastered-button':'primary'} onClick={()=>{const mastered=progress.mastered.includes(index)?progress.mastered.filter(i=>i!==index):[...progress.mastered,index];if(preview)setPreviewMastered(mastered);else void saveProgress({mastered})}}>{progress.mastered.includes(index)?'取消掌握':'标记已掌握'}</button>}
   <button type="button" disabled={index>=cards.length-1} onClick={()=>{setIndex(i=>i+1);setFlip(false)}}>下一张</button>
  </div></div>
 </section>:
 output.kind==='思维导图'?(cards.length?<StudioMap key={JSON.stringify([item.id,item.createdAt])} output={output} title={item.title} source={source}
  evidenceAllowed={name=>!preview&&canPreview(name)} allowed={preview?undefined:()=>!!current()} notify={notify}/>:<p>暂无导图节点</p>):
 output.kind==='课件PPT'?<Suspense fallback={<p role="status">正在排版课件…</p>}>
  <StudioDeck key={JSON.stringify([item.id,item.createdAt])} output={output} source={source} sourcePrefix={deckSourcePrefix}/>
 </Suspense>:
 output.kind==='知识卡片与学习笔记'?<><div className="actions"><button aria-pressed={noteTab==='卡片'} className={noteTab==='卡片'?'primary':''} onClick={()=>setNoteTab('卡片')}>知识卡片</button><button aria-pressed={noteTab==='笔记'} className={noteTab==='笔记'?'primary':''} onClick={()=>setNoteTab('笔记')}>学习笔记</button></div>{noteTab==='卡片'?<div className="studio-card-stack">{cards.map((c,i)=><div className="notice" key={i}><b>{editHeading(i,c.heading)}</b><p>{editText(i,c.text)}</p>{source(c)}</div>)}</div>:<><div className="note-full-content">{cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n')}</div>{savedNote?<p role="status" className="muted">已保存至学习笔记{onNote&&<button onClick={()=>onNote(savedNote.id)}>查看笔记</button>}</p>:<button className="primary" disabled={preview||noteSave.busy} onClick={()=>{if(store.school){void noteSave.save();return}if(!artifactsFor(store,user).some(a=>a.id===item.id))return;const next=saveLearningNote(store,user,{title:(item.courseName||'个人学习')+' · 学习笔记',content:cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').slice(0,20000),courseId:item.courseId,material:item.materials.length===1?item.materials[0]:undefined,origin:'Studio',sourceArtifactId:item.id,sourceMaterials:item.materials,sourceVersions:item.sourceVersions,citationLabels:Object.fromEntries(item.materials.map(m=>[m,[...new Set(output.cards.filter(c=>c.source===m).map(c=>c.label))]]))});if(next===store){notify('笔记未保存，请检查来源授权');return}setStore(s=>saveLearningNote(s,user,{title:(item.courseName||'个人学习')+' · 学习笔记',content:cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').slice(0,20000),courseId:item.courseId,material:item.materials.length===1?item.materials[0]:undefined,origin:'Studio',sourceArtifactId:item.id,sourceMaterials:item.materials,sourceVersions:item.sourceVersions,citationLabels:Object.fromEntries(item.materials.map(m=>[m,[...new Set(output.cards.filter(c=>c.source===m).map(c=>c.label))]]))}));notify('已保存至学习笔记')}}>保存到学习笔记</button>}</>}</>:output.kind==='知识信息图'?<section className="studio-infographic-view"><img className="studio-infographic-image" src={studioInfographicDataUrl((item.courseName||'课程')+' · 知识信息图',output)} alt={(item.courseName||'课程')+' 知识信息图'}/><div className="actions"><button type="button" disabled={!infoDownloadAllowed} onClick={()=>void downloadInfo('png')}>下载 PNG 图片</button><button type="button" disabled={!infoDownloadAllowed} onClick={()=>void downloadInfo('svg')}>下载 SVG 矢量图</button></div><details className="studio-infographic-edit"><summary>{editable&&!publicView?'编辑图中文字':'查看图中文字与来源'}</summary>{cards.map((row,i)=><div key={i}>{editable&&!publicView?<><label>要点标题{editHeading(i,row.heading)}</label><label>要点说明{editText(i,row.text)}</label></>:<><b>{row.heading}</b><p>{row.text}</p></>}{source(row)}</div>)}</details></section>:<div className="studio-card-stack">{cards.map((c,i)=><div className="notice" key={i}><b>{editHeading(i,c.heading)}</b><p>{editText(i,c.text)}</p>{source(c)}</div>)}</div>}
 {!preview&&output.kind==='自测题'&&<QuizHistoryPanel key={user.id+':'+item.id} store={store} user={user} artifact={item}/>}
 {citation&&authorizedCourse&&canPreview(citation.source)&&<CourseDocumentPreview course={authorizedCourse} name={citation.source} initialLabel={citation.label} initialEvidence={store.school&&isCardDeckPlan(output)?citation.evidence:undefined} locateChapter={locateStudioCitation} onClose={()=>setCitation(null)}/>}
 </div>
}
function TransferStudio({item,task,store,user,notify}:Pick<Props,'store'|'user'|'notify'>&{item:LearningArtifact;task:StudioTask}){
 const current=useCurrentArtifact({item,store,user});
 async function download(){
  try{
   const {studioTransfer}=await import('./studio-transfer');
   const approved=current();
   if(!approved||(store.school?store.school.userId!==user.id:sessionStorage.getItem(SESSION_KEY)!==user.id))return;
   const data=studioTransfer(approved,task);
   downloadStudioFile(new Blob([JSON.stringify(data)],{type:'application/json'}),'studio-browser.json');
  }catch{notify('此作品无法导出，请核对来源和文件大小。')}
 }
 return <button onClick={()=>void download()}>导出校园作品</button>;
}
export function StudioTaskList({store,user,setStore,notify,courseId,personalOnly=false,onNote}:Props&{courseId?:number;personalOnly?:boolean}){
 const tasks=useMemo(()=>personalOnly?[]:studioTasksFor(store,user).filter(t=>courseId!==undefined&&t.courseId===courseId),[store,user,courseId,personalOnly]);
 const artifacts=useMemo(()=>new Map(artifactsFor(store,user).map(a=>[a.id,a])),[store,user]);
 const [detail,setDetail]=useState<string|null>(null);
 const [page,setPage]=useState(1),pages=Math.max(1,Math.ceil(tasks.length/10)),current=Math.min(page,pages);
 const slice=useMemo(()=>tasks.slice((current-1)*10,current*10),[tasks,current]);
 const history=useTaskPage(store,user,slice);
 const summary=detail?artifacts.get(detail):undefined;
 const body=useArtifactBody(store,user,summary),item=body.item;
 const task=item&&tasks.find(t=>t.id===item.taskId&&t.artifactId===item.id);
 const personalItems=useMemo(()=>personalOnly&&!store.school?[...artifacts.values()].filter(a=>a.courseId===undefined&&a.studio&&!a.taskId):[],[artifacts,personalOnly,store.school]);
 const deletePersonalItem=(id:string,title:string)=>{if(store.school||!personalItems.some(a=>a.id===id)||!window.confirm(`确定删除个人成果“${title}”吗？此操作无法恢复。`))return;const next=removeArtifact(store,user,id);if(next===store){notify('个人成果已无法访问，请刷新后重试。');return}setStore(s=>removeArtifact(s,user,id));if(detail===id)setDetail(null);notify('个人成果已删除。')};
 return <>
  <div className="studio-task-list">
   <ArtifactReadStatus {...history}/>
   {history.rows.map(t=>{
    const artifact=t.artifactId?artifacts.get(t.artifactId):undefined;
    return <div className="studio-task-row" key={t.id}>
     <div>
      <b>{t.batchId.startsWith('demo-artifact-v1-')?'':''}{studioKindLabel(t.kind)}{!!t.outlinePart&&<> · 分册 {t.outlinePart}</>}</b>
      <small>{t.courseName} · {t.materials.length}份来源{t.kind==='记忆闪卡'?' · '+(t.cardCount||6)+'张':''} · {t.status}</small>
      {t.kind==='自测题'&&t.quizCount&&savedCount(t)>0&&t.status!=='已完成'&&<small>已保存 {savedCount(t)}/{t.quizCount} 题{t.status==='失败'?'，重试会继续补齐':''}</small>}
      {t.kind==='记忆闪卡'&&savedCount(t)>0&&t.status!=='已完成'&&<small>已生成 {savedCount(t)}/{t.cardCount||6} 张{t.status==='失败'?'，重试会从已完成部分继续':''}</small>}
      <StudioRunHistory task={t} store={store} user={user} artifact={artifact}/>
      {t.error&&<small className="studio-task-error">{t.error}</small>}
     </div>
     {t.status==='已完成'&&artifact&&<button onClick={()=>setDetail(artifact.id)}>查看</button>}
     {studioRetryAllowed(t)&&<button onClick={()=>setStore(s=>startStudioTask(s,user,t.id))}>重试</button>}
     <StudioTaskDeleteButton task={t} store={store} user={user} setStore={setStore} notify={notify} onDeleted={()=>{if(detail===t.artifactId)setDetail(null)}}/>
    </div>;
   })}
   {!tasks.length&&!personalItems.length&&!(personalOnly&&store.school)&&<p className="muted studio-task-empty">暂无生成记录</p>}
  </div>
  {personalOnly&&store.school&&store.school.userId===user.id&&store.school.role===user.role&&<SchoolPersonalStudioHistory me={store.school} allowCreate={false} viewer={{store,user,setStore,notify}}/>}
   {!!personalItems.length&&<section className="studio-personal-artifacts"><h4>个人使用成果</h4>{personalItems.map(a=><div className="studio-task-row studio-personal-result-row" key={a.id}><div className="studio-personal-result-copy"><b>{a.title}</b><small>个人内容 · {new Date(a.createdAt).toLocaleString('zh-CN')}</small></div><div className="studio-personal-result-actions"><button onClick={()=>setDetail(a.id)}>查看</button><button className="studio-personal-delete" onClick={()=>deletePersonalItem(a.id,a.title)}>删除</button></div></div>)}</section>}
  {pages>1&&<div className="actions artifact-pagination">
   <button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button>
   <span className="muted">{current} / {pages}</span>
   <button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button>
  </div>}
  {summary?.studio&&createPortal(<div className="overlay studio-task-artifact-overlay" onClick={()=>setDetail(null)}>
   <div className={'modal experiment-modal'+(summary.studio.kind==='自测题'?' studio-quiz-dialog':'')+(summary.studio.kind==='记忆闪卡'?' studio-flashcard-dialog':'')} role="dialog" aria-modal="true" aria-label="学习产物详情" onClick={e=>e.stopPropagation()}>
    <div className="modal-head"><h2>{summary.title}</h2><button aria-label="关闭产物" onClick={()=>setDetail(null)}>×</button></div>
    <ArtifactReadStatus {...body}/>
    {item?.studio&&<>
     <StudioArtifactView key={item.id} onNote={onNote} item={item} store={store} user={user} setStore={setStore} notify={notify}/>
     <div className="modal-actions"><ArtifactDownload item={item} store={store} user={user} notify={notify}/>
      {task&&task.run?.backend!=='queue'&&<TransferStudio item={item} task={task} store={store} user={user} notify={notify}/>}
     </div>
    </>}
   </div>
  </div>,document.body)}
 </>
}
export function StudioWorkbench({store,user,setStore,notify,course,sources=[],mode,onCourseQuiz,initialQuiz=false,onNote,focusGoal,focusQuestion,onFocusDone,personalOnly=false}:Props&{course?:Course;sources?:string[];mode:string;onCourseQuiz?:()=>void;initialQuiz?:boolean;focusGoal?:string;focusQuestion?:string;onFocusDone?:()=>void;personalOnly?:boolean}){
 // The campus queue already supports notes made from verified course cards.
 // Keep that original course-only entry; the upstream personal/demo menu
 // remains unchanged.
 const hasCourseCards=!!store.school&&store.school.role==='学生端'&&user.role===store.school.role&&store.school.userId===user.id&&!personalOnly&&!!course&&store.school.courses.some(c=>c.id===course.id);
 const availableKinds=studioKinds.filter(k=>k!=='音频播客'&&(k!=='知识卡片与学习笔记'||hasCourseCards));
 const latestStore=useRef(store);
 useLayoutEffect(()=>{latestStore.current=store},[store]);
 const [draft,setDraft]=useState<StudioKind|null>(initialQuiz?'自测题':null);
 const [goal,setGoal]=useState(''),[difficulty,setDifficulty]=useState<StudioTask['difficulty']>('基础');
 const [freshOutline,setFreshOutline]=useState(false);
 const usageScope=personalOnly?'personal':'course',[personalInput,setPersonalInput]=useState('');
 const [generating,setGenerating]=useState(false),submission=useRef<AbortController|null>(null);
 const personalModels=usePersonalStudioModels(store.school,!!draft&&usageScope==='personal');
 useLayoutEffect(()=>()=>{submission.current?.abort();submission.current=null},[store.school?.school,user.id,user.role]);
 const openDraft=(kind:StudioKind)=>{setPersonalInput(focusGoal||'');setDraft(kind)};
 const [quizCountInput,setQuizCountInput]=useState('5'),[quizType,setQuizType]=useState<StudentQuizType>('单选题');
 const [flashcardCountInput,setFlashcardCountInput]=useState('6');
 const flashcardCount=Number(flashcardCountInput),validFlashcardCount=flashcardCountInput.trim()!==''&&Number.isSafeInteger(flashcardCount)&&flashcardCount>=1&&flashcardCount<=20;
 const quizCount=Number(quizCountInput),validCount=quizCountInput.trim()!==''&&validQuizCount(quizCount);
 const closeDraft=()=>{if(submission.current)return;setDraft(null);if(focusGoal)onFocusDone?.()};
 const dialog=useDialogKeyboard(!!draft,closeDraft);
 const selected=[...new Set(sources.filter(m=>course?.materials.includes(m)))];
 const ready=!!course&&selected.length>0&&selected.every(m=>!!course.materialAssets?.[m]);
 const outline=usageScope==='course'&&!!draft&&isOutlineKind(draft);
 const coverage=useOutlineCoverage(course,selected,outline&&ready);
 const outlineBlocked=outline&&(!coverage.data?.canCite||(coverage.data.coverage.selection?.part??0)!==coverage.part);
 const published=!!course&&studentQuestions(store,user,course.id).some(q=>!!q.material&&selected.includes(q.material));
 const generate=async()=>{
  if(!draft||submission.current||(draft==='知识卡片与学习笔记'&&!hasCourseCards)||(draft==='自测题'&&!validCount)||(draft==='记忆闪卡'&&!validFlashcardCount))return;
  if(usageScope==='personal'){
   const parsed=personalSpec.safeParse({kind:draft,content:personalInput,count:draft==='自测题'?quizCount:draft==='记忆闪卡'?flashcardCount:1,...(draft==='自测题'?{quizType}:{})});
   if(!parsed.success||!isPersonalStudioRole(user.role)||store.school&&(store.school.userId!==user.id||store.school.role!==user.role||!personalModels.chosen||personalModels.loading))return;
   const spec=parsed.data,ctrl=new AbortController();submission.current=ctrl;setGenerating(true);
   try{
    if(store.school){
     await submitPersonalStudio(store.school,spec,personalModels.chosen!,ctrl.signal);
     if(!ctrl.signal.aborted)notify('个人创作任务已提交，可在个人使用成果中查看。');
    }else{
     const {auth,result,output}=await generateLocalPersonalStudio(store,user,spec,ctrl.signal);
     if(ctrl.signal.aborted||sessionStorage.getItem(SESSION_KEY)!==user.id)return;
     const item:LearningArtifact={id:auth.id,sourceId:auth.id,title:spec.content.slice(0,80)+' · '+studioKindLabel(spec.kind),kind:spec.kind,materials:[],content:output.cards.map(c=>c.heading+'：'+c.text).join('\n'),studio:output,createdAt:new Date().toISOString()};
     const update=(s:Store)=>{if(s.school||!s.personal[user.id])return s;const next=settleToken(s,user,auth,result);if(next===s)return s;const p=next.personal[user.id];return {...next,personal:{...next.personal,[user.id]:{...p,learningArtifacts:[item,...(p.learningArtifacts||[])]}}}};
     if(update(latestStore.current)===latestStore.current)throw Error('未能核对本机模型用量回执。');
     setStore(update);
    }
    if(!ctrl.signal.aborted){setDraft(null);if(focusGoal)onFocusDone?.()}
   }catch(e){if(!ctrl.signal.aborted&&!personalModels.recover(e))notify(e instanceof Error?e.message:'个人学习资源未提交。')}
   finally{if(submission.current===ctrl){submission.current=null;setGenerating(false)}}
   return;
  }
  if(!course||!ready||outlineBlocked)return;
  const input={courseId:course.id,kinds:[draft],materials:selected,mode,goal:(outline?goal:draft==='自测题'?focusGoal||'':'').slice(0,300),
   ...(outline?{freshOutline,courseVersion:2 as const,outlinePart:coverage.part,outlinePreviewDigest:coverage.data?.digest}:{}),
   ...(draft==='自测题'&&focusQuestion?{avoidQuestion:focusQuestion}:{}),difficulty:outline?difficulty:'基础' as const,batchId:crypto.randomUUID(),...(draft==='自测题'?{quizCount,quizType}:draft==='记忆闪卡'?{cardCount:flashcardCount}:{})};
  const me=store.school;
  let schoolIntent:string|undefined,selectedDeckRefs:StudioSourceRef[]|undefined;
  if(me){
   if(!schoolStudioKind(draft)){notify('当前任务需要平台生成队列和作品归档。');return}
   if(isCardDeckPlan({kind:draft})){
    selectedDeckRefs=[];
    for(const material of selected){
     const asset=course.materialAssets![material],source=asset.school;
     if(!source||source.courseId!==course.id||!source.resourceId||source.file?.fileId!==asset.id){
      notify('课程原件版本已变更，请核对原资料。');return;
     }
     selectedDeckRefs.push({material,edition:source.resourceId,revision:source.revision,fileId:asset.id});
    }
   }
   const versions=selectedDeckRefs?selectedDeckRefs.map(r=>[r.edition,r.revision,r.fileId]):selected.map(name=>course.materialAssets![name].id);
   schoolIntent=operationKey(me,'studio',{...input,batchId:undefined,versions});
   try{Object.assign(input,{batchId:await reserveAction(schoolIntent,input.batchId),schoolIntent})}
   catch{notify('无法保留原请求编号，请检查浏览器存储设置后重试。');return}
  }
  const current=latestStore.current;
  if(current.school!==me){notify('任务未创建，请检查授权与来源');return}
  const next=createStudioTasks(current,user,input,selectedDeckRefs);
  if(next===current){notify(selectedDeckRefs?'课程原件版本已变更，请核对原资料。':'任务未创建，请检查授权与来源');return}
  setStore(s=>s.school===me?createStudioTasks(s,user,input,selectedDeckRefs):s);setDraft(null);if(focusGoal)onFocusDone?.();if(!me)notify('已提交生成任务');
 };
 return <><div className="wb-panel-heading"><h2>Studio 创作</h2></div>
 <div className="wb-studio-scroll">
 <p className="study-studio-intro">{personalOnly?'输入个人主题或材料独立创作，不会引用课程资料；按模型实际用量扣除积分。':'仅根据当前课程已选资料创作，按模型实际用量扣除积分。'}</p>
 <div className="wb-studio-actions">{availableKinds.map(k=><button type="button" className="studio" key={k} onClick={()=>openDraft(k)}><span className="studio-icon" aria-hidden="true">{studioIconGlyph[k]}</span><span>{studioKindLabel(k)}</span><span className="studio-kind-arrow" aria-hidden="true">›</span></button>)}</div>
 {!personalOnly&&!ready&&<p className="muted" role="status">请选择已上传原文的课程资料后再生成。</p>}
 <div className="wb-generation-heading"><h3>{personalOnly?'个人成果':'课程成果'}</h3></div>
 {!personalOnly&&course&&<StudioLibrary key={user.role+':'+user.id+':'+course.id} store={store} user={user} setStore={setStore} notify={notify} courseId={course.id}/>}
 <StudioTaskList key={JSON.stringify([user.id,personalOnly,course?.id])} onNote={onNote} store={store} user={user} setStore={setStore} notify={notify} courseId={personalOnly?undefined:course?.id} personalOnly={personalOnly}/>
 </div>
 {draft&&createPortal(<div className="overlay" onClick={closeDraft}><div ref={dialog} className="modal study-generation-dialog" role="dialog" aria-modal="true" aria-label="生成学习资源" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><div><small className="studio-dialog-eyebrow">STUDIO · 学习创作</small><h2>生成{studioKindLabel(draft)}</h2><p>设置本次内容范围与数量，成果会自动保存到学习产物。</p></div><button aria-label="关闭生成" onClick={closeDraft}>×</button></div>
 {usageScope==='course'&&!personalOnly?<section className="studio-dialog-context"><div className="studio-dialog-context-top"><div><small>成果归属</small><b>{course?.name||'当前课程'}</b></div><span>{mode}</span></div><div className="studio-dialog-source-head"><span>已选学习来源</span><b>{selected.length} 份</b></div><div className="studio-dialog-source-list">{selected.length?selected.map(m=><span key={m}>{m}</span>):<span className="is-empty">尚未选择资料</span>}</div></section>:<section className="studio-dialog-context is-personal"><div className="studio-dialog-context-top"><div><small>成果归属</small><b>个人空间</b></div><span>不关联课程</span></div><label className="field" htmlFor="studio-personal-input">个人主题或学习内容<textarea id="studio-personal-input" rows={4} maxLength={12000} placeholder="输入想学习的主题，或粘贴自己的学习材料。独立创作不会引用课程资料。" value={personalInput} onChange={event=>setPersonalInput(event.target.value)}/></label><small className="studio-personal-help">至少 4 个字符，最多 12000 个字符。</small>{store.school&&<PersonalStudioModelField models={personalModels} busy={generating}/>}</section>}
 {outline&&course&&<div className="studio-outline-options">
   <label>学习目标（选填）<input maxLength={300} value={goal} onChange={e=>setGoal(e.target.value)} placeholder="例如，梳理各章核心概念和易混点"/></label>
   <label>难度<select value={difficulty} onChange={e=>setDifficulty(e.target.value as StudioTask['difficulty'])}>
    <option value="基础">基础</option><option value="进阶">进阶</option><option value="综合">综合</option>
   </select></label>
   <OutlinePartSelector preview={coverage} allowed={()=>{
    const scoped=scopedState(store,user).courses.find(c=>c.id===course.id);
    return ready&&(store.school?store.school.userId===user.id:sessionStorage.getItem(SESSION_KEY)===user.id)&&selected.every(name=>
     scoped?.materialAssets?.[name]?.id===course.materialAssets?.[name]?.id);
   }}/>
   <label><input type="checkbox" checked={!freshOutline} onChange={e=>setFreshOutline(!e.target.checked)}/>优先复用相同资料、范围、场景、目标和难度下的知识大纲</label>
   {coverage.loading&&<small role="status">正在核对资料覆盖范围…</small>}
   {coverage.error&&<p role="alert">资料读取失败，请核对原文后重试。<button onClick={coverage.retry}>重试</button></p>}
   {coverage.data&&<>
    <OutlineCoverageView coverage={coverage.data.coverage}/>
    {!coverage.data.canCite?<p role="alert">可用原文不足，请选择至少包含一段有效引文的资料。</p>:
      coverage.data.coverage.sentChunks<coverage.data.coverage.totalChunks&&<small role="status">本次为抽样，未发送的内容不参与生成。</small>}
   </>}
  </div>}
 {draft==='自测题'?<><div className="studio-dialog-form-grid"><label className="field" htmlFor="custom-quiz-type">题型<select id="custom-quiz-type" value={quizType} onChange={event=>setQuizType(event.target.value as StudentQuizType)}><option value="单选题">单选题</option><option value="多选题">多选题</option><option value="判断题">判断题</option></select></label><div className="quiz-count-field"><label htmlFor="custom-quiz-count">题量</label><div className="quiz-count-stepper"><button type="button" aria-label="减少题量" disabled={validCount&&quizCount<=MIN_QUIZ_COUNT} onClick={()=>setQuizCountInput(String(Math.max(MIN_QUIZ_COUNT,(validCount?quizCount:5)-1)))}>−</button><input id="custom-quiz-count" type="number" min={MIN_QUIZ_COUNT} max={MAX_QUIZ_COUNT} step={1} value={quizCountInput} aria-describedby="quiz-count-help" aria-invalid={!validCount} onChange={e=>setQuizCountInput(e.target.value)}/><button type="button" aria-label="增加题量" disabled={validCount&&quizCount>=MAX_QUIZ_COUNT} onClick={()=>setQuizCountInput(String(Math.min(MAX_QUIZ_COUNT,(validCount?quizCount:5)+1)))}>+</button><span>题</span></div><small id="quiz-count-help" role={!validCount?'alert':undefined}>支持 {MIN_QUIZ_COUNT}–{MAX_QUIZ_COUNT} 题</small></div></div>{focusGoal&&<p className="studio-dialog-focus">针对知识点 <b>{focusGoal}</b></p>}<p className="studio-dialog-hint">{personalOnly?'依据个人主题或材料':'依据已选原文'}生成{quizType}，包含标准答案、解析和资料出处。</p></>:draft==='记忆闪卡'?<><div className="quiz-count-field"><label htmlFor="custom-flashcard-count">闪卡数量</label><div className="quiz-count-stepper"><button type="button" aria-label="减少闪卡数量" disabled={validFlashcardCount&&flashcardCount<=1} onClick={()=>setFlashcardCountInput(String(Math.max(1,(validFlashcardCount?flashcardCount:6)-1)))}>−</button><input id="custom-flashcard-count" type="number" min={1} max={20} step={1} value={flashcardCountInput} aria-describedby="custom-flashcard-count-help" aria-invalid={!validFlashcardCount} onChange={e=>setFlashcardCountInput(e.target.value)}/><button type="button" aria-label="增加闪卡数量" disabled={validFlashcardCount&&flashcardCount>=20} onClick={()=>setFlashcardCountInput(String(Math.min(20,(validFlashcardCount?flashcardCount:6)+1)))}>+</button><span>张</span></div><small id="custom-flashcard-count-help" role={!validFlashcardCount?'alert':undefined}>{validFlashcardCount?'支持 1–20 张':'请输入 1–20 的整数'}</small></div><p className="studio-dialog-hint">生成后会自动保存；可在学习产物中查看、继续学习或下载。</p></>:<p className="studio-dialog-hint">{personalOnly?'仅使用个人输入，不关联课程。':'依据已选原文生成并附资料出处。'}成果自动保存到学习产物，可继续查看和下载。</p>}
 {usageScope==='course'&&(draft==='自测题'||draft==='记忆闪卡'||outline||isCardDeckPlan({kind:draft}))&&<p className="muted">请在生成记录中确认后台已接收任务。接收后，关闭页面仍会继续生成并按用量扣分。</p>}
 {!personalOnly&&usageScope==='course'&&!ready&&<p role="status">所选资料缺少原文，请返回学习来源调整选择。</p>}
 <div className="modal-actions"><small>按模型实际用量扣除积分</small><div>{!personalOnly&&usageScope==='course'&&draft==='自测题'&&published&&!focusGoal&&mode!=='考前冲刺'&&<button onClick={()=>{setDraft(null);onCourseQuiz?.()}}>练习教师发布的自测题</button>}<button onClick={closeDraft}>取消</button><button className="primary" disabled={generating||(draft==='知识卡片与学习笔记'&&!hasCourseCards)||(usageScope==='course'&&!ready)||(usageScope==='personal'&&(personalInput.trim().length<4||!!store.school&&(!personalModels.chosen||personalModels.loading)))||outlineBlocked||(draft==='自测题'&&!validCount)||(draft==='记忆闪卡'&&!validFlashcardCount)} onClick={()=>void generate()}>{generating?'生成中…':'生成'}</button></div></div>
 </div></div>,document.body)}</>
}
