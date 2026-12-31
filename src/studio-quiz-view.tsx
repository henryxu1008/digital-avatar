import {responseParts as selectedAnswers} from '../shared/question-types.ts';
import {studioAnswered as isAnswered,studioCorrect as isCorrect} from './student-quiz-ai';
import {useState} from 'react';
import type {StudyResult} from './studio-study';
import type {ReactNode} from 'react';
import type {LearningArtifact} from './learning-artifacts';
type Question=NonNullable<NonNullable<LearningArtifact['studio']>['quiz']>[number];
const tidyEvidence=(text:string)=>text.replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g,'$1$2');
const readableExplanation=(text:string)=>/选项\s*0/.test(text)?text.replace(/选项\s*([0-3])/g,(_,index:string)=>String.fromCharCode(65+Number(index))+'项'):text;

export function StudioQuizView({questions,progress,revision=0,onSubmit,source,initialIndex,startRetry=false,onExit,preview=false}:{questions:Question[];progress:Record<number,string>;initialIndex?:number;startRetry?:boolean;revision?:number;onSubmit:(a:Record<number,string>,revision:number)=>Promise<StudyResult>;source:(q:Question)=>ReactNode;onExit?:()=>void;preview?:boolean}){
 const [answers,setAnswers]=useState<Record<number,string>>(startRetry?{}:progress),[index,setIndex]=useState(Math.max(0,Math.min(initialIndex??0,questions.length-1))),[retry,setRetry]=useState(startRetry),[previewSubmitted,setPreviewSubmitted]=useState(false);
 // Pin the revision when the first option is chosen. A focus refresh
 // while answering must not silently rebase a draft onto another device.
 const [base,setBase]=useState<number>(),[saving,setSaving]=useState(false);
 const submitted=preview?previewSubmitted:!retry&&base===undefined&&Object.keys(progress).length>0,active=preview?answers:submitted?progress:answers;
 const focused=startRetry&&initialIndex!==undefined&&initialIndex>=0&&initialIndex<questions.length;
 const visible=focused?[initialIndex!]:questions.map((_,i)=>i);
 const answered=visible.filter(i=>isAnswered(questions[i],active[i])).length;
 const correct=visible.filter(i=>isCorrect(questions[i],active[i])).length;
 const q=questions[index];
 if(!q)return <p role="status">暂无可作答题目。</p>;
 return <div className="studio-quiz-view">
  <div className="studio-quiz-overview">
   <div><span className="quiz-eyebrow">课程自测</span><strong>{submitted?'自测结果':'检验知识掌握情况'}</strong></div>
   <div className="quiz-stat"><b>{submitted?correct+'/'+visible.length:answered+'/'+visible.length}</b><small>{submitted?'答对题数':'已完成'}</small></div>
  </div>
  <div className="quiz-progress" role="progressbar" aria-label="答题进度" aria-valuemin={0} aria-valuemax={visible.length} aria-valuenow={answered}><i style={{width:answered/visible.length*100+'%'}}/></div>
  <nav className="quiz-number-nav" aria-label="题目导航">{visible.map(i=><button key={i} type="button" aria-current={index===i?'step':undefined} className={(index===i?'current ':'')+(isAnswered(questions[i],active[i])?'answered':'')} onClick={()=>setIndex(i)}>{i+1}</button>)}</nav>
  <section className="quiz-question-card">
   <div className="quiz-question-meta">{focused?'错题复练 · 原第 '+(index+1)+' 题':(q.type||'单选题')+' · 第 '+(index+1)+' / '+questions.length+' 题'}</div>
   <h3>{q.question}</h3>
   <div className="quiz-options" role={(q.type||'单选题')==='多选题'?'group':'radiogroup'} aria-label={'第 '+(index+1)+' 题'}>{q.options.map((v,i)=>{
    const multi=(q.type||'单选题')==='多选题',chosen=multi?selectedAnswers(active[index]||''):active[index]?[active[index]]:[],selected=chosen.includes(v),correctOption=submitted&&(multi?(q.correctAnswers||[]).includes(v):v===q.answer);
    return <label key={v} className={(selected?'selected ':'')+(correctOption?'correct ':'')+(submitted&&selected&&!correctOption?'incorrect':'')}>
     <input type={multi?'checkbox':'radio'} name={'studio-quiz-'+index} checked={selected} disabled={submitted||saving} onChange={()=>{setBase(v=>v??revision);setAnswers(a=>{const next=multi?(selected?chosen.filter(value=>value!==v):[...chosen,v]):[v];return {...a,[index]:multi?JSON.stringify(next):v}})}}/>
     <span className="quiz-option-letter">{String.fromCharCode(65+i)}</span><span>{v}</span>
    </label>;
   })}</div>
   {submitted&&<div className="quiz-explanation">
    <div className={'quiz-result '+(isCorrect(q,active[index])?'is-correct':'is-incorrect')}>
     <span>{isCorrect(q,active[index])?'✓':'!'}</span>
     <div><small>{isCorrect(q,active[index])?'作答结果':'正确答案'}</small><b>{isCorrect(q,active[index])?'回答正确':q.answer}</b></div>
    </div>
    <div className="quiz-explanation-copy"><small>解析</small><p>{readableExplanation(q.explanation||'请结合所列课程原文核对答案。')}</p></div>
    {q.evidence&&<div className="quiz-evidence"><small>原文依据</small><blockquote>{tidyEvidence(q.evidence)}</blockquote></div>}
    {source(q)}
   </div>}
   {!submitted&&<div className="quiz-source">{source(q)}</div>}
  </section>
  <div className="quiz-footer">{!focused&&<div><button type="button" disabled={index===0} onClick={()=>setIndex(i=>i-1)}>上一题</button><button type="button" disabled={index===questions.length-1} onClick={()=>setIndex(i=>i+1)}>下一题</button></div>}
   <div className="quiz-footer-actions">{submitted?<button type="button" onClick={()=>{setAnswers({});setBase(undefined);setRetry(true);setPreviewSubmitted(false);setIndex(focused?initialIndex!:0)}}>重新练习</button>:
    <button type="button" className="primary" disabled={saving||answered!==visible.length} onClick={async()=>{
     const result=focused?{[initialIndex!]:answers[initialIndex!]}:answers;
     if(preview){setPreviewSubmitted(true);return}
     setSaving(true);
     try{if(await onSubmit(result,base??revision)!=='failed'){setRetry(false);setBase(undefined)}}
     finally{setSaving(false)}
    }}>{preview?'查看预览结果':'提交自测'}</button>}{onExit&&<button type="button" onClick={onExit}>结束自测</button>}</div>
  </div>
 </div>;
}
