import {StudioTaskDeleteButton} from './studio-task-delete';
import './studio-quiz.css';
import './studio-flashcards.css';
import './studio-dialog.css';
import {StudioQuizView} from './studio-quiz-view';
import {exportFlashcardsPdf} from './studio-flashcard-export';
import {studioInfographicDataUrl,downloadStudioInfographic,downloadStudioInfographicPng} from './studio-infographic';
import {validQuizCount,quizSources,generateStudentQuiz} from './student-quiz-ai';
import type {StudentQuizType} from './student-quiz-ai';
import {MIN_QUIZ_COUNT,MAX_QUIZ_COUNT} from './quiz-counts';
import {completeAIStudioCards,recordAIStudioQuizBatch} from './studio-tasks';
import {generateStudentStudio} from './student-studio-ai';
import {generateIndependentStudio} from './student-studio-ai';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {studentQuestions} from './course-quiz';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Dispatch,SetStateAction,ReactNode} from 'react';
import type {Course,Store,User} from './identity';
import {loadCourseFile} from './course-files';
import {CourseDocumentPreview} from './course-document-ui';
import {scopedState} from './identity';
import {artifactsFor,removeArtifact} from './learning-artifacts';
import {settleToken} from './token-accounting';
import {notesFor,saveLearningNote} from './learning-notes';
import {exportTeachingOutlineDocx,exportTeachingOutlinePpt,printTeachingOutlinePdf} from './teaching-outline-export';
import type {LearningArtifact} from './learning-artifacts';
import {studioKinds,studioTasksFor,studioRetryAllowed,createStudioTasks,createPersonalStudioTask,startStudioTask,failStudioTask,completeStudioTask,deriveStudioOutput,updateStudioProgress,recordAIStudioCardBatch,aiStudioCardBatchError} from './studio-tasks';
import type {StudioKind,StudioOutput,StudioTask} from './studio-tasks';
type Props={onNote?:(id:string)=>void;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
export const studioIconGlyph:Record<StudioKind,string>={'自测题':'✓','记忆闪卡':'▱','思维导图':'⌘','课件PPT':'▣','音频播客':'♫','知识信息图':'▥','知识卡片与学习笔记':'▤'};
const studioKindLabel=(kind:StudioKind)=>kind==='知识卡片与学习笔记'?'知识卡片':kind;
export function ArtifactDownload({item,store,user,notify}:Pick<Props,'store'|'user'|'notify'>&{item:LearningArtifact}){
 const [busy,setBusy]=useState(false),latest=useRef({store,user});latest.current={store,user};
 const current=()=>artifactsFor(latest.current.store,latest.current.user).find(a=>a.id===item.id);
 const save=async(format?:'pdf'|'word'|'ppt')=>{if(busy||!current())return;setBusy(true);try{
  const filename=(item.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'学习产物');
  if(item.kind==='教学产物'){
   const a=current();if(!a||a.kind!=='教学产物')throw Error('教学产物已不可访问');
   if(format==='pdf')printTeachingOutlinePdf(a.title,a.content);
   else if(format==='word')exportTeachingOutlineDocx(a.title,a.content);
   else if(format==='ppt')await exportTeachingOutlinePpt(a.title,a.content);
   else throw Error('请选择导出格式');
  }else if(item.studio?.kind==='记忆闪卡'){
   const a=current();if(!a?.studio||a.studio.kind!=='记忆闪卡')throw Error('闪卡成果已不可访问');
   exportFlashcardsPdf(a);
  }else if(item.studio?.kind==='课件PPT'){
   const {default:PptxGenJS}=await import('pptxgenjs');
   const a=current();if(!a?.studio||a.studio.kind!=='课件PPT')throw Error('成果已不可访问');
   const pptx=new PptxGenJS();pptx.layout='LAYOUT_WIDE';pptx.title=a.title;pptx.subject='学习课件';
   for(const [i,card] of a.studio.cards.entries()){
    const slide=pptx.addSlide();slide.background={color:'FFFFFF'};
    slide.addText(card.heading,{x:0.6,y:0.35,w:12.1,h:0.85,fontSize:26,bold:true,color:'5549C7',fontFace:'Microsoft YaHei',fit:'shrink'});
    slide.addText(card.text,{x:0.6,y:1.4,w:12.1,h:5.05,fontSize:18,color:'334155',fontFace:'Microsoft YaHei',valign:'top',fit:'shrink',margin:0.12});
    slide.addText('来源：'+card.source+' · '+card.label+'  |  '+(i+1)+'/'+a.studio.cards.length,{x:0.6,y:6.7,w:12.1,h:0.4,fontSize:10,color:'64748B',fit:'shrink'});
   }
   await pptx.writeFile({fileName:filename+'.pptx'});
  }else{
   const a=current();if(!a)throw Error('成果已不可访问');
   const quiz=a.studio?.quiz?.map((q,i)=>(i+1)+'. '+q.question+'\n'+q.options.join(' / ')+'\n正确答案：'+q.answer+(q.explanation?'\n解析：'+q.explanation:'')+(q.evidence?'\n原文依据：'+q.evidence:'')+'\n来源：'+q.source+' · '+q.label).join('\n\n');
   const blob=new Blob([[a.title,a.kind,a.courseName||'',a.materials.length?'来源：'+a.materials.join('、'):'',...(quiz?[quiz]:[a.content])].filter(Boolean).join('\n\n')],{type:'text/plain;charset=utf-8'});
   const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=filename+'.txt';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
 }catch(e){notify(e instanceof Error?e.message:'下载失败，请重试')}finally{setBusy(false)}};
 if(item.kind==='教学产物')return <div className="teaching-artifact-exports" role="group" aria-label="导出教学产物"><span>{busy?'正在导出':'导出'}</span><button disabled={busy} onClick={()=>void save('pdf')}>PDF</button><button disabled={busy} onClick={()=>void save('word')}>Word</button><button disabled={busy} onClick={()=>void save('ppt')}>PPT</button></div>;
 return <button disabled={busy} onClick={()=>void save()}>{busy?'正在导出…':item.studio?.kind==='课件PPT'?'下载PPT':item.studio?.kind==='记忆闪卡'?'导出闪卡 PDF':'下载文本'}</button>
}
export function StudioArtifactView({item,store,user,setStore,notify,onNote,initialQuizIndex,retryQuiz,onExit,preview=false,publicView=false,editable=false,onOutputChange}:Props&{item:LearningArtifact;initialQuizIndex?:number;retryQuiz?:boolean;onExit?:()=>void;preview?:boolean;publicView?:boolean;editable?:boolean;onOutputChange?:(output:StudioOutput)=>void}){
 const output=item.studio!,[index,setIndex]=useState(0),[flip,setFlip]=useState(false),[expanded,setExpanded]=useState<number[]>([]),[zoom,setZoom]=useState(100),[citation,setCitation]=useState<{source:string;label:string}|null>(null),[previewMastered,setPreviewMastered]=useState<number[]>([]);
 const teacherPreview=user.role==='教师端'&&!publicView,localPreview=preview||publicView||teacherPreview,progress=localPreview?{answers:{},mastered:previewMastered}:item.studyProgress||{answers:{},mastered:[]};
 const savedNote=notesFor(store,user).find(n=>n.sourceArtifactId===item.id);
 const cards=output.cards,card=cards[Math.min(index,cards.length-1)];
 const saveProgress=(value:Parameters<typeof updateStudioProgress>[3])=>{if(localPreview){if(value.mastered)setPreviewMastered(value.mastered);return}setStore(s=>updateStudioProgress(s,user,item.id,value))};
 const authorizedCourse=!publicView?scopedState(store,user).courses.find(c=>c.id===item.courseId):undefined;
 const canPreview=(name:string)=>!publicView&&!!authorizedCourse?.materialAssets?.[name]&&item.sourceVersions?.[name]===authorizedCourse.materialAssets[name].id;
 const source=(c:{source:string;label:string})=><small className="studio-citation">{canPreview(c.source)?<button type="button" className="wb-citation" onClick={()=>setCitation(c)}>来源：{c.source} · {c.label}</button>:<>来源：{c.source} · {c.label}</>}</small>;
 const editHeading=(cardIndex:number,value:string)=>editable?<input className="studio-inline-heading-edit" aria-label={`编辑第 ${cardIndex+1} 张标题`} value={value} maxLength={160} onChange={event=>onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,heading:event.target.value}:row)})}/>:value;
 const editFlashHeading=(cardIndex:number,value:string)=>editable?<span className="studio-inline-heading-edit" contentEditable suppressContentEditableWarning role="textbox" aria-label={`编辑第 ${cardIndex+1} 张标题`} onBlur={event=>{const next=event.currentTarget.innerText.slice(0,160);if(next!==value)onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,heading:next}:row)})}}>{value}</span>:value;
 const editFlashText=(cardIndex:number,value:string)=>editable?<span className="studio-inline-text-edit" contentEditable suppressContentEditableWarning role="textbox" aria-label={`编辑第 ${cardIndex+1} 张答案`} aria-multiline="true" onBlur={event=>{const next=event.currentTarget.innerText.slice(0,6000);if(next!==value)onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,text:next}:row)})}}>{value}</span>:value;
 const editText=(cardIndex:number,value:string)=>editable?<textarea className="studio-inline-text-edit" aria-label={`编辑第 ${cardIndex+1} 张内容`} value={value} maxLength={6000} rows={Math.min(8,Math.max(2,value.split('\n').length))} onChange={event=>onOutputChange?.({...output,cards:output.cards.map((row,i)=>i===cardIndex?{...row,text:event.target.value}:row)})}/>:value;
 const flashFaceContent=<><span className="studio-flash-face-label">{flip?'答案解析':'回忆问题'}</span>{flip&&<strong className="studio-flash-face-question">{editFlashHeading(index,card.heading)}</strong>}<p>{flip?editFlashText(index,card.text):editFlashHeading(index,card.heading)}</p><span className="studio-flash-face-hint"><i aria-hidden="true">↻</i>{editable?'点击文字可直接修改':flip?'点击返回问题':'先想一想，再翻开答案'}</span></>;
 const saveCardsAsNote=()=>{if(publicView||!artifactsFor(store,user).some(a=>a.id===item.id))return;const input={title:(item.courseName||'个人学习')+' · 学习笔记',content:cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').slice(0,20000),courseId:item.courseId,material:item.materials.length===1?item.materials[0]:undefined,origin:'Studio' as const,sourceArtifactId:item.id,sourceMaterials:item.materials,sourceVersions:item.sourceVersions,citationLabels:Object.fromEntries(item.materials.map(m=>[m,[...new Set(output.cards.filter(c=>c.source===m).map(c=>c.label))]]))};const next=saveLearningNote(store,user,input);if(next===store){notify('笔记未保存，请检查来源授权');return}setStore(s=>saveLearningNote(s,user,input));notify('已保存至学习笔记')};
 const hasTree=cards.length>0&&cards[0].parent===null&&cards.slice(1).every((c,i)=>Number.isInteger(c.parent)&&c.parent!>=0&&c.parent!<i+1);
 const renderMapNode=(i:number):ReactNode=>{
  const c=cards[i],children=hasTree?cards.flatMap((n,j)=>n.parent===i?[j]:[]):[];
  return <div className="studio-map-node" key={i}><button aria-expanded={expanded.includes(i)} onClick={()=>setExpanded(a=>a.includes(i)?a.filter(n=>n!==i):[...a,i])}>{editHeading(i,c.heading)} {expanded.includes(i)?'−':'＋'}</button>
   {expanded.includes(i)&&<><p>{editText(i,c.text)}</p>{source(c)}{!!children.length&&<div className="studio-map-branch">{children.map(renderMapNode)}</div>}</>}</div>;
 };
 return <div className="studio-result-view">
 {output.kind!=='自测题'&&!output.cards.some(c=>c.evidence)&&<p className="muted">历史本地模板内容，请结合原始教材核对。</p>}{output.kind==='自测题'&&!output.quiz?.some(q=>q.evidence)&&<p className="muted">历史模板题目，建议重新生成以获取原文依据和解析。</p>}
 {output.kind==='自测题'?<StudioQuizView questions={output.quiz||[]} initialIndex={initialQuizIndex} startRetry={retryQuiz} progress={progress.answers} preview={localPreview} source={source} onExit={onExit} onSubmit={answers=>{saveProgress({answers,partial:!!retryQuiz&&initialQuizIndex!==undefined});if(!localPreview)notify('自测结果已保存')}}/>:output.kind==='记忆闪卡'?<section className={'studio-flash-review'+(preview||publicView?' is-preview':'')+(teacherPreview?' is-teacher-preview':'')} aria-label={teacherPreview?'教师闪卡预览':localPreview?'记忆闪卡发布预览':'记忆闪卡复习'}>
  <header className="studio-flash-progress-head"><div><span>{teacherPreview?'闪卡预览':'记忆复习'}</span><b>第 {String(index+1).padStart(2,'0')} 张</b></div><small>共 {cards.length} 张</small></header>
  <div className="studio-flash-progress-track" role="progressbar" aria-label="闪卡浏览进度" aria-valuemin={1} aria-valuemax={cards.length} aria-valuenow={index+1}><i style={{width:`${((index+1)/cards.length)*100}%`}}/></div>
  {editable?<div className={'studio-flash-face is-editing'+(flip?' is-answer':'')} aria-label="编辑记忆闪卡">{flashFaceContent}</div>:<button type="button" className={'studio-flash-face'+(flip?' is-answer':'')} onClick={()=>setFlip(!flip)} aria-label={flip?'返回问题面':'翻开答案'}>{flashFaceContent}</button>}
  <div className="studio-flash-source-row">{source(card)}{!teacherPreview&&<span>{progress.mastered.includes(index)?'已掌握':'待复习'}</span>}</div>
  <div className="studio-flash-footer">{!teacherPreview&&<div className="studio-flash-mastered"><b>{progress.mastered.length}</b><span> / {cards.length} 张已掌握</span></div>}<div className="studio-flash-actions">
   <button type="button" disabled={index<=0} onClick={()=>{setIndex(i=>i-1);setFlip(false)}}>上一张</button>
   {!teacherPreview&&<button type="button" className={progress.mastered.includes(index)?'studio-flash-mastered-button':'primary'} onClick={()=>saveProgress({mastered:progress.mastered.includes(index)?progress.mastered.filter(i=>i!==index):[...progress.mastered,index]})}>{progress.mastered.includes(index)?'取消掌握':'标记已掌握'}</button>}
   <button type="button" disabled={index>=cards.length-1} onClick={()=>{setIndex(i=>i+1);setFlip(false)}}>下一张</button>
  </div></div>
 </section>:output.kind==='思维导图'?<><div className="actions"><button disabled={zoom<=80} onClick={()=>setZoom(z=>z-20)}>缩小</button><span>{zoom}%</span><button disabled={zoom>=160} onClick={()=>setZoom(z=>z+20)}>放大</button></div><div className="studio-map" style={{fontSize:zoom+'%'}}><b>{item.courseName}</b>{hasTree?renderMapNode(0):cards.map((_,i)=>renderMapNode(i))}</div></>:output.kind==='课件PPT'?<><div className="studio-slide"><h3>{editHeading(index,card.heading)}</h3><p>{editText(index,card.text)}</p>{source(card)}</div><div className="actions"><button disabled={index<=0} onClick={()=>setIndex(i=>i-1)}>上一页</button><span>{index+1}/{cards.length}</span><button disabled={index>=cards.length-1} onClick={()=>setIndex(i=>i+1)}>下一页</button></div></>:output.kind==='知识卡片与学习笔记'?<section><div className="studio-card-stack">{cards.map((c,i)=><div className="notice" key={i}><b>{editHeading(i,c.heading)}</b><p>{editText(i,c.text)}</p>{source(c)}</div>)}</div>{localPreview?<p className="muted">学生端样式预览</p>:publicView?<p className="muted">公开作品预览</p>:savedNote?<p role="status" className="muted">已保存至学习笔记{onNote&&<button onClick={()=>onNote(savedNote.id)}>查看笔记</button>}</p>:<button className="primary" onClick={saveCardsAsNote}>保存到学习笔记</button>}</section>:output.kind==='知识信息图'?<section className="studio-infographic-view"><img className="studio-infographic-image" src={studioInfographicDataUrl((item.courseName||'课程')+' · 知识信息图',output)} alt={(item.courseName||'课程')+' 知识信息图'}/><div className="actions"><button type="button" onClick={()=>downloadStudioInfographicPng((item.courseName||'课程')+' · 知识信息图',output)}>下载 PNG 图片</button><button type="button" onClick={()=>downloadStudioInfographic((item.courseName||'课程')+' · 知识信息图',output)}>下载 SVG 矢量图</button></div>{editable&&<details className="studio-infographic-edit"><summary>编辑图中文字</summary>{cards.map((row,i)=><div key={i}><label>要点标题{editHeading(i,row.heading)}</label><label>要点说明{editText(i,row.text)}</label>{source(row)}</div>)}</details>}</section>:<div className="studio-card-stack">{cards.map((c,i)=><div className="notice" key={i}><b>{editHeading(i,c.heading)}</b><p>{editText(i,c.text)}</p>{source(c)}</div>)}</div>}
 {citation&&authorizedCourse&&canPreview(citation.source)&&<CourseDocumentPreview course={authorizedCourse} name={citation.source} initialLabel={citation.label} onClose={()=>setCitation(null)}/>}
 </div>
}
const startedStudioAttempts=new Set<string>();
export function StudioTaskRunner({store,user,setStore}:Props){
 const latest=useRef(store);latest.current=store;
 useEffect(()=>{const tasks=studioTasksFor(store,user).filter(t=>['待生成','生成中'].includes(t.status));for(const task of tasks){
  const attempt=task.id+':'+Math.max(1,task.attempts);if(startedStudioAttempts.has(attempt))continue;startedStudioAttempts.add(attempt);const started=startStudioTask(latest.current,user,task.id);latest.current=started;setStore(started);
 void(async()=>{try{if(task.personalContent){const generated=await generateIndependentStudio(latest.current,user,task.kind,task.personalContent,task.id+'-'+task.attempts+'-'+crypto.randomUUID(),task.kind==='自测题'?task.quizCount||5:task.cardCount||6,task.quizType||'单选题');const charged=settleToken(latest.current,user,generated.authorization,generated.result);if(charged===latest.current)throw Error('模型已返回，但积分结算未完成；请核对积分用量后重试。');const completed=completeStudioTask(charged,user,task.id,generated.output);if(completed===charged)throw Error('个人学习成果已生成，但未能保存；请重试。');latest.current=completed;setStore(completed);return}const current=latest.current,courseId=task.courseId;if(!courseId)throw Error('课程任务缺少课程信息');const c=current.courses.find(c=>c.id===courseId);if(!c)throw Error('课程不存在');const sources=await Promise.all(task.materials.map(async name=>{const asset=c.materialAssets?.[name];if(!asset||asset.id!==task.versions[name])throw Error('资料已变更：'+name);const d=await loadCourseFile(asset);return {name,assetId:asset.id,sections:d.sections}}));if(task.kind==='自测题'){
  const refs=quizSources(sources,task.goal);if(!refs.length)throw Error('所选资料没有可用文本。');
  const target=task.quizCount||5,partial=[...(studioTasksFor(latest.current,user).find(t=>t.id===task.id)?.partialQuiz||task.partialQuiz||[])];
  const questionKey=(value:string)=>value.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
  while(partial.length<target){
   let accepted=false,duplicates=0;
   while(!accepted){
    const live=latest.current,avoid=[task.avoidQuestion||'',...partial.map(q=>q.question)].filter(Boolean).join('；').slice(-500);
    const sourceOffset=(partial.length*4)%refs.length,requestSources=refs.length<=4?refs:Array.from({length:4},(_,i)=>refs[(sourceOffset+i)%refs.length]);
    const generated=await generateStudentQuiz(live,user,courseId,task.mode,1,requestSources,task.id+'-q'+(partial.length+1)+'-'+crypto.randomUUID(),true,task.goal,avoid,task.quizType||'单选题');
    const question=generated.quiz[0],duplicate=partial.some(q=>questionKey(q.question)===questionKey(question.question));
    let next=recordAIStudioQuizBatch(live,user,task.id,duplicate?undefined:question,generated.model.id,generated.result);
    if(next===live&&duplicate)next=recordAIStudioQuizBatch(live,user,task.id,undefined,generated.model.id,generated.result);
    if(next===live)throw Error('本题未能保存，请检查积分和课程授权。');
    latest.current=next;setStore(next);
    if(duplicate){duplicates++;if(duplicates>=3)throw Error('模型连续生成重复题目，已保留此前成功题目；请重试补齐。');continue}
    partial.push(question);accepted=true;
   }
  }
  const generated={quiz:partial};
  const cards=refs.map(r=>({heading:r.section,text:r.text,source:r.material,label:r.section}));
  const output={kind:task.kind,cards,quiz:generated.quiz};
  const finalState=latest.current;
  // All questions were already settled individually. Finalize the artifact without charging again.
  const completed=completeStudioTask(finalState,user,task.id,output);
  if(completed===finalState)throw Error('自测题已生成但未能保存成果，请重试。');
  latest.current=completed;setStore(completed);
 }else if(task.kind==='记忆闪卡'){
  const target=task.cardCount||6,initialTask=studioTasksFor(latest.current,user).find(t=>t.id===task.id);
  const partial=[...(initialTask?.partialCards||task.partialCards||[])];
  const cardKey=(value:string)=>value.trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
  let duplicates=0;
  while(partial.length<target){
   const live=latest.current,generated=await generateStudentStudio(live,user,courseId,task.mode,'记忆闪卡',sources,
    task.id+'-card-'+(partial.length+1)+'-'+crypto.randomUUID(),1,partial.map(card=>card.heading));
   const card=generated.output.cards[0];if(!card)throw Error('模型未返回本张闪卡，请重试补齐。');
   const duplicate=partial.some(old=>cardKey(old.heading)===cardKey(card.heading));
   const saveError=aiStudioCardBatchError(live,user,task.id,duplicate?undefined:card,generated.model.id,generated.result);
   if(saveError)throw Error(saveError);
   const next=recordAIStudioCardBatch(live,user,task.id,duplicate?undefined:card,generated.model.id,generated.result);
   if(next===live)throw Error('本张闪卡保存状态发生变化，请刷新后重试。');
   latest.current=next;setStore(next);
   if(duplicate){duplicates++;if(duplicates>=3)throw Error(`已生成 ${partial.length}/${target} 张；模型连续返回重复问题，重试会从已完成部分继续。`);continue}
   partial.push(card);duplicates=0;
  }
  const completed=completeStudioTask(latest.current,user,task.id,{kind:'记忆闪卡',cards:partial});
  if(completed===latest.current)throw Error('闪卡已生成但未能保存成果，请重试。');
  latest.current=completed;setStore(completed);
  }else{const generated=await generateStudentStudio(current,user,courseId,task.mode,task.kind,sources,task.id,task.cardCount||6);
 setStore(s=>{const next=completeAIStudioCards(s,user,task.id,generated.output,generated.model.id,generated.result);return next===s?failStudioTask(s,user,task.id,'资源未保存，请核对积分和课程授权。'):next});
 }}catch(e){setStore(s=>failStudioTask(s,user,task.id,e instanceof Error?e.message:'生成失败'))}})()
 }},[store,user.id,setStore]);return null;
}
export function StudioTaskList({store,user,setStore,notify,courseId,personalOnly=false,onNote}:Props&{courseId?:number;personalOnly?:boolean}){
 const tasks=studioTasksFor(store,user).filter(t=>personalOnly?!!t.personalContent:courseId===undefined?!!t.personalContent:!t.personalContent&&t.courseId===courseId),[detail,setDetail]=useState<string|null>(null);
 const personalItems=personalOnly?artifactsFor(store,user).filter(a=>!a.courseId&&a.studio&&!a.taskId):[],item=artifactsFor(store,user).find(a=>a.id===detail);
 const deletePersonalItem=(id:string,title:string)=>{if(!window.confirm(`确定删除个人成果“${title}”吗？此操作无法恢复。`))return;const next=removeArtifact(store,user,id);if(next===store){notify('个人成果已无法访问，请刷新后重试。');return}setStore(s=>removeArtifact(s,user,id));if(detail===id)setDetail(null);notify('个人成果已删除。')};
 return <><div className="studio-task-list">{tasks.map(t=><div className={'studio-task-row'+(personalOnly?' studio-personal-result-row':'')} key={t.id}><div className="studio-personal-result-copy"><b>{t.batchId.startsWith('demo-artifact-v1-')?'【演示】':''}{studioKindLabel(t.kind)}</b><small>{t.personalContent?'个人使用 · 不关联课程':t.courseName+' · '+t.materials.length+'份来源'}{t.kind==='自测题'?' · '+(t.quizType||'单选题')+' · '+(t.quizCount||5)+'题':t.kind==='记忆闪卡'?' · '+(t.cardCount||6)+'张':''} · {t.status}</small>{t.kind==='自测题'&&t.quizCount&&!!t.partialQuiz?.length&&t.status!=='已完成'&&<small>已保存 {t.partialQuiz.length}/{t.quizCount} 题，重试会继续补齐</small>}{t.kind==='记忆闪卡'&&!!t.partialCards?.length&&t.status!=='已完成'&&<small>已生成 {t.partialCards.length}/{t.cardCount||6} 张，重试会从已完成部分继续</small>}{t.error&&<small className="studio-task-error">{t.error}</small>}</div><div className={personalOnly?'studio-personal-result-actions':undefined}>{t.status==='已完成'&&t.artifactId&&artifactsFor(store,user).some(a=>a.id===t.artifactId)&&<button onClick={()=>setDetail(t.artifactId!)}>查看</button>}{studioRetryAllowed(t)&&<button onClick={()=>setStore(s=>startStudioTask(s,user,t.id))}>重试</button>}<StudioTaskDeleteButton task={t} store={store} user={user} setStore={setStore} notify={notify} onDeleted={()=>{if(detail===t.artifactId)setDetail(null)}}/></div></div>)}{!tasks.length&&!personalItems.length&&<p className="muted studio-task-empty">暂无生成记录</p>}</div>{!!personalItems.length&&<section className="studio-personal-artifacts"><h4>个人使用成果</h4>{personalItems.map(a=><div className="studio-task-row studio-personal-result-row" key={a.id}><div className="studio-personal-result-copy"><b>{a.title}</b><small>个人内容 · {new Date(a.createdAt).toLocaleString('zh-CN')}</small></div><div className="studio-personal-result-actions"><button type="button" onClick={()=>setDetail(a.id)}>查看</button><button type="button" className="studio-personal-delete" onClick={()=>deletePersonalItem(a.id,a.title)}>删除</button></div></div>)}</section>}{item?.studio&&createPortal(<div className="overlay studio-task-artifact-overlay" onClick={()=>setDetail(null)}><div className={'modal experiment-modal'+(item.studio.kind==='自测题'?' studio-quiz-dialog':'')+(item.studio.kind==='记忆闪卡'?' studio-flashcard-dialog':'')} role="dialog" aria-modal="true" aria-label="学习产物详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{item.title}</h2><button aria-label="关闭产物" onClick={()=>setDetail(null)}>×</button></div><StudioArtifactView onNote={onNote} item={item} store={store} user={user} setStore={setStore} notify={notify}/><div className="modal-actions"><ArtifactDownload item={item} store={store} user={user} notify={notify}/></div></div></div>,document.body)}</>
}
export function StudioWorkbench({store,user,setStore,notify,course,sources=[],mode,onCourseQuiz,initialQuiz=false,onNote,focusGoal,focusQuestion,onFocusDone,personalOnly=false}:Props&{course?:Course;sources?:string[];mode:string;onCourseQuiz?:()=>void;initialQuiz?:boolean;focusGoal?:string;focusQuestion?:string;onFocusDone?:()=>void;personalOnly?:boolean}){
 const availableKinds=studioKinds.filter(k=>k!=='音频播客'&&k!=='知识卡片与学习笔记');
 const [draft,setDraft]=useState<StudioKind|null>(initialQuiz?'自测题':null);
 const [quizCountInput,setQuizCountInput]=useState('5'),[quizType,setQuizType]=useState<StudentQuizType>('单选题');
 const [flashcardCountInput,setFlashcardCountInput]=useState('6');
 const [usageScope,setUsageScope]=useState<'course'|'personal'>(personalOnly?'personal':'course'),[personalInput,setPersonalInput]=useState(''),[generating,setGenerating]=useState(false);
 const flashcardCount=Number(flashcardCountInput),validFlashcardCount=flashcardCountInput.trim()!==''&&Number.isSafeInteger(flashcardCount)&&flashcardCount>=1&&flashcardCount<=20;
 const quizCount=Number(quizCountInput),validCount=quizCountInput.trim()!==''&&validQuizCount(quizCount);
 const closeDraft=()=>{setDraft(null);if(focusGoal)onFocusDone?.()};
 const dialog=useDialogKeyboard(!!draft,closeDraft);
 const selected=[...new Set(sources.filter(m=>course?.materials.includes(m)))];
 const ready=!!course&&selected.length>0&&selected.every(m=>!!course.materialAssets?.[m]);
 const published=!!course&&studentQuestions(store,user,course.id).some(q=>!!q.material&&selected.includes(q.material));
 const openDraft=(kind:StudioKind)=>{setUsageScope(personalOnly?'personal':'course');setPersonalInput(focusGoal||'');setDraft(kind)};
 const generate=async()=>{
  if(!draft||generating||(draft==='自测题'&&!validCount)||(draft==='记忆闪卡'&&!validFlashcardCount))return;
  if(usageScope==='personal'){
   if(personalInput.trim().length<4){notify('请输入至少 4 个字符的个人主题或学习内容');return}
   const input={kind:draft,content:personalInput,mode,batchId:crypto.randomUUID(),...(draft==='自测题'?{quizCount,quizType}:draft==='记忆闪卡'?{cardCount:flashcardCount}:{})};
   const next=createPersonalStudioTask(store,user,input);if(next===store){notify('生成任务未创建，请检查输入内容或账号状态');return}
   setStore(next);setDraft(null);notify('已提交后台生成，可继续操作；完成后到「我的资源 → 学习产物 → 任务」查看进度和结果');
   return;
  }
  if(!course||!ready)return;
  const input={courseId:course.id,kinds:[draft],materials:selected,mode,goal:(draft==='自测题'?focusGoal||'':'').slice(0,300),...(draft==='自测题'&&focusQuestion?{avoidQuestion:focusQuestion}:{}),difficulty:'基础' as const,batchId:crypto.randomUUID(),...(draft==='自测题'?{quizCount,quizType}:draft==='记忆闪卡'?{cardCount:flashcardCount}:{})};
  const next=createStudioTasks(store,user,input);
  if(next===store){notify('任务未创建，请检查授权与来源');return}
  setStore(s=>createStudioTasks(s,user,input));setDraft(null);if(focusGoal)onFocusDone?.();notify('已提交生成任务');
 };
 return <><div className="wb-panel-heading"><h2>Studio 创作</h2></div>
 <div className="wb-studio-scroll">
 <p className="study-studio-intro">{personalOnly?'输入个人主题或材料独立创作，不会引用课程资料；按模型实际用量扣除积分。':'仅根据当前课程已选资料创作，按模型实际用量扣除积分。'}</p>
 <div className="wb-studio-actions">{availableKinds.map(k=><button type="button" className="studio" key={k} onClick={()=>openDraft(k)}><span className="studio-icon" aria-hidden="true">{studioIconGlyph[k]}</span><span>{studioKindLabel(k)}</span><span className="studio-kind-arrow" aria-hidden="true">›</span></button>)}</div>
 {!personalOnly&&!ready&&<p className="muted" role="status">请选择已上传原文的课程资料后再生成。</p>}
 <div className="wb-generation-heading"><h3>{personalOnly?'个人成果':'课程成果'}</h3></div>
 <StudioTaskList onNote={onNote} store={store} user={user} setStore={setStore} notify={notify} courseId={personalOnly?undefined:course?.id} personalOnly={personalOnly}/>
 </div>
 {draft&&createPortal(<div className="overlay" onClick={closeDraft}><div ref={dialog} className="modal study-generation-dialog" role="dialog" aria-modal="true" aria-label="生成学习资源" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><div><small className="studio-dialog-eyebrow">STUDIO · 学习创作</small><h2>生成{draft}</h2><p>设置本次内容范围与数量，成果会自动保存到学习产物。</p></div><button aria-label="关闭生成" onClick={closeDraft}>×</button></div>
 {usageScope==='course'&&!personalOnly?<section className="studio-dialog-context"><div className="studio-dialog-context-top"><div><small>成果归属</small><b>{course?.name||'当前课程'}</b></div><span>{mode}</span></div><div className="studio-dialog-source-head"><span>已选学习来源</span><b>{selected.length} 份</b></div><div className="studio-dialog-source-list">{selected.length?selected.map(m=><span key={m}>{m}</span>):<span className="is-empty">尚未选择资料</span>}</div></section>:<section className="studio-dialog-context is-personal"><div className="studio-dialog-context-top"><div><small>成果归属</small><b>个人空间</b></div><span>不关联课程</span></div><label className="field" htmlFor="studio-personal-input">个人主题或学习内容<textarea id="studio-personal-input" rows={4} maxLength={12000} placeholder="输入想学习的主题，或粘贴自己的学习材料。独立创作不会引用课程资料。" value={personalInput} onChange={event=>setPersonalInput(event.target.value)}/></label><small className="studio-personal-help">至少 4 个字符，最多 12000 个字符。</small></section>}
 {draft==='自测题'?<><div className="studio-dialog-form-grid"><label className="field" htmlFor="custom-quiz-type">题型<select id="custom-quiz-type" value={quizType} onChange={event=>setQuizType(event.target.value as StudentQuizType)}><option value="单选题">单选题</option><option value="多选题">多选题</option><option value="判断题">判断题</option></select></label><div className="quiz-count-field"><label htmlFor="custom-quiz-count">题量</label><div className="quiz-count-stepper"><button type="button" aria-label="减少题量" disabled={validCount&&quizCount<=MIN_QUIZ_COUNT} onClick={()=>setQuizCountInput(String(Math.max(MIN_QUIZ_COUNT,(validCount?quizCount:5)-1)))}>−</button><input id="custom-quiz-count" type="number" min={MIN_QUIZ_COUNT} max={MAX_QUIZ_COUNT} step={1} value={quizCountInput} aria-describedby="quiz-count-help" aria-invalid={!validCount} onChange={e=>setQuizCountInput(e.target.value)}/><button type="button" aria-label="增加题量" disabled={validCount&&quizCount>=MAX_QUIZ_COUNT} onClick={()=>setQuizCountInput(String(Math.min(MAX_QUIZ_COUNT,(validCount?quizCount:5)+1)))}>+</button><span>题</span></div><small id="quiz-count-help" role={!validCount?'alert':undefined}>支持 {MIN_QUIZ_COUNT}–{MAX_QUIZ_COUNT} 题</small></div></div>{focusGoal&&<p className="studio-dialog-focus">针对知识点 <b>{focusGoal}</b></p>}<p className="studio-dialog-hint">依据已选原文生成{quizType}，包含标准答案、解析和资料出处。</p></>:draft==='记忆闪卡'?<><div className="quiz-count-field"><label htmlFor="custom-flashcard-count">闪卡数量</label><div className="quiz-count-stepper"><button type="button" aria-label="减少闪卡数量" disabled={validFlashcardCount&&flashcardCount<=1} onClick={()=>setFlashcardCountInput(String(Math.max(1,(validFlashcardCount?flashcardCount:6)-1)))}>−</button><input id="custom-flashcard-count" type="number" min={1} max={20} step={1} value={flashcardCountInput} aria-describedby="custom-flashcard-count-help" aria-invalid={!validFlashcardCount} onChange={e=>setFlashcardCountInput(e.target.value)}/><button type="button" aria-label="增加闪卡数量" disabled={validFlashcardCount&&flashcardCount>=20} onClick={()=>setFlashcardCountInput(String(Math.min(20,(validFlashcardCount?flashcardCount:6)+1)))}>+</button><span>张</span></div><small id="custom-flashcard-count-help" role={!validFlashcardCount?'alert':undefined}>{validFlashcardCount?'支持 1–20 张':'请输入 1–20 的整数'}</small></div><p className="studio-dialog-hint">生成后会自动保存；可在学习产物中查看、继续学习或下载。</p></>:<p className="studio-dialog-hint">依据已选原文生成并附资料出处。成果自动保存到学习产物，可继续查看和下载。</p>}
 {!personalOnly&&usageScope==='course'&&!ready&&<p role="status">所选资料缺少原文，请返回学习来源调整选择。</p>}
 <div className="modal-actions"><small>按模型实际用量扣除积分</small><div>{!personalOnly&&usageScope==='course'&&draft==='自测题'&&published&&!focusGoal&&mode!=='考前冲刺'&&<button onClick={()=>{setDraft(null);onCourseQuiz?.()}}>练习教师发布的自测题</button>}<button onClick={closeDraft}>取消</button><button className="primary" disabled={generating||(usageScope==='course'&&!ready)||(usageScope==='personal'&&personalInput.trim().length<4)||(draft==='自测题'&&!validCount)||(draft==='记忆闪卡'&&!validFlashcardCount)} onClick={()=>void generate()}>{generating?'生成中…':'生成'}</button></div></div>
 </div></div>,document.body)}</>
}
