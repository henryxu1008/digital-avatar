import type {KnowledgeModel} from '../shared/knowledge-model.ts';
import type {KnowledgeGraph} from './knowledge-graph-data.ts';
import {projectKnowledgeModel} from './knowledge-paths.ts';

type LibrarySources={id:string;name:string;intro:string;entries:{id:string;title:string;content:string}[]};

const skip=new Set('演示 资料 文件 课程 第一 第二 第三 章节 部分 样本 方法 进行 已经 应该 使用 可以 需要 通过 根据 以及 一个 相关 主要 这些 内容 说明 要求 其他 关于 其中 如何 什么 明确 完成 来源 记录 pdf docx pptx xlsx txt the and for with this that from are have'.split(' '));
const words=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):undefined;

// Count exact words and contiguous Chinese phrases. Sample a bounded excerpt per
// document so opening a library never needs to load or parse the original files.
function candidates(title:string,content:string){
 const terms=new Map<string,{label:string;score:number}>();
 function count(label:string,weight:number){
  const key=label.toLowerCase();
  const item=terms.get(key);
  if(item)item.score+=weight;
  else terms.set(key,{label,score:weight});
 }
 for(const [text,weight] of [[title,4],[content.slice(0,2048),1]] as const){
  let previous='';
  for(const {segment,isWordLike} of words?.segment(text)??[]){
   if(!isWordLike||segment.length>24||skip.has(segment.toLowerCase())||!/[\p{L}]/u.test(segment)){
    previous='';
    continue;
   }
   if(segment.length>1)count(segment,weight);
   const chinese=/^\p{Script=Han}{2,4}$/u.test(segment);
   if(chinese&&previous)count(previous+segment,weight);
   previous=chinese?segment:'';
  }
 }
 return terms;
}

// The caller supplies only entries visible to the current reader.
export function libraryGraph(base:LibrarySources,model:KnowledgeModel):KnowledgeGraph{
 const graph:KnowledgeGraph={nodes:[],edges:[]};
 const root='base:'+base.id;
 graph.nodes.push({id:root,kind:'知识库',label:base.name,description:base.intro});
 const frequency=new Map<string,number>();
 const documents=base.entries.map(entry=>{
  const id='entry:'+entry.id;
  graph.nodes.push({id,kind:'资料',label:entry.title,description:entry.content.slice(0,160),sourceId:entry.id});
  graph.edges.push({source:root,target:id,relation:'包含'});
  const terms=candidates(entry.title,entry.content);
  for(const key of terms.keys())frequency.set(key,(frequency.get(key)||0)+1);
  return {id,terms};
 });
 // Small libraries can show several terms per document. Link each selected
 // term to every matching source, including those that ranked other words higher.
 const topics=new Map<string,string>();
 const perDocument=Math.max(1,Math.min(3,Math.floor(12/Math.max(1,documents.length))));
 for(const {terms} of documents){
  const ranked=[...terms].map(([key,term])=>{
   const count=frequency.get(key)!;
   const score=(count>1?20:0)+Math.min(5,count)+Math.min(9,term.score)+Math.min(6,key.length);
   return {key,label:term.label,score};
  }).sort((a,b)=>b.score-a.score);
  const chosen:string[]=[];
  for(const {key,label} of ranked){
   if(chosen.some(other=>other.includes(key)||key.includes(other)))continue;
   if(!topics.has(key))topics.set(key,label);
   chosen.push(key);
   if(chosen.length===perDocument)break;
  }
 }
 for(const {keyword} of model.entities){
  if(!keyword)continue;
  const key=keyword.toLowerCase();
  if(frequency.has(key)&&!topics.has(key))topics.set(key,keyword);
 }
 for(const [key,label] of topics)graph.nodes.push({id:'keyword:'+key,kind:'关键词',label});
 for(const {id,terms} of documents){
  for(const key of terms.keys()){
   if(topics.has(key))graph.edges.push({source:id,target:'keyword:'+key,relation:'提及'});
  }
 }
 return projectKnowledgeModel(graph,model);
}
