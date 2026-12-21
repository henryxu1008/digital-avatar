import {useDialogKeyboard} from './use-dialog-keyboard';
import {studentQuestions} from './course-quiz';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User} from './identity';
import {loadCourseFile} from './course-files';
import {CourseDocumentPreview} from './course-document-ui';
import {scopedState} from './identity';
import {artifactsFor} from './learning-artifacts';
import {notesFor,saveLearningNote} from './learning-notes';
import type {LearningArtifact} from './learning-artifacts';
import {studioKinds,studioTasksFor,studioRetryAllowed,createStudioTasks,startStudioTask,failStudioTask,completeStudioTask,deriveStudioOutput,updateStudioProgress} from './studio-tasks';
import type {StudioKind,StudioTask} from './studio-tasks';
type Props={onNote?:(id:string)=>void;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
const icons:Record<StudioKind,string>={'自测题':'✓','记忆闪卡':'▱','思维导图':'⌘','课件PPT':'▣','音频播客':'♫','知识信息图':'▥','知识卡片与学习笔记':'▤'};
export function ArtifactDownload({item,store,user,notify}:Pick<Props,'store'|'user'|'notify'>&{item:LearningArtifact}){
 const [busy,setBusy]=useState(false),latest=useRef({store,user});latest.current={store,user};
 const current=()=>artifactsFor(latest.current.store,latest.current.user).find(a=>a.id===item.id);
 const save=async()=>{if(busy||!current())return;setBusy(true);try{
  const filename=(item.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'学习产物');
  if(item.studio?.kind==='课件PPT'){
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
   const quiz=a.studio?.quiz?.map((q,i)=>(i+1)+'. '+q.question+'\n'+q.options.join(' / ')+'\n正确答案：'+q.answer).join('\n\n');
   const blob=new Blob([[a.title,a.kind,a.courseName||'',a.materials.length?'来源：'+a.materials.join('、'):'',a.content,quiz||''].filter(Boolean).join('\n\n')],{type:'text/plain;charset=utf-8'});
   const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=filename+'.txt';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
 }catch(e){notify(e instanceof Error?e.message:'下载失败，请重试')}finally{setBusy(false)}};
 return <button disabled={busy} onClick={()=>void save()}>{busy?'正在导出…':item.studio?.kind==='课件PPT'?'下载PPT':'下载文本'}</button>
}
export function StudioArtifactView({item,store,user,setStore,notify,onNote}:Props&{item:LearningArtifact}){
 const output=item.studio!,[index,setIndex]=useState(0),[flip,setFlip]=useState(false),[expanded,setExpanded]=useState<number[]>([]),[zoom,setZoom]=useState(100),[noteTab,setNoteTab]=useState<'卡片'|'笔记'>('卡片'),[citation,setCitation]=useState<{source:string;label:string}|null>(null);
 const progress=item.studyProgress||{answers:{},mastered:[]};
 const [draft,setDraft]=useState<Record<number,string>>(progress.answers),[retrying,setRetrying]=useState(false);
 const savedNote=notesFor(store,user).find(n=>n.sourceArtifactId===item.id);
 const cards=output.cards,card=cards[Math.min(index,cards.length-1)],submitted=!retrying&&Object.keys(progress.answers).length>0;
 const saveProgress=(value:Parameters<typeof updateStudioProgress>[3])=>{setStore(s=>updateStudioProgress(s,user,item.id,value))};
 const authorizedCourse=scopedState(store,user).courses.find(c=>c.id===item.courseId);
 const canPreview=(name:string)=>!!authorizedCourse?.materialAssets?.[name]&&item.sourceVersions?.[name]===authorizedCourse.materialAssets[name].id;
 const source=(c:{source:string;label:string})=><small className="studio-citation">{canPreview(c.source)?<button type="button" className="wb-citation" onClick={()=>setCitation(c)}>来源：{c.source} · {c.label}</button>:<>来源：{c.source} · {c.label}</>}</small>;
 return <div className="studio-result-view">
 <p className="muted">本地原文学习模板 · 非AI模型生成。请结合原始教材核对。</p>
 {output.kind==='自测题'?<>{(output.quiz||[]).map((q,i)=><div className="studio-quiz-item" key={i}><b>{i+1}. {q.question}</b>{q.options.map(v=><label className="source" key={v}><input type="radio" name={'quiz-'+item.id+'-'+i} checked={draft[i]===v} disabled={submitted} onChange={()=>setDraft(d=>({...d,[i]:v}))}/>{v}</label>)}{!retrying&&progress.answers[i]!==undefined&&<p className="muted">{progress.answers[i]===q.answer?'正确':'错误 · 正确答案：'+q.answer}</p>}{source(q)}</div>)}{!submitted&&<button className="primary" disabled={!output.quiz?.length||output.quiz.some((_,i)=>draft[i]===undefined)} onClick={()=>{saveProgress({answers:draft});setRetrying(false);notify('自测结果已保存')}}>提交自测</button>}{!retrying&&Object.keys(progress.answers).length>0&&<><p>本次正确：{output.quiz?.filter((q,i)=>progress.answers[i]===q.answer).length||0}/{output.quiz?.length||0} · 错题：{output.quiz?.filter((q,i)=>progress.answers[i]!==q.answer).length||0}</p><button onClick={()=>{setDraft({});setRetrying(true)}}>重新练习</button></>}</>:output.kind==='记忆闪卡'?<><button className="flash" onClick={()=>setFlip(!flip)}>{flip?card.text:'回忆：'+card.heading}<small>点击翻面</small></button>{source(card)}<p className="muted">已掌握 {progress.mastered.length}/{cards.length} 张</p><div className="actions"><button disabled={index<=0} onClick={()=>{setIndex(i=>i-1);setFlip(false)}}>上一张</button><span>{index+1}/{cards.length}</span><button disabled={index>=cards.length-1} onClick={()=>{setIndex(i=>i+1);setFlip(false)}}>下一张</button><button onClick={()=>saveProgress({mastered:progress.mastered.includes(index)?progress.mastered.filter(i=>i!==index):[...progress.mastered,index]})}>{progress.mastered.includes(index)?'取消掌握':'标记掌握'}</button></div></>:output.kind==='思维导图'?<><div className="actions"><button disabled={zoom<=80} onClick={()=>setZoom(z=>z-20)}>缩小</button><span>{zoom}%</span><button disabled={zoom>=160} onClick={()=>setZoom(z=>z+20)}>放大</button></div><div className="studio-map" style={{fontSize:zoom+'%'}}><b>{item.courseName}</b>{cards.map((c,i)=><div className="studio-map-node" key={i}><button onClick={()=>setExpanded(a=>a.includes(i)?a.filter(n=>n!==i):[...a,i])}>{c.heading} {expanded.includes(i)?'−':'＋'}</button>{expanded.includes(i)&&<><p>{c.text}</p>{source(c)}</>}</div>)}</div></>:output.kind==='课件PPT'?<><div className="studio-slide"><h3>{card.heading}</h3><p>{card.text}</p>{source(card)}</div><div className="actions"><button disabled={index<=0} onClick={()=>setIndex(i=>i-1)}>上一页</button><span>{index+1}/{cards.length}</span><button disabled={index>=cards.length-1} onClick={()=>setIndex(i=>i+1)}>下一页</button></div></>:output.kind==='知识卡片与学习笔记'?<><div className="actions"><button aria-pressed={noteTab==='卡片'} className={noteTab==='卡片'?'primary':''} onClick={()=>setNoteTab('卡片')}>知识卡片</button><button aria-pressed={noteTab==='笔记'} className={noteTab==='笔记'?'primary':''} onClick={()=>setNoteTab('笔记')}>学习笔记</button></div>{noteTab==='卡片'?<div className="studio-card-stack">{cards.map((c,i)=><div className="notice" key={i}><b>{c.heading}</b><p>{c.text}</p>{source(c)}</div>)}</div>:<><div className="note-full-content">{cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n')}</div>{savedNote?<p role="status" className="muted">已保存至学习笔记{onNote&&<button onClick={()=>onNote(savedNote.id)}>查看笔记</button>}</p>:<button className="primary" onClick={()=>{if(!artifactsFor(store,user).some(a=>a.id===item.id))return;const next=saveLearningNote(store,user,{title:(item.courseName||'个人学习')+' · 学习笔记',content:cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').slice(0,20000),courseId:item.courseId,material:item.materials.length===1?item.materials[0]:undefined,origin:'Studio',sourceArtifactId:item.id,sourceMaterials:item.materials,sourceVersions:item.sourceVersions,citationLabels:Object.fromEntries(item.materials.map(m=>[m,[...new Set(output.cards.filter(c=>c.source===m).map(c=>c.label))]]))});if(next===store){notify('笔记未保存，请检查来源授权');return}setStore(s=>saveLearningNote(s,user,{title:(item.courseName||'个人学习')+' · 学习笔记',content:cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').slice(0,20000),courseId:item.courseId,material:item.materials.length===1?item.materials[0]:undefined,origin:'Studio',sourceArtifactId:item.id,sourceMaterials:item.materials,sourceVersions:item.sourceVersions,citationLabels:Object.fromEntries(item.materials.map(m=>[m,[...new Set(output.cards.filter(c=>c.source===m).map(c=>c.label))]]))}));notify('已保存至学习笔记')}}>保存到学习笔记</button>}</>}</>:<div className={output.kind==='知识信息图'?'studio-infographic':'studio-card-stack'}>{cards.map((c,i)=><div className="notice" key={i}><b>{c.heading}</b><p>{c.text}</p>{source(c)}</div>)}</div>}
 {citation&&authorizedCourse&&canPreview(citation.source)&&<CourseDocumentPreview course={authorizedCourse} name={citation.source} initialLabel={citation.label} onClose={()=>setCitation(null)}/>}
 </div>
}
export function StudioTaskRunner({store,user,setStore}:Props){
 const latest=useRef(store);latest.current=store;
 const running=useRef(new Set<string>());
 useEffect(()=>{const tasks=studioTasksFor(store,user).filter(t=>['待生成','生成中'].includes(t.status));for(const task of tasks){
 if(running.current.has(task.id))continue;running.current.add(task.id);setStore(s=>startStudioTask(s,user,task.id));
 void(async()=>{try{const current=latest.current,c=current.courses.find(c=>c.id===task.courseId);if(!c)throw Error('课程不存在');const sources=await Promise.all(task.materials.map(async name=>{const asset=c.materialAssets?.[name];if(!asset||asset.id!==task.versions[name])throw Error('资料已变更：'+name);const d=await loadCourseFile(asset);return {name,assetId:asset.id,sections:d.sections}}));const output=deriveStudioOutput(task,sources);setStore(s=>completeStudioTask(s,user,task.id,output))}catch(e){setStore(s=>failStudioTask(s,user,task.id,e instanceof Error?e.message:'生成失败'))}finally{running.current.delete(task.id)}})()
 }},[store,user.id,setStore]);return null;
}
export function StudioTaskList({store,user,setStore,notify,courseId,onNote}:Props&{courseId?:number}){
 const tasks=studioTasksFor(store,user).filter(t=>courseId===undefined||t.courseId===courseId),[detail,setDetail]=useState<string|null>(null);
 const item=artifactsFor(store,user).find(a=>a.id===detail);
 return <><div className="studio-task-list">{tasks.map(t=><div className="studio-task-row" key={t.id}><div><b>{t.batchId.startsWith('demo-artifact-v1-')?'【演示】':''}{t.kind}</b><small>{t.courseName} · {t.materials.length}份来源 · {t.status}</small>{t.error&&<small className="studio-task-error">{t.error}</small>}</div>{t.status==='已完成'&&t.artifactId&&artifactsFor(store,user).some(a=>a.id===t.artifactId)&&<button onClick={()=>setDetail(t.artifactId!)}>查看</button>}{studioRetryAllowed(t)&&<button onClick={()=>setStore(s=>startStudioTask(s,user,t.id))}>重试</button>}</div>)}{!tasks.length&&<p className="muted studio-task-empty">暂无生成记录</p>}</div>{item?.studio&&<div className="overlay" onClick={()=>setDetail(null)}><div className="modal experiment-modal" role="dialog" aria-label="学习产物详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{item.title}</h2><button aria-label="关闭产物" onClick={()=>setDetail(null)}>×</button></div><StudioArtifactView onNote={onNote} item={item} store={store} user={user} setStore={setStore} notify={notify}/><div className="modal-actions"><ArtifactDownload item={item} store={store} user={user} notify={notify}/></div></div></div>}</>
}
export function StudioWorkbench({store,user,setStore,notify,course,sources,mode,onCourseQuiz,initialQuiz=false,onNote}:Props&{course:Course;sources:string[];mode:string;onCourseQuiz:()=>void;initialQuiz?:boolean}){
 const availableKinds=studioKinds.filter(k=>k!=='音频播客');
 const [draft,setDraft]=useState<StudioKind|null>(initialQuiz?'自测题':null);
 const dialog=useDialogKeyboard(!!draft,()=>setDraft(null));
 const selected=[...new Set(sources.filter(m=>course.materials.includes(m)))];
 const ready=selected.length>0&&selected.every(m=>!!course.materialAssets?.[m]);
 const published=studentQuestions(store,user,course.id).some(q=>!!q.material&&selected.includes(q.material));
 const generate=()=>{
  if(!draft||!ready)return;
  const input={courseId:course.id,kinds:[draft],materials:selected,mode,goal:'',difficulty:'基础' as const,batchId:crypto.randomUUID()};
  const next=createStudioTasks(store,user,input);
  if(next===store){notify('任务未创建，请检查授权与来源');return}
  setStore(s=>createStudioTasks(s,user,input));setDraft(null);notify('已提交生成任务');
 };
 return <><div className="wb-panel-heading"><h2>Studio 创作</h2></div>
 <div className="wb-studio-scroll">
 <p className="study-studio-intro">从所选课程原文整理学习资源。</p>
 <div className="wb-studio-actions">{availableKinds.map(k=><button type="button" className="studio" key={k} onClick={()=>setDraft(k)} disabled={!ready&&!(k==='自测题'&&published)}><span className="studio-icon" aria-hidden="true">{icons[k]}</span><span>{k}</span><span aria-hidden="true">›</span></button>)}</div>
 {!ready&&<p className="muted" role="status">请选择已上传原文的课程资料后生成。</p>}
 <div className="wb-generation-heading"><h3>生成记录</h3></div>
 <StudioTaskList onNote={onNote} store={store} user={user} setStore={setStore} notify={notify} courseId={course.id}/>
 </div>
 {draft&&<div className="overlay" onClick={()=>setDraft(null)}><div ref={dialog} className="modal study-generation-dialog" role="dialog" aria-modal="true" aria-label="生成学习资源" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>生成{draft}</h2><button aria-label="关闭生成" onClick={()=>setDraft(null)}>×</button></div>
 <p className="muted">{course.name} · {mode}</p>
 <div className="field">学习来源 · {selected.length} 份</div>
 <div className="studio-selected-sources">{selected.length?selected.map(m=><div key={m}>{m}</div>):<p>尚未选择资料</p>}</div>
 <p className="muted">根据所选原文整理，生成后可查看和下载。请核对原文内容。</p>
 {!ready&&<p role="status">所选资料缺少原文，请返回学习来源调整选择。</p>}
 <div className="modal-actions">{draft==='自测题'&&published&&<button onClick={()=>{setDraft(null);onCourseQuiz()}}>练习教师发布的自测题</button>}<button onClick={()=>setDraft(null)}>取消</button><button className="primary" disabled={!ready} onClick={generate}>生成</button></div>
 </div></div>}</>
}
