import type {CourseIndex} from '../shared/studio-course.mjs';

type Row=CourseIndex['chapters'][number];
type Job={rows:Row[];part:number};
type Match={from:number;to:number;score:number};
const scope=self as unknown as {onmessage:(e:MessageEvent<Job>)=>void;postMessage:(value:unknown)=>void};
const local=new URL('/studio-vectors/',self.location.origin);

// This worker is dedicated to the optional local model. Do not follow a
// redirect, send credentials, or allow a fallback to a public model hub.
const request=self.fetch.bind(self);
self.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:input,self.location.href);
 if(url.origin!==local.origin||!url.pathname.startsWith(local.pathname))throw Error('Non-local model asset');
 return request(input,{...init,mode:'same-origin',credentials:'omit',redirect:'error'});
};

function describe({section,focus}:Row){
 const title=section.replace(/^(?:第\s*[\d一二三四五六七八九十百千零〇两]+\s*[章节]|(?:chapter\s+)?\d+(?:\.\d+)*\b)[\s.:：、-]*/iu,'').trim();
 return [title||section,focus?.trim()].filter(Boolean).join(': ');
}

// Jobs in the same worker share one WASM session. The owning view terminates
// the worker when done, which releases the entire model and the WASM heap.
let session:ReturnType<typeof load>|undefined;
async function load(){
 const url=new URL('transformers.min.js',local).href;
 const {env,pipeline,cos_sim}=await import(/* @vite-ignore */ url);
 env.allowRemoteModels=false;
 env.allowLocalModels=true;
 env.useBrowserCache=false;
 env.localModelPath=local.href;
 Object.assign(env.backends.onnx.wasm,{wasmPaths:local.href,numThreads:1,proxy:false});
 const model=await pipeline('feature-extraction','model',{device:'wasm',dtype:'q8',local_files_only:true});
 return {model,cos_sim};
}

async function search({rows,part}:Job){
 const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
 if(!positive(part)||!Array.isArray(rows)||!rows.length||rows.length>1000||
    rows.some(r=>!positive(r.id)||!positive(r.part)||typeof r.material!=='string'||!r.material||r.material.length>250||
     typeof r.section!=='string'||r.section.length>150||r.focus!==undefined&&(typeof r.focus!=='string'||r.focus.length>500)||
     !r.section.trim()&&!r.focus?.trim())||
    new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Invalid course');
 const selected=rows.filter(r=>r.part===part);
 if(!selected.length||selected.length>12)throw Error('Invalid volume');
 if(rows.length===1)return [];
 scope.postMessage({progress:0});
 const {model,cos_sim}=await (session??=load().catch(error=>{session=undefined;throw error}));
 const vectors=new Map<number,number[]>();
 scope.postMessage({progress:10});
 for(let i=0;i<rows.length;i+=8){
  const batch=rows.slice(i,i+8);
  const result=await model(batch.map(describe),{pooling:'mean',normalize:true});
  try{
   const data:number[][]=result.tolist();
   batch.forEach((r,j)=>vectors.set(r.id,data[j]));
  }finally{result.dispose?.()}
  scope.postMessage({progress:10+Math.floor(88*vectors.size/rows.length)});
 }
 // The thresholds only screen related reading suggestions. Prefer another
 // textbook or volume and do not infer equivalence from a high similarity.
 const cross:Match[]=[],within:Match[]=[];
 for(const a of selected)for(const b of rows){
  if(a.part===b.part&&a.id>=b.id)continue;
  const score=cos_sim(vectors.get(a.id),vectors.get(b.id));
  const other=a.part!==b.part||a.material!==b.material;
  if(Number.isFinite(score)&&score>=(other?0.45:0.55))
   (other?cross:within).push({from:a.id,to:b.id,score:Math.min(1,score)});
 }
 const rank=(a:Match,b:Match)=>b.score-a.score||a.from-b.from||a.to-b.to;
 scope.postMessage({progress:100});
 return [...cross.sort(rank),...within.sort(rank)].slice(0,12).sort(rank);
}

let pending=Promise.resolve();
scope.onmessage=({data})=>{
 pending=pending.then(async()=>{
  try{scope.postMessage({matches:await search(data)})}
  catch{scope.postMessage({error:true})}
 });
};
