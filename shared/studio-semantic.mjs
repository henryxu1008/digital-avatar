import {z} from 'zod';
import {Graph,alg} from '@dagrejs/graphlib';
import {studioEvidenceConflict} from './studio-evidence.mjs';

const line=max=>z.string().min(1).max(max).regex(/^[^\r\n]+$/u);
export const semanticKind=z.enum(['same','infer','related']);
const pair=z.strictObject({
 from:z.int().positive(),to:z.int().positive(),kind:semanticKind,
 left:line(240),right:line(240),term:line(64),other:line(64),reason:line(100),uses:line(64).optional()
});
export const semanticSchema=z.array(pair).max(8);
// Labels come from the two actual sections. The model only selects
// passage IDs and supplies its proposed common fact or explanation.
export function semanticLabel(section){
 const text=section.trim().replace(/^(?:\d+(?:\.\d+)*\.?|第\S{1,8}[章节])\s+/u,'')||section.trim();
 return text.slice(0,64).replace(/[\uD800-\uDBFF]$/u,'');
}
export function orderedPairs(pairs){
 return pairs.map(({from,to,kind,left,right,term,other,reason,uses})=>({from,to,kind,left,right,term,other,reason,...(uses?{uses}:{})}));
}

// A similarity score or a proposed equivalence cannot override a different
// condition. Keep these cases separate even when the wording is very close.
const negation=/(?:不(?:能|会|是|得|可|同|适用|需要|允许|包含|大于|小于)|禁止|无需|未能|无须|缺少|\b(?:no|not|never|without|cannot)\b)/iu;
const conditions=/(?:仅当|只有|除非|至少|至多|大于|小于|超过|低于|[<>≤≥]|\b(?:only|unless|except|above|below)\b)/giu;
function conflicting(a,b){
 // Bibliographic dates and figure IDs describe the source, not a quantity.
 const prose=s=>s.replace(/[（(][^()（）\d]{1,60}\b(?:19|20)\d{2}年?(?:[;,；，][^()（）\d]{1,60}\b(?:19|20)\d{2}年?)*[)）]/gu,'')
  .replace(/(?:图|表|Fig\.)\s*\d+(?:\.\d+)+/giu,'');
 a=prose(a);b=prose(b);
 const keys=(text,pattern)=>[...new Set(text.normalize('NFKC').match(pattern)??[])].sort().join('|');
 if(negation.test(a)!==negation.test(b)||keys(a,conditions)!==keys(b,conditions))return true;
 if(/^(?:Despite (?:its|their) name, |However, )?(?:it|they|this|these|those)\b|^(?:这两|它们|该|上文|这一)/iu.test(a)||
    /^(?:Despite (?:its|their) name, |However, )?(?:it|they|this|these|those)\b|^(?:这两|它们|该|上文|这一)/iu.test(b))return true;
 const units=/[+-]?\d+(?:\.\d+)?(?:\s*(?:%|毫米|分钟|小时|千克|秒|米|ms|kg|cm|km|mg))?/gu;
 return keys(a,units)!==keys(b,units)||studioEvidenceConflict(a,b)||studioEvidenceConflict(b,a);
}

// Untrusted suggestions are limited to exact evidence in the current
// chapter window. Do not change the authoritative prerequisite DAG.
export function groundedPairs(course,chapters,pairs){
 if(course?.version!==2||!Array.isArray(pairs))return [];
 const graph=new Graph().setNodes(course.ids.map(String));
 for(const [s,t,kind] of course.links)if(kind==='requires')graph.setEdge(String(s),String(t));
 const source=(id,term,text)=>{
  const c=chapters[course.ids.indexOf(id)];
  return c&&term===semanticLabel(c.section)&&text.trim().length>=4&&c.sources.some(s=>s.text.includes(text));
 };
 const used=new Set(),accepted=[];
 for(const candidate of pairs.slice(0,16)){
  const parsed=pair.safeParse(candidate);
  if(!parsed.success)continue;
  const {from,to,kind,term,other,left,right,reason,uses}=parsed.data;
  const key=[Math.min(from,to),Math.max(from,to),kind].join('-');
  if(from===to||used.has(key)||!source(from,term,left)||!source(to,other,right)||
    !reason.trim()||/https?:|[\u0000-\u001f]/iu.test(reason))continue;
  if(kind==='same'&&conflicting(left,right))continue;
  if(kind!=='infer'&&uses!==undefined)continue;
  if(kind==='infer'){
   // The applied passage must actually use a named ingredient of the
   // proposed foundation. A shared subject heading alone is insufficient.
   if(!uses||!uses.trim()||!right.includes(uses)||!/\p{L}/u.test(uses)||
      !((term+'\n'+left).normalize('NFKC').toLowerCase().includes(uses.normalize('NFKC').toLowerCase()))||
      !/[\p{Script=Han}]{2}|[\p{L}]{3}/u.test(uses)||
      /^(?:the|and|for|with|using|model|data|sample|this|that|from|which|模型|数据|方法|结果|问题|使用|分析|指标)$/iu.test(uses)||
      /^(?:本节|本章|下面).{0,18}(?:列出|介绍|建立相应|讨论)/u.test(right))continue;
   if(graph.hasEdge(String(from),String(to)))continue;
   graph.setEdge(String(from),String(to));
   if(!alg.isAcyclic(graph)){graph.removeEdge(String(from),String(to));continue}
  }
  used.add(key);
  accepted.push(parsed.data);
  if(accepted.length===8)break;
 }
 return accepted;
}
