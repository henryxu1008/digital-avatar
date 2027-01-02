import type {PoolClient} from 'pg';
import type {ConversationAgentInput,AgentCitation} from '../../shared/agent-api.ts';
import type {Actor} from './context.ts';
import {resolveMaterials} from './agent-materials.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {searchCandidates} from './resource-read.ts';
import {searchResources} from './resource-search.ts';

export const noAvatarKnowledge='当前分身已挂载的知识中没有找到能支持回答的原文。本次未调用模型。';
const words=new Intl.Segmenter('zh',{granularity:'word'});
const filler=new Set('请 请问 帮 我 想 知道 介绍 一下 解释 概述 简述 什么 哪些 哪个 怎样 如何 怎么 为什么 的 地 得 是 有 吗 呢 吧 了 在 和 与 及 一 个 一下 你 能否 可以 根据 知识 资料 about how what which why is are was were the a an and or please explain describe tell me of to in does do did'.split(' '));
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase();
// Conservative lexical admission. Only content words in the *body* count,
// not a title, an embedding similarity, a poor partial overlap or a generic
// "summarize this" request. A possible false negative is safer than guessing.
function terms(s:string){
 return Array.from(words.segment(normalize(s))).filter(t=>t.isWordLike&&!filler.has(t.segment)).map(t=>t.segment);
}
export async function personaKnowledge(c:PoolClient,a:Actor,selection:ConversationAgentInput,question:string,policy?:PublicationPolicy):Promise<AgentCitation[]>{
 const {sources}=await resolveMaterials(c,a,selection,policy,true,true);
 const keys=[...new Set(terms(question))];
 if(!selection.knowledgeOnly||!selection.avatar||!keys.length||question.length>1000||keys.length>16)return [];
 const candidates=await searchCandidates(c,a,sources.filter(r=>r.kind==='knowledge'));
 const confirmed=candidates.filter(r=>{
  if(!r.text.trim()||r.text.trim().length>2000)return false;
  const body=new Set(terms(r.text));
  return keys.every(k=>body.has(k));
 });
 if(!confirmed.length)return [];
 const ranked=await searchResources(confirmed,keys.join(' '),'text',4);
 return ranked.items.map(({resourceId,revision,title,location,text})=>({resourceId,revision,title,location,text:text.trim()}));
}
