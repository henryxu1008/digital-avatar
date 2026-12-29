import {useMemo,useState} from 'react';
import {useArtifactBody} from './artifact-reader';
import type {LearningArtifact} from './learning-artifacts';
import type {Store,User} from './identity';
import {translate} from './i18n';
import type {StudioTask,StudioOutput} from './studio-tasks';
import {isOutlineKind} from './studio-outline';
import {batchSize,savedCount} from './studio-batch-state';
import type {StudioQuestion,StudioCard,StudioReview} from '../shared/studio-batch.mjs';
import {screenStudioBatch,screenStudioDocument,type StudioCheck,type StudioIssue,type StudioDocumentIssue} from '../shared/studio-quality.mjs';
import './studio-run-history.css';

const labels={
 queued:'任务已登记',started:'开始处理',dispatched:'请求已发出',recovered:'已找回原回执',
 saved:'结果已保存',deferred:'等待账户可用',failed:'生成中断',completed:'全部保存'
};
const modes={queue:'后台生成',gateway:'平台网关',local:'本地模型'};
const findings:Record<Exclude<StudioReview,'pass'>,string>={
 ambiguous:'独立复核发现可能有多个合理选项',
 disagreement:'独立作答与给定答案不一致',
 unsupported:'独立复核发现原文可能无法支持结论',
 missing:'独立复核发现作答条件可能不足',
 misaligned:'独立复核发现问题和答案可能不匹配',
 unavailable:'独立复核未完成，请人工检查'
};
type Issue=StudioIssue|StudioDocumentIssue;
type Check=Omit<StudioCheck,'issues'>&{issues:Issue[];review?:StudioReview;heading?:string};
const flagged=(c:Check)=>c.issues.length>0||!!c.review&&c.review!=='pass';
const reasons:Record<Issue,string>={
 'equivalent-options':'有选项规范化后相同',
 'ambiguous-value':'多个选项在原文中都有依据，检查题干指的是哪个对象',
 'missing-total':'计算数量所需的总数可能缺失',
 'case-scope':'多份资料使用了相同的对象名，检查题干是否说明案例',
 'option-category':'检查四个选项是否属于同一类别',
 'missing-condition':'检查是否保留了原文的适用条件',
 'overstatement':'检查是否把可能性写成了必然结论',
 'topic-overlap':'两项可能考查相同的知识点',
 'practice-missing-question':'练习可能缺少题干，请确认要回答什么问题。',
 'practice-missing-check':'练习可能缺少参考答案或核对提示。',
 'identifier-evidence-mismatch':'方法名或关键词可能来自其他主题，请核对当前引文。'
};
// Project only from the authorized artifact. Older runs gain the current
// checks without rewriting a receipt, answer, or local progress.
function qualityFor(output:StudioOutput|undefined,size:number){
 if(!output||!Array.isArray(output.cards)||!['自测题','记忆闪卡'].includes(output.kind))return;
 const items=output.kind==='自测题'?output.quiz:output.cards;
 if(!Array.isArray(items)||!items.length||items.length!==size||size>20||
  !items.every((i):i is StudioQuestion|StudioCard=>!!i&&typeof i.evidence==='string'&&!!i.evidence.trim()&&(
   'question' in i?typeof i.question==='string'&&typeof i.answer==='string'&&Array.isArray(i.options)&&i.options.every(o=>typeof o==='string'):
    typeof i.heading==='string'&&typeof i.text==='string')))return;
 const sources=output.kind==='自测题'?output.cards.filter(c=>typeof c?.text==='string').map(c=>({material:c.source,text:c.text})):[];
 return screenStudioBatch(items,sources).map((check,i):Check=>{
  const item=items[i],review='review' in item?item.review:undefined;
  if(typeof review!=='string'||review!=='pass'&&!Object.hasOwn(findings,review))return check;
  return {...check,review:review as StudioReview};
 });
}
export function StudioDocumentHints({output}:{output:StudioOutput}){
 const {kind,outline,nodes,slides,cards}=output;
 if(!isOutlineKind(kind)||!Array.isArray(outline)||!outline.length||!Array.isArray(cards))return null;
 const map=kind==='思维导图',rows=map?nodes:slides;
 if(!Array.isArray(rows)||!rows.length||rows.length!==cards.length||rows.length>(map?16:18)||
    rows.some((row,i)=>!row?.heading||!cards[i]?.evidence))return null;
 // A document is billed as one step, but review counts distinct slides or nodes.
 const checks:Check[]=rows.map(row=>({issues:[],heading:row.heading}));
 for(const {issue,index} of screenStudioDocument({kind,outline,nodes,slides}))checks[index].issues.push(issue);
 return <QualityHints checks={checks} unit={map?'导图节点':'幻灯片'}/>;
}
function QualityHints({checks,unit}:{checks:Check[];unit?:'导图节点'|'幻灯片'}){
 const found=checks.flatMap((c,i)=>flagged(c)?[{...c,step:i+1}]:[]);
 const reviewed=checks.filter(c=>c.review&&c.review!=='unavailable').length;
 return <div className="studio-quality">
  <div className="studio-quality-heading"><strong>{translate('教学质量初筛')}</strong>
   {found.length?<span>{translate('建议复核')} {found.length}/{checks.length}</span>:
    <span>{translate('未检出常见问题')}</span>}</div>
  {checks.some(c=>c.review)&&<p className="studio-review-count">{translate('独立语义复核')} · GPT-5.4 · {reviewed}/{checks.length}</p>}
  {found.map(c=><p className="studio-quality-item" key={c.step}>
   <strong>{unit?translate(unit)+' ':'#'}{c.step}{Number.isSafeInteger(c.relatedStep)&&' ↔ #'+c.relatedStep}</strong>
   <span>{c.heading&&<>{c.heading} · </>}{[...(c.review&&c.review!=='pass'?[translate(findings[c.review])]:[]),
    ...c.issues.map(v=>translate(reasons[v]))].join(' / ')}</span></p>)}
  <p>{unit?translate('自动检查无法判断内容是否准确，使用前请对照引文复核。'):
   translate('自动检查可能漏掉多解或歧义，使用前请对照原文复核。')}</p>
 </div>;
}
export function ArtifactReadStatus({error,loading,retry}:{error:string;loading:boolean;retry?:()=>void}){
 if(error)return <p role="alert">{error} {retry&&<button type="button" onClick={retry}>重试</button>}</p>;
 return loading?<p className="muted" role="status">加载中…</p>:null;
}

