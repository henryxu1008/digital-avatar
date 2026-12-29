import {useEffect,useMemo,useRef,useState} from 'react';
import type {CourseIndex,SemanticPair,SemanticTerm} from '../shared/studio-course.mjs';
import {GraphCanvas} from './knowledge-graph-canvas';
import {graphNeighborhood,type KnowledgeGraph,type GraphNode} from './knowledge-graph-data';
import {courseConnections,coursePosition} from './studio-course-markdown';
import {translate} from './i18n';
import {reviewCoursePair} from './studio-relation-review';
import {reviewedTerm} from './studio-reviewed-course';
import './knowledge-graph.css';
import './studio-semantic.css';

type Chapter=CourseIndex['chapters'][number];
type Item=GraphNode&{term?:SemanticTerm;chapter?:Chapter;pair?:SemanticPair;search:string};
const place=(c:Chapter)=>coursePosition(c,translate('第{part}册第{item}项'));
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
const kindOf=(pair:SemanticPair)=>pair.kind==='infer'?translate('隐含先修'):
 pair.kind==='same'?translate('可能同义'):translate('相关概念');
const groupSize=24,detailSize=4;

// A read-only projection. Inferred relationships have their own review node.
// Arrows represent prerequisites backed by text or confirmed by teachers.
function projection(index:CourseIndex,pairs:SemanticPair[]){
 const rows:Item[]=[],edges:KnowledgeGraph['edges']=[];
 const seen=new Set<string>(),mentions=new Map<number,Item[]>(),suggestions=new Map<number,Item[]>();
 const chapters=index.chapters;
 function link(source:string,target:string,relation:'提及'|'先修'='提及'){
  const key=source+'/'+target;
  if(seen.has(key)||source===target)return;
  seen.add(key);edges.push({source,target,relation});
 }
 function attach(table:Map<number,Item[]>,id:number,item:Item){
  if(!chapters[id-1])return;
  const list=table.get(id)??[];
  list.push(item);table.set(id,list);
  link(item.id,'c'+id);
 }
 for(const [i,term] of (index.terms??[]).entries()){
  const row:Item={id:'t'+i,kind:'知识点',label:term.name,term,
   search:normalized([term.name,...term.aliases,...term.mentions.map(m=>m.term)].join('\n'))};
  rows.push(row);
  for(const chapter of new Set(term.mentions.map(m=>m.chapter)))attach(mentions,chapter,row);
 }
 for(const chapter of chapters)rows.push({id:'c'+chapter.id,kind:'章节',label:chapter.section,chapter,
  search:normalized([chapter.section,chapter.material,place(chapter)].join('\n'))});
 for(const [i,pair] of pairs.entries()){
  if(!chapters[pair.from-1]||!chapters[pair.to-1])continue;
  const label=translate('待核实')+' · '+kindOf(pair)+' '+(i+1);
  const row:Item={id:'s'+i,kind:'关键词',label,pair,search:normalized([label,pair.term,pair.other,pair.reason].join('\n'))};
  rows.push(row);
  attach(suggestions,pair.from,row);
  if(pair.to!==pair.from)attach(suggestions,pair.to,row);
 }
 const connections=courseConnections(index);
 for(const [id,list] of connections)for(const edge of list)if(edge.from===id)
  link('c'+id,'c'+edge.to,edge.kind==='requires'?'先修':'提及');
 return {graph:{nodes:rows,edges},rows,mentions,suggestions,connections};
}

function Pager({page,total,turn}:{page:number;total:number;turn:(page:number)=>void}){
 if(total<=1)return null;
 return <div className="studio-semantic-pager">
  <button type="button" disabled={!page} onClick={()=>turn(page-1)}>上一组</button>
  <span aria-live="polite">{page+1} / {total}</span>
  <button type="button" disabled={page+1>=total} onClick={()=>turn(page+1)}>下一组</button>
 </div>;
}

