import {access,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setImmediate} from 'node:timers/promises';
import {bigram,trigram} from 'n-gram';
import MiniSearch from 'minisearch';
import type {Fragment,SearchMode,SearchResult} from '../../shared/resource-search.ts';

export type SearchCandidate=Fragment&{resourceId:string;revision:number;title:string};
type Match={id:number;score:number};
type Embeddings=(texts:string[])=>Promise<number[][]>;
type VectorSource=()=>Promise<Embeddings|undefined>;
const model='multilingual-MiniLM-L12-v2/2c4055b1/q8/mean/int8-v1';
const fallback='local-ngram-cosine-v1';
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().trim();

// Reuse the installation pinned and verified by tools/studio-vector-assets.mjs.
// Loading is lazy; no dependency install, model fetch or provider fallback at
// runtime. The model is shared, but no query, source text or result is cached.
export function localVectors(root=new URL('../../',import.meta.url)):VectorSource{
 async function load():Promise<Embeddings|undefined>{
  const assets=new URL('public/studio-vectors/',root);
  const library=new URL('local-data/studio-vectors/node_modules/@huggingface/transformers/',root);
  await Promise.all(['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx']
   .map(name=>access(new URL('model/'+name,assets))));
  const manifest=JSON.parse(await readFile(new URL('package.json',library),'utf8'));
  if(manifest.version!=='3.8.1')return;
  const {env,pipeline}=await import(new URL('dist/transformers.node.mjs',library).href);
  Object.assign(env,{allowRemoteModels:false,allowLocalModels:true,useFSCache:false,useBrowserCache:false,
   localModelPath:fileURLToPath(assets)});
  const encoder=await pipeline('feature-extraction','model',{device:'cpu',dtype:'q8',local_files_only:true,
   session_options:{intraOpNumThreads:1,interOpNumThreads:1}});
  return async texts=>{
   const output=await encoder(texts,{pooling:'mean',normalize:true});
   try{return (output.tolist() as number[][]).map(quantize)}finally{output.dispose()}
  };
 }
 let pending:Promise<Embeddings|undefined>|undefined;
 return ()=>pending??=load().catch(()=>undefined);
}
const installed=localVectors();

function quantize(v:number[]){
 const peak=Math.max(...v.map(Math.abs));
 if(v.length!==384||!Number.isFinite(peak)||!peak)throw Error('Invalid embedding');
 return v.map(n=>Math.round(n*127/peak));
}

// Called only for the immutable version being added. No old revision is
// rewritten, even while another generation of the model is being installed.
export async function indexResourceFragments(fragments:Fragment[],source:VectorSource=installed):Promise<Fragment[]>{
 const plain=fragments.map(({location,text})=>({location,text}));
 if(!plain.length)return plain;
 try{
  const encode=await source();
  if(!encode)return plain;
  const result:Fragment[]=[];
  for(let i=0;i<plain.length;i+=8){
   const batch=plain.slice(i,i+8);
   const vectors=await encode(batch.map(r=>r.text));
   if(vectors.length!==batch.length)return plain;
   batch.forEach((row,j)=>result.push({...row,model,vector:vectors[j]}));
  }
  return result;
 }catch{return plain}
}

function words(input:string){
 return Array.from(segmenter.segment(normalize(input))).filter(t=>t.isWordLike).map(t=>t.segment);
}
async function fullText(rows:SearchCandidate[],query:string){
 // Ranking statistics must not depend on hidden or revoked sources.
 // MiniSearch computes field lengths before processTerm, so retaining just
 // the query terms preserves BM25 scores while bounding the inverted index.
 const requested=new Set(words(query));
 const index=new MiniSearch<{id:number;text:string;title:string}>({
  fields:['text','title'],tokenize:words,searchOptions:{boost:{title:1.5}},
  processTerm:term=>requested.has(term)?term:null,
 });
 await index.addAllAsync(rows.map(({title,text},id)=>({title,text,id})),{chunkSize:128});
 return index.search(query).map(({id,score})=>({id:Number(id),score}));
}

function features(input:string){
 const counts=new Map<string,number>();
 for(const word of normalize(input).match(/[\p{L}\p{N}]+/gu)??[]){
  for(const part of [word,...bigram(word),...trigram(word)])counts.set(part,(counts.get(part)??0)+1);
 }
 return counts;
}
function cosine<K>(a:Map<K,number>,b:Map<K,number>){
 let dot=0,aa=0,bb=0;
 for(const [key,x] of a){aa+=x*x;dot+=x*(b.get(key)??0)}
 for(const y of b.values())bb+=y*y;
 return aa&&bb?dot/Math.sqrt(aa*bb):0;
}
async function vectors(rows:SearchCandidate[],query:string,source:VectorSource){
 if(rows.every(r=>r.model===model&&r.vector?.length===384)){
  try{
   const encode=await source();
   if(encode){
    const [q]=await encode([query]);
    const target=new Map(q.entries());
    const hits=rows.map(({vector},id)=>({id,score:cosine(target,new Map(vector!.entries()))}));
    return {model,hits:hits.filter(r=>r.score>=0.35)};
   }
  }catch{/* Keep the authorized originals searchable without a running model. */}
 }
 // Do not mix incompatible score spaces in a single ranking. Report this
 // lexical fallback explicitly, including when an older version lacks vectors.
 const target=features(query);
 const hits:Match[]=[];
 for(const [id,{title,text}] of rows.entries()){
  if(id%128===0)await setImmediate();
  hits.push({id,score:cosine(target,features(title+' '+text))});
 }
 return {model:fallback,hits:hits.filter(r=>r.score>0)};
}

const compare=(a:Match,b:Match)=>b.score-a.score||a.id-b.id;
function fuse(groups:Match[][]){
 if(groups.length===1)return groups[0].sort(compare);
 const scores=new Map<number,number>();
 for(const group of groups)group.sort(compare).forEach(({id},i)=>{
  scores.set(id,(scores.get(id)??0)+1/(60+i+1));
 });
 return Array.from(scores,([id,score])=>({id,score})).sort(compare);
}

// The caller builds a fresh, authorization-filtered PG snapshot for every
// search. Both engines see exactly those fragments, including the same version.
export async function searchResources(rows:SearchCandidate[],query:string,mode:SearchMode,limit:number,
 source:VectorSource=installed):Promise<SearchResult>{
 const result:SearchResult={mode,degraded:[],items:[]};
 if(!rows.length||!query.trim()||!Number.isSafeInteger(limit)||limit<1)return result;
 const [lexical,semantic]=await Promise.allSettled([
  mode==='vector'?undefined:fullText(rows,query),
  mode==='text'?undefined:vectors(rows,query,source),
 ]);
 const groups:Match[][]=[];
 if(lexical.status==='rejected')result.degraded.push('text');
 else if(lexical.value)groups.push(lexical.value);
 if(semantic.status==='rejected')result.degraded.push('vector');
 else if(semantic.value){
  result.vectorModel=semantic.value.model;
  if(result.vectorModel!==model)result.degraded.push('vector');
  groups.push(semantic.value.hits);
 }
 result.items=fuse(groups).slice(0,limit).map(({id,score})=>{
  const {resourceId,revision,title,location,text}=rows[id];
  return {resourceId,revision,title,location,text,score};
 });
 return result;
}
