import {useState,useRef,useEffect,useMemo} from 'react';
import {useRead} from './artifact-reader';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Course,Store,User} from './identity';
import type {GrsaiResult} from './grsai-client';
import type {StudentAICandidate} from './student-ai-qa';
import {avatarBlocked} from './avatar-moderation';
import {activeCourseAvatar} from './course-avatar-link';
import {personalitySnapshot} from './avatar-personality';
import {mountedKnowledge} from './personal-avatar';
import {knowledgeEntryAllowed,courseKnowledgeSourceAllowed,knowledgeSegments} from './personal-knowledge';
import {officialKnowledgeMatch} from './official-knowledge';
import {skillsFor} from './student-skills';
import {isInstructionSkill} from './grsai-skill-text';
import {searchCourseFiles} from './course-assistant-retrieval';
import {teachingQuote} from './teaching-intelligence';
import {courseAvatarSkillInstructions,studentAICandidates,studentAIMessages,parseStudentAIResult,courseReceiptPoints} from './student-ai-qa';
import {readCourseKnowledge} from './course-knowledge-reader';
import {requireCurrentResourceRead} from './resource-reader';
import {loadStudentAIConfig,requestStudentAI,selectedStudentModel} from './student-ai-client';
import {modelPointRates} from './model-point-pricing';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {courseIds} from './identity';
import {ModelTestResponse} from './model-test-response';
import './course-avatar-dialog.css';

function testTerms(query:string){return [...new Set((query.toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]{2,}/g)||[]).flatMap(word=>/[\u3400-\u9fff]/.test(word)?Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2)):[word]))]}