type Projection=ReturnType<typeof projection>;
type Navigation={index:CourseIndex;jump:(chapter:Chapter)=>void};
function NodeDetail({index,jump,row,data,choose}:Navigation&{row:Item;data:Projection;choose:(id:string)=>void}){
 const [page,setPage]=useState(0);
 const {term,chapter,pair}=row;
 function excerpt(id:number,text:string,name?:string){
  const source=index.chapters[id-1];
  if(!source)return null;
  return <div className="studio-semantic-source">
   {name&&<b>{name}</b>}
   <blockquote>{text}</blockquote>
   <button type="button" onClick={()=>jump(source)}>{place(source)} · {source.section}<small>{source.material}</small></button>
  </div>;
 }
 if(pair){
  const check=reviewCoursePair(index,pair);
  return <div className="studio-semantic-review">
  <strong>{pair.kind==='related'||index.inferred?.includes(pair)?'关系建议 · 待核实':'模型建议 · 待核实'}</strong>
  <h4>{kindOf(pair)} · {pair.term} {pair.kind==='infer'?'→':'↔'} {pair.other}</h4>
  <p>{pair.reason}</p>
  {pair.uses&&<p>后文使用的术语 · {pair.uses}</p>}
  <small>请对照两处原文。建议不会改变已确认的先修顺序。</small>
  {excerpt(pair.from,pair.left,pair.term)}
  {excerpt(pair.to,pair.right,pair.other)}
  <p data-review={check.status}><b>证据复核</b> · {translate(check.reason)}</p>
 </div>;
 }
 const start=page*detailSize;
 const point=term&&reviewedTerm(index,term);
 if(term)return <>
  <h4>{term.name}</h4>
  {point&&<><strong>教师已确认</strong>
   {point.description&&<p>定义 · {point.description}</p>}
   {point.conditions&&<p>适用条件 · {point.conditions}</p>}
   {point.counterexample&&<p>反例 · {point.counterexample}</p>}
  </>}
  {!!term.aliases.length&&<p>别名 · {term.aliases.join('、')}</p>}
  <small>原文出处 · {term.mentions.length}</small>
  {term.mentions.slice(start,start+detailSize).map((m,i)=><div key={i}>{excerpt(m.chapter,m.evidence,m.term)}</div>)}
  <Pager page={page} total={Math.ceil(term.mentions.length/detailSize)} turn={setPage}/>
 </>;
 if(!chapter)return null;
 const topics=data.mentions.get(chapter.id)??[],suggestions=data.suggestions.get(chapter.id)??[];
 const connections=data.connections.get(chapter.id)??[];
 const count=topics.length+suggestions.length+connections.length;
 return <>
  <h4>{place(chapter)} · {chapter.section}</h4>
  <p>{chapter.material}</p>
  {chapter.focus&&<blockquote>{chapter.focus}</blockquote>}
  <button type="button" onClick={()=>jump(chapter)}>查看章节</button>
  {!count&&<p>未找到明确的跨章联系。</p>}
  <div className="studio-semantic-related">
   {Array.from({length:Math.max(0,Math.min(detailSize,count-start))},(_,i)=>{
    const at=start+i,item=at<topics.length?topics[at]:suggestions[at-topics.length];
    if(item)return <button type="button" key={item.id} onClick={()=>choose(item.id)}>{item.label}</button>;
    const link=connections[at-topics.length-suggestions.length];
    const incoming=link.to===chapter.id,other=index.chapters[(incoming?link.from:link.to)-1];
    const label=link.kind==='requires'?(incoming?translate('先修章节'):translate('以本章为先修')):
     link.kind==='reference'?(incoming?translate('本章引用'):translate('引用本章')):
     link.kind==='repeat'?(incoming?translate('重复回顾 · 首讲'):translate('后续回顾')):translate('共同概念');
    return <div key={at}>
     <button type="button" onClick={()=>choose('c'+other.id)}>{label} · {other.section}</button>
     {link.confirmed&&<small>教师已确认先修关系</small>}
     {link.evidence&&<blockquote>{link.evidence}<cite>{index.chapters[link.to-1].section}</cite></blockquote>}
    </div>;
   })}
  </div>
  <Pager page={page} total={Math.ceil(count/detailSize)} turn={setPage}/>
 </>;
}

