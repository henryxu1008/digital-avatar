import {useMemo,useState,type ReactNode} from 'react';
import equal from 'fast-deep-equal';
import type {CourseGraph} from '../../shared/knowledge-api';
import type {KnowledgeModel} from '../../shared/knowledge-model';
import {chapterKey,type ReviewSource,type StudioPublication} from '../../shared/graph-review';
import {alignChapters} from '../../shared/chapter-alignment';
import {translate} from '../i18n';
import {publicationChanges} from '../studio-publication';
import {chapterHints} from '../studio-chapter-alignment';

type Excerpt=Pick<ReviewSource,'section'|'material'|'focus'>;
function Source({row}:{row:Excerpt}){
 return <div className="rgr-quote"><strong>{row.material} · {row.section}</strong><blockquote>{row.focus}</blockquote></div>;
}

// The catalogue and the graph can contain thousands of entries. Keep both
// old and new evidence reachable, without mounting every excerpt at once.
function Rows<T>({label,rows,render,expand=false}:{label:string;rows:T[];render:(row:T)=>ReactNode;expand?:boolean}){
 const [page,setPage]=useState(0);
 if(!rows.length)return null;
 const last=Math.ceil(rows.length/8)-1,at=Math.min(page,last);
 return <details className="rgr-list" open={expand}>
  <summary>{translate(label)} · {rows.length}</summary>
  {rows.slice(at*8,at*8+8).map((row,i)=><div key={at*8+i}>{render(row)}</div>)}
  {last>0&&<div className="rgr-line">
   <button disabled={!at} onClick={()=>setPage(at-1)}>上一页</button>
   <span>{at+1} / {last+1}</span>
   <button disabled={at===last} onClick={()=>setPage(at+1)}>下一页</button>
  </div>}
 </details>;
}
type Point=StudioPublication['review']['points'][number];
type ModelPoint={info:KnowledgeModel['entities'][number];binding?:Omit<Point,'sources'>&{sources:Excerpt[]}};
function points(model:KnowledgeModel,data?:StudioPublication,renamed?:Map<string,string>){
 // Replacing one chapter rotates the whole book's assetId. Compare the
 // chapter digest instead, including changes beyond its retained excerpt.
 const digests=new Map(data?.catalogue.map(c=>[chapterKey(c),c.digest]));
 const reviewed=new Map(data?.review.points.map(({sources,...point})=>[point.id,{...point,
  sources:sources.map(s=>({material:s.material,section:renamed?.get(chapterKey(s))??s.section,focus:s.focus,digest:digests.get(chapterKey(s))}))
 }]));
 return new Map(model.entities.map(info=>[info.id,{info,binding:reviewed.get(info.id)}]));
}
function PointDetails({point:{info,binding}}:{point:ModelPoint}){
 return <div>
  <b>{info.name}</b>
  {info.description&&<p>{info.description}</p>}
  {!!binding?.aliases.length&&<p>别名 · {binding.aliases.join('、')}</p>}
  {binding?.conditions&&<p>适用条件 · {binding.conditions}</p>}
  {binding?.counterexample&&<p>反例 · {binding.counterexample}</p>}
  {info.quiz&&<p>关联自测 · {info.quiz.point} · {info.quiz.questionIds.length}</p>}
  {binding&&<Rows label="教材依据" expand rows={binding.sources} render={row=><Source row={row}/>}/>}
 </div>;
}
function compare(source:CourseGraph,data:StudioPublication,model:KnowledgeModel){
 const beforeRows=source.studio?.catalogue??[],afterRows=data.catalogue;
 const alignment=alignChapters(beforeRows,afterRows);
 const changes=publicationChanges(source.studio,data,source.model,alignment);
 const hints=chapterHints(beforeRows,afterRows,alignment);
 const renamed=new Map([...alignment.renamed].map(id=>[
  chapterKey(beforeRows[id-1]),afterRows[alignment.kept.get(id)!-1].section
 ]));
 const old=points(source.model,source.studio),next=points(model,data);
 // Normalize names only for comparison. Keep the actual old citations in
 // the previous-version panel when another field was edited as well.
 const comparable=renamed.size?points(source.model,source.studio,renamed):old;
 const entities=Array.from(new Set([...next.keys(),...old.keys()])).map(id=>{
  const before=old.get(id),after=next.get(id);
  return {before,after,changed:!equal(comparable.get(id),after)};
 }).filter(e=>e.changed||e.after?.binding).sort((a,b)=>Number(b.changed)-Number(a.changed));
 const relation=(r:KnowledgeModel['relations'][number],map:typeof old)=>
  map.get(r.source)?.info.name+' → '+map.get(r.target)?.info.name+' · '+translate(r.relation);
 const edges=(graph:KnowledgeModel,map:typeof old)=>new Set(graph.relations.map(r=>relation(r,map)));
 const prior=edges(source.model,old),now=edges(model,next);
 const added=[...now].filter(v=>!prior.has(v)),removed=[...prior].filter(v=>!now.has(v));
 const previous=new Map([...alignment.kept,...alignment.changed].map(([from,to])=>[to,from]));
 const catalogue=afterRows.map((row,i)=>{
  const from=previous.get(i+1);
  return {row,was:from?beforeRows[from-1]:undefined,changed:!from||alignment.changed.has(from)};
 }).sort((a,b)=>Number(b.changed)-Number(a.changed));
 return {changes,entities,added,removed,retained:[...now].filter(v=>prior.has(v)),catalogue,hints,
  missing:alignment.removed.map(id=>beforeRows[id-1]),beforeRows,afterRows};
}

