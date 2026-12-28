import {reference} from './learning-summary.ts';
import type {Store} from './identity.ts';

export type KnowledgeIndexStatus='无资料'|'已停用'|'需处理'|'可检索';
export function knowledgeOperationsRows(store:Store){
 return (store.officialKnowledge||[]).map(k=>{
  const reasons=new Set<string>(),types=new Map<string,number>();
  let available=0,segments=0,hits=0,repairable=false;
  for(const e of k.entries){
   const type=e.asset?.kind.toUpperCase()||'手动录入';
   types.set(type,(types.get(type)||0)+1);
   const count=reference(e)?.sections??(e.sections||[]).filter(s=>s.text.trim()).length;
   segments+=count;
   hits+=e.hitCount||0;
   const hasText=!!reference(e)?.length||!!e.content?.trim()||!!count;
   if(hasText)repairable=true;
   if(!k.enabled||!e.enabled)continue;
   if(!hasText){reasons.add('缺少可检索文本');continue}
   if(!count){reasons.add('缺少本地文本分段');continue}
   available++;
   if(e.indexLimited)reasons.add('部分内容未解析');
  }
  const status:KnowledgeIndexStatus=!k.entries.length?'无资料':!k.enabled||!k.entries.some(e=>e.enabled)?'已停用':reasons.size?'需处理':'可检索';
  return {k,status,reasons:[...reasons],available,segments,hits,repairable,types:[...types.entries()]};
 });
}
export type KnowledgeOperationsRow=ReturnType<typeof knowledgeOperationsRows>[number];