export type CourseAvatarPreviewUsage={id:string;courseId:number;ownerId:string;avatarId:number;question:string;candidates:StudentAICandidate[];modelId:number;modelFingerprint:string;result:GrsaiResult;knowledgeRead?:Store};
export function CourseAvatarDialog({store,user,courses,initial,onClose,onLink,onPreviewUsage}:{store:Store;user:User;courses:Course[];initial:number;onClose:()=>void;onLink:(changes:{courseId:number;avatarId:number|null}[],defaultAvatarId?:number)=>boolean;onPreviewUsage:(input:CourseAvatarPreviewUsage)=>boolean}){
 const course=courses.find(c=>c.id===initial);
 const avatars=(store.personal[user.id]?.avatars||[]).filter(a=>!avatarBlocked(store,user.id,a.id));
 const savedDefault=store.personal[user.id]?.defaultCourseAvatarId;
 const initialChoice=avatars.some(a=>a.id===savedDefault)?savedDefault:course?.courseAvatar?.ownerId===user.id?course.courseAvatar.avatarId:undefined;
 const [choice,setChoice]=useState<number|undefined>(initialChoice);
 const [selected,setSelected]=useState<number[]>(()=>initialChoice===undefined?[]:courses.filter(c=>c.courseAvatar?.ownerId===user.id&&c.courseAvatar.avatarId===initialChoice).map(c=>c.id));
 const [error,setError]=useState('');
 const [testQuestion,setTestQuestion]=useState('');
 const [testRan,setTestRan]=useState(false);
 const [liveBusy,setLiveBusy]=useState(false),[liveError,setLiveError]=useState(''),[liveAnswer,setLiveAnswer]=useState<{answer:string;citations:string[];candidates:StudentAICandidate[];points:number;model:string}|undefined>();
 const liveAbort=useRef<AbortController|null>(null);
 const latestStore=useRef(store),previewUsageRef=useRef(onPreviewUsage);latestStore.current=store;previewUsageRef.current=onPreviewUsage;
 const ref=useDialogKeyboard(true,onClose);
 const chosen=avatars.find(a=>a.id===choice);
 const selectedCourse=courses.find(c=>c.id===initial);
 const knowledge=chosen?mountedKnowledge(store,user,chosen.id):[];
 const usableEntries=knowledge.flatMap(base=>base.entries.filter(entry=>entry.enabled&&(entry.targetAvatarId===undefined||entry.targetAvatarId===chosen?.id)&&courseKnowledgeSourceAllowed(store,user,entry,initial)&&knowledgeEntryAllowed(store,user,base.id,entry.id)).map(entry=>({base,entry})));
 const publicOfficial=chosen?(store.officialKnowledge||[]).filter(base=>chosen.officialKnowledgeIds?.includes(base.id)&&base.enabled&&base.visibility==='公开使用'):[];
 const usableOfficialEntries=publicOfficial.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>({base,entry})));
 const avatarSkills=chosen?skillsFor(store,user).filter(skill=>skill.enabled&&skill.avatarIds.includes(chosen.id)):[];
 const promptSkills=avatarSkills.filter(isInstructionSkill);
 const avatar=chosen;
 const linked=activeCourseAvatar(store,initial),canLiveTest=!!chosen&&linked?.ownerId===user.id&&linked.avatarId===chosen.id&&choice===chosen.id;
 const previewRequest=useMemo(()=>testRan&&testQuestion.trim()&&avatar?async(signal:AbortSignal)=>{
  const prepared=await readCourseKnowledge(store,user,initial,testQuestion,signal,avatar.id);
  const entries=mountedKnowledge(prepared,user,avatar.id).flatMap(base=>base.entries.filter(entry=>entry.enabled&&
    (entry.targetAvatarId===undefined||entry.targetAvatarId===avatar.id)&&courseKnowledgeSourceAllowed(prepared,user,entry,initial))
    .flatMap(entry=>knowledgeSegments(entry).filter(section=>section.text.trim()).map(section=>({name:base.name+' · '+entry.title+' · '+section.label,text:section.text}))));
  return [...entries.filter(hit=>testTerms(testQuestion).some(term=>hit.name.toLowerCase().includes(term)||hit.text.toLowerCase().includes(term))).slice(0,5),
   ...officialKnowledgeMatch(prepared,avatar.officialKnowledgeIds||[],testQuestion).map(hit=>({name:(prepared.officialKnowledge||[]).find(base=>base.id===hit.baseId)?.name+' · '+hit.label,text:hit.text})).slice(0,3)]
 }:undefined,[store,user.id,initial,testRan,testQuestion,avatar?.id]);
 const preview=useRead(previewRequest),previewHits=preview.data??[];
  const changes:{courseId:number;avatarId:number|null}[]=choice===undefined||!chosen?[]:courses.flatMap<{courseId:number;avatarId:number|null}>(c=>{const current=c.courseAvatar,matches=current?.ownerId===user.id&&current.avatarId===choice;
   if(selected.includes(c.id))return matches&&current?.personality.version===personalitySnapshot(chosen).version?[]:[{courseId:c.id,avatarId:choice as number}];
   return matches?[{courseId:c.id,avatarId:null}]:[];
 });
 const unchanged=!changes.length&&choice===savedDefault;
 const all=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(all.current)all.current.indeterminate=selected.length>0&&selected.length<courses.length},[selected,courses.length]);
 useEffect(()=>()=>liveAbort.current?.abort(),[]);
 const toggle=(id:number,checked:boolean)=>{setSelected(old=>checked?[...new Set([...old,id])]:old.filter(x=>x!==id));setError('')};
 const save=()=>{if(unchanged)return;if(onLink(changes,choice))onClose();else setError('默认分身或班级关联未保存，请检查课程权限和分身状态。')};
 const runLiveTest=async()=>{
  const q=testQuestion.trim(),target=courses.find(c=>c.id===initial),active=activeCourseAvatar(store,initial),avatarAtStart=chosen;
  if(!q||!target||!avatarAtStart||active?.ownerId!==user.id||active.avatarId!==avatarAtStart.id||liveBusy)return;
  const controller=new AbortController();liveAbort.current=controller;setLiveBusy(true);setLiveError('');setLiveAnswer(undefined);
  try{
   const shared=await loadStudentAIConfig(store,user,'课堂答疑',target.id,controller.signal);
   const model=selectedStudentModel(store,user,'课堂答疑',target.id,shared),rates=model&&modelPointRates(store,model.id);
   if(!model||!rates)throw Error('当前课程没有可用的答疑模型或计费费率。');
   const {files,hits}=await searchCourseFiles(store,user,target.id,target.materials,q,{
    context:{maxChars:6000,maxHits:8,excerptChars:700,maxPerSection:2},check:()=>controller.signal.throwIfAborted()
   });
   if(target.materials.length&&!files.length)throw Error('课程资料暂时无法读取，无法进行端到端试问。');
   const currentLink=activeCourseAvatar(store,target.id);if(currentLink?.ownerId!==user.id||currentLink.avatarId!==avatarAtStart.id)throw Error('试问期间课程分身关联发生变化，请重新打开弹窗。');
   const knowledgeRead=await readCourseKnowledge(store,user,target.id,q,controller.signal);
   if(controller.signal.aborted||latestStore.current!==store)throw Error('课程数据已经变化，请重新试问。');
   const candidates=studentAICandidates(knowledgeRead,user,target.id,q,hits,currentLink),skillInstructions=courseAvatarSkillInstructions(knowledgeRead,target.id,currentLink,q);
   const messages=studentAIMessages(q,'课堂答疑',candidates,currentLink.personality,target.name,[],[],currentLink.name,skillInstructions),estimate=teachingQuote(messages,rates);
   if(!window.confirm(`将使用当前课程模型 ${model.name} 试问，按实际用量计费；预计 ${estimate.toFixed(4)} 积分。回答不会保存到课程对话。继续吗？`))return;
   const {result,id,complete}=await requestStudentAI(model,messages,controller.signal,{courseId:target.id,authorizedCourseIds:courseIds(store,user),userId:user.id,shared,beforeDispatch:()=>requireCurrentResourceRead(store,user)});
   if(controller.signal.aborted)return;
   const parsed=parseStudentAIResult(result.text,candidates);if(!parsed)throw Error('模型返回格式无效，未能安全展示试问结果。');
   const finalStore=latestStore.current,nextLink=activeCourseAvatar(finalStore,target.id);if(nextLink?.ownerId!==user.id||nextLink.avatarId!==avatarAtStart.id)throw Error('试问期间课程分身关联发生变化，结果未记录，请核对用量。');
   const finalRead=await readCourseKnowledge(finalStore,user,target.id,q,controller.signal);
   if(controller.signal.aborted||latestStore.current!==finalStore||JSON.stringify(studentAICandidates(finalRead,user,target.id,q,hits,nextLink))!==JSON.stringify(candidates)||
    JSON.stringify(courseAvatarSkillInstructions(finalRead,target.id,nextLink,q))!==JSON.stringify(skillInstructions))throw Error('试问期间知识资料或权限已变化，请核对用量后重新试问。');
   const points=courseReceiptPoints(rates,result,remoteAccountCredits);
   if(points===undefined)throw Error('课程分身试问用量未能记录，请核对积分用量');
   const recorded=previewUsageRef.current({id,courseId:target.id,ownerId:user.id,avatarId:avatarAtStart.id,question:q,candidates,modelId:model.id,modelFingerprint:JSON.stringify(model),result,knowledgeRead:finalRead});
   setLiveAnswer({answer:parsed.answer,citations:parsed.citations,candidates,points,model:result.model});
   if(!recorded)setLiveError('模型已返回回答，但本地试问用量未能记账；请先核对积分用量，重复试问将沿用同一请求编号。');else complete();
  }catch(error){if(!controller.signal.aborted)setLiveError(error instanceof Error?error.message:'试问失败，请稍后重试。')}
  finally{if(liveAbort.current===controller)liveAbort.current=null;setLiveBusy(false);if(remoteAccountCredits)creditsChanged()}
 };
 return <div className="overlay" onClick={onClose}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="关联课程分身" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>关联课程分身</h2><button type="button" aria-label="关闭" onClick={onClose}>×</button></div>
  <p className="muted">选择班级并保存后，课程分身立即参与这些班级的课程答疑。未选班级保持原状；无需发布到资源广场。</p>
  <fieldset className="course-avatar-classes"><legend>授课班级（可选）</legend>
   {courses.length>1&&<label className="course-avatar-select-all"><input ref={all} type="checkbox" checked={selected.length===courses.length} onChange={e=>setSelected(e.target.checked?courses.map(c=>c.id):[])}/>全选 <small>已选 {selected.length} / {courses.length}</small></label>}
   <div className="course-avatar-class-list">{courses.map(c=><label key={c.id} className={selected.includes(c.id)?'selected':''}>
    <input type="checkbox" checked={selected.includes(c.id)} onChange={e=>toggle(c.id,e.target.checked)}/>
    <span>{store.classes.find(b=>b.id===c.classId)?.name||c.classId}</span>
    <small>{activeCourseAvatar(store,c.id)?.name||'未关联'}</small>
   </label>)}</div>
  </fieldset>
  <label className="field">默认教师分身<select value={choice===undefined?'':choice} onChange={e=>{liveAbort.current?.abort();setLiveAnswer(undefined);setLiveError('');const next=e.target.value?Number(e.target.value):undefined;setChoice(next);setSelected(next===undefined?[]:courses.filter(c=>c.courseAvatar?.ownerId===user.id&&c.courseAvatar.avatarId===next).map(c=>c.id));setTestRan(false)}}>
   <option value="">请选择教师分身</option>{avatars.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
  </select></label>
  <p className="muted" role="status">{choice!==undefined&&choice===savedDefault&&!changes.length?'当前分身已经保存为默认分身，无需重复保存。班级关联仍是可选项，勾选班级后才会在对应班级的 AI 学习工作台启用。':'选择分身后可单独保存为默认分身，不必勾选班级。勾选班级是另一项设置，用于控制该班级的 AI 学习工作台是否启用分身。'}</p>
  {!avatars.length&&<p className="muted">暂无可用分身，请先在「我的分身」创建。</p>}
  {choice!==undefined&&chosen&&<>
   <details className="course-avatar-advanced">
    <summary>高级检查 <small>{knowledge.length} 个知识库 · {promptSkills.length} 项指令技能 · 检索预览与模型试问</small></summary>
   <section className="course-avatar-runtime" aria-label="关联后课程会话能力预览">
    <h3>关联后可用能力</h3>
    <p className="muted">按「{selectedCourse?.name||'当前课程'}」核对。保存关联后，已挂载、启用且权限有效的内容才会进入课程会话。</p>
    <div className="course-avatar-runtime-grid">
     <div><strong>个人知识库</strong><span>{usableEntries.length} 条可用资料 · {knowledge.length} 个挂载库</span>{knowledge.length>0&&<small>{knowledge.map(base=>base.name).join('、')}</small>}</div>
     <div><strong>公开官方知识库</strong><span>{usableOfficialEntries.length} 条可用资料 · {publicOfficial.length} 个挂载库</span>{publicOfficial.length>0&&<small>{publicOfficial.map(base=>base.name).join('、')}</small>}</div>
     <div><strong>会话指令技能</strong><span>{promptSkills.length} 项已启用</span>{promptSkills.length>0&&<small>{promptSkills.map(skill=>skill.name).join('、')}</small>}</div>
    </div>
    {chosen.officialKnowledgeIds?.some(id=>{const base=store.officialKnowledge?.find(item=>item.id===id);return !!base&&base.visibility!=='公开使用'})&&<p className="muted">内部官方知识库不会传给学生端；只有公开且启用的官方知识内容可用于课程会话。</p>}
    <div className="course-avatar-preview"><label className="field">检索预览（不调用模型、不扣积分）<input value={testQuestion} maxLength={300} placeholder="输入一个课程问题，查看会命中的挂载知识" onChange={event=>{liveAbort.current?.abort();setTestQuestion(event.target.value);setTestRan(false);setLiveAnswer(undefined);setLiveError('')}}/></label><button type="button" disabled={!testQuestion.trim()} onClick={()=>setTestRan(true)}>检查命中内容</button>
     {testRan&&<div className="course-avatar-preview-results" aria-live="polite">{preview.loading?<p className="muted">正在读取资料正文…</p>:preview.error?<p role="alert">{preview.error}</p>:previewHits.length?previewHits.map((hit,index)=><article key={index}><strong>{hit.name}</strong><p>{hit.text.slice(0,600)}</p></article>):<p className="muted">没有检索到已挂载知识。课程会话仍可使用所选课程资料和已发布问答。</p>}</div>}
    </div>
    <div className="course-avatar-live-test"><div><strong>实际模型试问</strong><p className="muted">使用当前课程模型，按实际用量计费；回答仅供教师检查，不写入课程聊天。</p></div><button type="button" className="primary" disabled={!canLiveTest||!testQuestion.trim()||liveBusy} onClick={()=>void runLiveTest()}>{liveBusy?'正在试问…':'试问分身'}</button></div>
    {!canLiveTest&&<small className="muted">请先保存该分身与当前课程的关联，再进行实际试问。</small>}
    {liveError&&<p className="course-avatar-live-error" role="alert">{liveError}</p>}
    {liveAnswer&&<article className="course-avatar-live-answer"><div className="course-avatar-live-answer-head"><strong>分身回答</strong><small>{liveAnswer.model} · 本次 {liveAnswer.points.toFixed(4)} 积分</small></div><div className="course-avatar-live-answer-text"><ModelTestResponse text={liveAnswer.answer}/></div>{liveAnswer.citations.length>0&&<div className="course-avatar-live-citations"><strong>引用来源</strong>{liveAnswer.citations.map(key=>{const source=liveAnswer.candidates.find(candidate=>candidate.key===key)?.source;if(!source)return null;const title=source.kind==='qa'?'课程问答库 · '+source.question:source.kind==='document'?source.hit.material+' · '+source.hit.label:'课程分身知识库 · '+source.baseName+' · '+source.title+' · '+source.section;const text=source.kind==='qa'?source.answer:source.kind==='document'?source.hit.excerpt:source.text;return <details key={key}><summary>{title}</summary><p>{text}</p></details>})}</div>}</article>}
   </section>
   </details>
  </>}
  {error&&<p role="alert">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={unchanged||choice!==undefined&&!chosen} onClick={save}>{unchanged&&choice!==undefined&&choice===savedDefault?'默认分身已保存':changes.length?'保存关联':choice===undefined&&savedDefault!==undefined?'清除默认分身':'保存默认分身'}</button></div>
 </div></div>;
}