export function StudioSemanticView({index,semantic,jump}:Navigation&{semantic?:SemanticPair[]}){
 const panel=useRef<HTMLDivElement>(null);
 const [compact,setCompact]=useState(true),[query,search]=useState(''),[kind,filter]=useState(''),[id,select]=useState('');
 const data=useMemo(()=>projection(index,semantic??[]),[index,semantic]);
 const options=useMemo(()=>{
  const word=normalized(query);
  return data.rows.filter(r=>(!kind||r.kind===kind)&&(!word||r.search.includes(word)));
 },[data,query,kind]);
 const at=Math.max(0,options.findIndex(r=>r.id===id)),row=options[at],page=Math.floor(at/groupSize);
 const scene=useMemo(()=>{
  if(!row)return null;
  const graph=graphNeighborhood(data.graph,row.id,compact?7:12);
  // GraphCanvas anchors the first point, so center the selection on redraw.
  return {...graph,nodes:[row,...graph.nodes.filter(r=>r.id!==row.id)]};
 },[data,row,compact]);
 useEffect(()=>{
  const target=panel.current!;
  const observer=new ResizeObserver(([entry])=>setCompact(entry.contentRect.width<680));
  observer.observe(target);return ()=>observer.disconnect();
 },[]);
 function choose(id:string){search('');filter('');select(id)}
 function category(value:string){filter(value);search('');select('')}
 return <div ref={panel} className="studio-semantic" role="region" aria-label="课程知识图谱">
  <div className="studio-semantic-overview">
   <span>知识点 {index.terms?.length??0} · 章节 {index.chapters.length}</span>
   {!!semantic?.length&&<button type="button" aria-pressed={kind==='关键词'}
    onClick={()=>category(kind==='关键词'?'':'关键词')}>关系建议 · 待核实 {semantic.length}</button>}
  </div>
  <div className="studio-semantic-search">
   <input type="search" aria-label="查找知识点、别名或章节" placeholder="查找知识点、别名或章节"
    value={query} onChange={e=>{search(e.target.value);select('')}}/>
   <select aria-label="图谱类别" value={kind} onChange={e=>category(e.target.value)}>
    <option value="">全部</option>
    <option value="知识点">知识点</option>
    <option value="章节">章节</option>
    {!!semantic?.length&&<option value="关键词">关系建议 · 待核实</option>}
   </select>
  </div>
  {!row||!scene?<p role="status">没有匹配的记录</p>:<>
   <div className="studio-semantic-search">
    <select aria-label="定位图谱节点" value={row.id} onChange={e=>select(e.target.value)}>
     {options.slice(page*groupSize,(page+1)*groupSize).map(r=><option value={r.id} key={r.id}>
      {r.chapter&&place(r.chapter)+' · '}{r.label}{r.pair&&' · '+r.pair.term+' / '+r.pair.other}
     </option>)}
    </select>
    <Pager page={page} total={Math.ceil(options.length/groupSize)} turn={n=>select(options[n*groupSize].id)}/>
   </div>
   <small>仅绘制当前节点附近的联系。箭头表示教材支持或教师确认的先修，虚线表示其他联系。</small>
   <div className="studio-semantic-grid">
    <GraphCanvas graph={scene} compact={compact} active={row.id} onSelect={choose}/>
    <div className="studio-semantic-detail" key={row.id} aria-live="polite">
     <NodeDetail index={index} jump={jump} row={row} data={data} choose={choose}/>
    </div>
   </div>
  </>}
 </div>;
}
