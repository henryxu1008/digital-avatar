import {useState,useEffect,useMemo} from 'react';
import {publicationServerMode,loadPublications} from './community-publication-client';
import type {CommunityWork} from './community';
import {guestPublicWorks} from './community';
import {studioOutputFromPublication} from './learning-artifacts';
import {isOutlineKind,outlineText} from './studio-outline';
import {StudioMap} from './studio-map';
import type {Store} from './identity';
import {ProfilePhoto} from './profile-photo-field';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './community.css';
import './visitor-public-works.css';

function WorkIcon(){
 return <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5h11l6 6v16H9a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z"/><path d="M20 5v7h6M11 17h10m-10 5h7"/></svg>;
}
// Older public snapshots may still contain quotations. Render only the
// published fields and never fall back to the serialized map or deck.
function publishedOutline(work:CommunityWork){
 const output=studioOutputFromPublication(work.content);
 if(output&&isOutlineKind(output.kind))return output;
 if(work.kind&&isOutlineKind(work.kind)&&(!work.content||work.content.trimStart().startsWith('STUDIO_ARTIFACT_')))return null;
}

function PublicWorkBody({work}:{work:CommunityWork}){
 const output=useMemo(()=>publishedOutline(work),[work.kind,work.content]);
 if(output===null)return <p>作品内容格式无效，暂时无法展示。</p>;
 if(output?.kind==='思维导图')return <StudioMap key={work.id+':'+work.updatedAt} output={output} title={work.title}
  source={card=><small className="studio-citation">来源：{card.source} · {card.label}</small>}
  evidenceAllowed={()=>false} notify={()=>{}}/>;
 return <pre className="community-detail-prose">{output?outlineText(output):work.content}</pre>;
}

function workSummary(work:CommunityWork){
 const description=work.description.trim();if(description&&description!==work.title.trim())return description;
 const output=publishedOutline(work);
 if(output===null)return '作品内容格式无效，暂时无法展示。';
 if(output)return output.cards[0].heading+' · '+output.cards[0].text;
 const question=work.content.match(/^第\s*\d+\s*题\s*\r?\n([\s\S]*?)(?=\r?\n[A-Z]\.\s)/m)?.[1]?.trim();
 if(question)return question;
 return work.content.split(/\r?\n/).map(line=>line.trim()).find(line=>line&&!/^第\s*\d+\s*题\s*$|^来源：|^答案：|^解析：|^[A-Z]\.\s*/.test(line))||'打开作品，查看完整内容与资料出处。';
}
const shortDate=(value:string)=>new Date(value).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
type PublishedQuizItem={number:number;question:string;options:{label:string;text:string;correct:boolean}[];answer:string;explanation:string;source:string};
function publishedQuizItems(content:string):PublishedQuizItem[]|undefined{
 const blocks=content.trim().split(/(?=^第\s*\d+\s*题\s*$)/m).filter(block=>/^第\s*\d+\s*题\s*$/m.test(block));
 if(!blocks.length)return;
 const items=blocks.map(block=>{
  const lines=block.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),head=lines[0]?.match(/^第\s*(\d+)\s*题\s*$/),firstOption=lines.findIndex(line=>/^[A-Z]\.\s*/.test(line));
  if(!head||firstOption<0)return;
  const answer=lines.find(line=>line.startsWith('答案：'))?.slice(3).trim()||'',explanation=lines.find(line=>line.startsWith('解析：'))?.slice(3).trim()||'',source=lines.find(line=>line.startsWith('来源：'))?.slice(3).trim()||'';
  return {number:Number(head[1]),question:lines.slice(1,firstOption).join(' '),options:lines.slice(firstOption).filter(line=>/^[A-Z]\.\s*/.test(line)).map(line=>{const match=line.match(/^([A-Z])\.\s*(.*)$/)!;const correct=match[2].endsWith('（正确答案）');return {label:match[1],text:correct?match[2].slice(0,-6):match[2],correct:correct||!!answer&&answer===match[2]}}),answer,explanation,source};
 }).filter((item):item is PublishedQuizItem=>!!item&&!!item.question&&item.options.length>0);
 return items.length?items:undefined;
}