const hintNames={split:'可能拆分',merge:'可能合并',similar:'节选相似',ambiguous:'对应不唯一'};
export function ReviewComparison({source,data,model}:{source:CourseGraph;data:StudioPublication;model:KnowledgeModel}){
 const result=useMemo(()=>compare(source,data,model),[source,data,model]);
 const {changes,entities,added,removed,retained,catalogue,missing,hints,beforeRows,afterRows}=result;
 return <section className="rgr-compare">
  <h4>教材变更</h4>
  <p className="rgr-count">新增 {changes.added.length} · 变更 {changes.changed.length} · 移除 {changes.removed.length} · 保留 {changes.kept.length}</p>
  <Rows label="受影响的知识点" rows={changes.affected} render={v=>v} expand/>
  <Rows label="章节改名" rows={changes.renamed} render={v=>v}/>
  <Rows label="顺序调整" rows={changes.moved} render={v=>v}/>
  {!!hints.length&&<p>以下线索仅供复核，不会自动迁移标注。请核对完整教材。</p>}
  <Rows label="复核线索" rows={hints} expand render={({kind,before,after})=><>
   <b>{translate(hintNames[kind])}</b>
   <Rows label="旧版章节" rows={before} render={id=><Source row={beforeRows[id-1]}/>}/>
   <Rows label="新版章节" rows={after} render={id=><Source row={afterRows[id-1]}/>}/>
  </>}/>
  <Rows label="章节与原文" rows={catalogue} render={({row,was,changed})=><>
   <small>{!was?'新增':changed?'变更':'保留'}</small>
   <Source row={row}/>
   {was&&changed&&<details><summary>之前的原文</summary><Source row={was}/></details>}
  </>}/>
  <Rows label="移除的章节" rows={missing} render={row=><Source row={row}/>}/>
  <h4>关系与标注</h4>
  <Rows label="新增关系" rows={added} render={v=>v} expand/>
  <Rows label="移除关系" rows={removed} render={v=>v} expand/>
  <Rows label="保留关系" rows={retained} render={v=>v}/>
  <Rows label="知识点与依据" rows={entities} expand render={({before,after,changed})=><>
   <small>{!before?'新增':!after?'移除':changed?'变更':'保留'}</small>
   {after&&<PointDetails point={after}/>}
   {before&&changed&&<details><summary>之前的知识点</summary><PointDetails point={before}/></details>}
  </>}/>
  <Rows label="已拒绝的建议" rows={data.review.declined} render={r=><>
   <b>{r.kind==='infer'?'隐含先修':r.kind==='same'?'可能同义':'相关概念'}</b>
   <Source row={r.from}/><Source row={r.to}/>
  </>}/>
  {!entities.length&&!added.length&&!removed.length&&!retained.length&&!data.review.declined.length&&<small>本次仅更新教材。</small>}
 </section>;
}
