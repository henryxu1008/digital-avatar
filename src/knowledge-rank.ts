import {splitKnowledgeSections,type KnowledgeEntry} from './personal-knowledge.ts';
import type {OfficialKnowledgeEntry} from './official-knowledge.ts';

export type KnowledgeRow=OfficialKnowledgeEntry|KnowledgeEntry;
export type KnowledgeDocument={baseId:string;name?:string;entry:KnowledgeRow};
export type KnowledgeMatch={score:number;text:string;label:string;version:string;baseId:string;entryId:string};

// Both the compact, async path and the in-memory import/test path must rank
// exactly the same way. Keep only the best three segments as we stream rows.
export function rankDocument(best:KnowledgeMatch[],doc:KnowledgeDocument,terms:string[]){
 const {entry:e,name,baseId}=doc,title=e.title.toLowerCase();
 const titleScore=terms.reduce((n,t)=>n+2*Number(title.includes(t)),0);
 for(const segment of e.sections?.length?e.sections:splitKnowledgeSections([{label:'正文',text:e.content}])){
  const text=segment.text.toLowerCase();
  const score=terms.reduce((n,t)=>n+Number(text.includes(t)),titleScore);
  if(!score||best.length===3&&best[2].score>=score)continue;
  const label=[name,e.title,segment.label].filter(Boolean).join(' · ');
  best.push({score,text:segment.text.slice(0,800),label,version:e.updatedAt,baseId,entryId:e.id});
  best.sort((a,b)=>b.score-a.score);
  if(best.length>3)best.pop();
 }
}
export function rankDocuments(docs:KnowledgeDocument[],terms:string[]){
 const best:KnowledgeMatch[]=[];
 if(terms.length)for(const doc of docs)rankDocument(best,doc,terms);
 return best;
}