export function VisitorPublicWorks({store,selected,onSelect,onBack,onBrowse}:{store:Store;selected:string;onSelect:(id:string)=>void;onBack:()=>void;onBrowse:()=>void}){
 const [query,setQuery]=useState('');
 const [published,setPublished]=useState<CommunityWork[]>([]),[state,setState]=useState<'loading'|'ready'|'error'>('loading'),[retry,setRetry]=useState(0);
 const workDialog=useDialogKeyboard(!!selected&&(!publicationServerMode||state==='ready'),onBack);
 useEffect(()=>{
  if(!publicationServerMode)return;
  let active=true;setState('loading');
  loadPublications('public').then(rows=>{if(active){setPublished(rows);setState('ready')}}).catch(()=>{if(active){setPublished([]);setState('error')}});
  return ()=>{active=false};
 },[retry]);
 const works=guestPublicWorks(publicationServerMode?{...store,communityWorks:published}:store);
 if(publicationServerMode&&state!=='ready')return <section className="public-work-empty" role="status"><h2>{state==='loading'?'正在加载公开作品':'公开作品暂不可用'}</h2>{state==='error'&&<button onClick={()=>setRetry(n=>n+1)}>重试</button>}</section>;
 const work=works.find(w=>w.id===selected);
 const workQuiz=work?publishedQuizItems(work.content):undefined;
 const workAuthor=work?store.users.find(u=>u.id===work.ownerId):undefined;
 const workCourse=work?store.courses.find(c=>c.id===work.courseId):undefined;
 const rows=works.filter(w=>(w.title+' '+w.description).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="public-works-page">
  <div className="public-works-heading"><div><h1>公开作品</h1><p>浏览经作者授权并审核公开的学习作品。</p></div><span className="public-works-count">共 {rows.length} 项</span></div>
  <section className="public-works-panel">
   <div className="public-works-toolbar"><h2>作品列表</h2><label className="public-work-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><input aria-label="搜索作品" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索标题或简介"/></label></div>
   {rows.length?<div className="public-work-grid">{rows.map(w=>{const author=store.users.find(u=>u.id===w.ownerId),course=store.courses.find(c=>c.id===w.courseId);return <article className="public-work-card" key={w.id}>
    <div className="public-work-cover"><span className="public-work-cover-mark"><WorkIcon/></span><div className="public-work-cover-copy"><small>学习作品</small><b>{course?.name||'公开作品'}</b></div><span className="public-work-kind">{w.kind||'学习作品'}</span></div>
    <div className="public-work-card-body"><h3>{w.title}</h3><p>{workSummary(w)}</p></div>
    <div className="public-work-card-footer"><div className="public-work-author"><ProfilePhoto className="public-work-author-avatar" photo={author?.profilePhoto} name={author?.name||'作者'}/><span><b>{author?.name||'公开作者'}</b><small>{shortDate(w.updatedAt)} 发布</small></span></div><button onClick={()=>onSelect(w.id)}>查看作品 <span aria-hidden="true">↗</span></button></div>
   </article>})}</div>:<div className="public-work-empty"><span className="public-work-icon"><WorkIcon/></span><h3>{query.trim()?'没有匹配的作品':'暂无公开作品'}</h3><p>{query.trim()?'试试其他关键词，或清除搜索。':'作者授权并审核通过的作品将在这里展示。'}</p>
    {query.trim()?<button onClick={()=>setQuery('')}>清除搜索</button>:<button onClick={onBrowse}>浏览资源广场</button>}</div>}
  </section>
  {selected&&<div className="overlay public-work-detail-overlay" onClick={onBack}><div ref={workDialog} className="modal community-modal community-detail-modal public-work-detail-modal" role="dialog" aria-modal="true" aria-labelledby="public-work-detail-title" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><div><span className="community-modal-eyebrow">作品详情</span><h2 id="public-work-detail-title">{work?.title||'作品暂不可访问'}</h2></div><button type="button" className="community-detail-close" aria-label="关闭作品详情" onClick={onBack}>×</button></div>
   {work?<>
    <div className="community-detail-byline"><span className="community-detail-status status-已公开">已公开</span><span><ProfilePhoto className="community-owner-avatar" photo={workAuthor?.profilePhoto} name={workAuthor?.name||'作者'}/>{workAuthor?.name||'公开作者'}</span><span>{workCourse?.name||'个人作品'}</span><time>{shortDate(work.updatedAt)}</time></div>
    {work.description.trim()&&<p className="community-detail-description">{work.description}</p>}
    <section className="community-detail-content"><div className="community-detail-content-head"><div><span>作品内容</span><small>{work.kind||'学习作品'}</small></div>{workQuiz&&<span className="community-detail-question-count">{workQuiz.length} 道题</span>}</div>
     {workQuiz?<div className="community-published-quiz-list">{workQuiz.map(item=><article className="community-published-quiz" key={item.number}><div className="community-published-quiz-heading"><span>第 {item.number} 题</span><small>单项选择</small></div><h3>{item.question}</h3><div className="community-published-quiz-options">{item.options.map(option=><div className={option.correct?'is-correct':''} key={option.label}><span>{option.label}</span><p>{option.text}</p>{option.correct&&<b>正确答案</b>}</div>)}</div>{item.answer&&<div className="community-published-quiz-answer"><b>答案</b><span>{item.answer}</span></div>}{item.explanation&&<div className="community-published-quiz-explanation"><b>解析</b><p>{item.explanation}</p></div>}{item.source&&<small className="community-published-quiz-source">来源 · {item.source}</small>}</article>)}</div>:<PublicWorkBody work={work}/>}
    </section>
   </>:<div className="public-work-empty"><span className="public-work-icon"><WorkIcon/></span><h2>作品暂不可访问</h2><p>作品可能已撤回公开或不再提供访问。</p><button onClick={onBack}>返回作品列表</button></div>}
  </div></div>}
 </div>;
}