export function StudioRunHistory({store,user,task,artifact}:{store:Store;user:User;task:StudioTask;artifact?:LearningArtifact}){
 const [expanded,setExpanded]=useState(false);
 const run=Array.isArray(task.run?.events)&&task.run.events.length?task.run:undefined;
 const size=batchSize(task),document=isOutlineKind(task.kind);
 // Direct v2 documents have no progress log. Both routes read the authorized
 // artifact only when the user expands this task.
 const linked=task.status==='已完成'&&task.artifactId===artifact?.id&&artifact?.taskId===task.id;
 const reviewDocument=linked&&document&&task.templateVersion===2;
 const inspect=expanded&&linked&&(reviewDocument||run&&(task.kind==='自测题'||task.kind==='记忆闪卡'));
 const body=useArtifactBody(store,user,inspect?artifact:undefined);
 const output=body.item?.studio?.kind===task.kind?body.item.studio:undefined;
 const checks=useMemo(()=>qualityFor(output,size),[output,size]);
 if(!run&&!reviewDocument)return null;
 const events=(run?.events??[]).filter(e=>e&&Object.hasOwn(labels,e.type)&&Number.isSafeInteger(e.at)&&Math.abs(e.at)<=8640000000000000).reverse();
 const latest=events[0],saved=savedCount(task);
 return <>
 {run?.backend==='queue'&&task.status==='生成中'&&latest&&<div className="studio-live-progress" role="status">
  <progress value={saved} max={size} aria-label={translate('生成进度')}/>
  <span>{translate(labels[latest.type])}{document&&' · '+saved+'/'+size}</span>
 </div>}
 <details className="studio-run-history" onToggle={e=>setExpanded(e.currentTarget.open)}>
  <summary>{run&&translate('生成进度记录')}{reviewDocument&&<>{run&&' · '}{translate('教学质量初筛')}</>}
   {checks?.some(flagged)&&<span> · {translate('建议复核')}</span>}</summary>
  {run&&<div className="studio-run-context">{translate(modes[run.backend])}{run.model&&' · '+run.model}{document&&' · '+saved+'/'+size}</div>}
  {expanded&&<ArtifactReadStatus {...body}/>}
  {checks&&<QualityHints checks={checks}/>}
  {reviewDocument&&output&&<StudioDocumentHints output={output}/>}
  {run&&<ol reversed>{events.map((event,i)=><li key={i} data-event={event.type}>
   <time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleTimeString([],{
    hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false
   })}</time>
   <span>{translate(labels[event.type])}</span>
   {!document&&event.step>0&&<span>{event.step}/{size}</span>}
  </li>)}</ol>}
  {run?.backend==='queue'&&task.status==='生成中'&&<p>{run.queued?
   translate('后台任务可在页面关闭后继续。重新打开时会核对原任务。'):translate('正在核对后台任务，请暂时保留此页面。')}</p>}
  {run?.pending&&run.backend==='gateway'&&<p>重试时会先查询回执，已有结果不会再次生成。</p>}
  {run?.pending&&run.backend==='local'&&<p>本地模型没有平台回执，重试将重新生成当前一项。</p>}
 </details></>;
}
