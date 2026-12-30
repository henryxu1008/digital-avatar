// Optional: --studio-root=PATH selects the root of an already verified,
// trusted offline Studio installation. No materials or queries are uploaded.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {indexResourceFragments,localVectors,searchResources} from '../server/teaching/resource-search.ts';
import {searchResultSchema} from '../shared/resource-search.ts';
import {maxFileBytes} from '../shared/resource-files.ts';
import {parseResource} from '../server/teaching/resource-parser.ts';

const configured=process.argv.find(arg=>arg.startsWith('--studio-root='))?.slice('--studio-root='.length);
const source=configured?localVectors(pathToFileURL(resolve(configured)+sep)):localVectors();
const cases=[
 ['概率密度','正态分布曲线关于均值对称，方差控制离散程度。','正态分布 方差','Gaussian distribution and variance'],
 ['Statistical inference','A confidence interval estimates uncertainty in a population parameter.','confidence interval','置信区间与抽样不确定性'],
 ['数据库事务','并发事务使用版本号检测写入冲突。读取到旧版本的提交将被拒绝。','并发事务 版本号','Concurrent database transactions and version conflicts'],
 ['Ecology lab','Wetlands protect biodiversity and provide habitat for migratory birds.','wetland biodiversity','湿地保护生物多样性'],
 ['供应链','安全库存和订货点取决于交货提前期及需求波动。','安全库存','reorder point and safety stock'],
 ['Financial accounting','A balance sheet presents assets, liabilities and equity at a specific date.','assets and liabilities','资产负债表和所有者权益'],
 ['电路实验','欧姆定律说明电压等于电流与电阻的乘积。','电阻与电流','Ohm law voltage current resistance'],
 ['Machine learning','Overfitting occurs when a model memorizes training examples and fails to generalize.','overfitting','模型过拟合与泛化能力'],
];
const fragments=cases.map(([,text],i)=>({location:'第 '+(i+1)+' 页',text}));
const start=performance.now();
const indexed=await indexResourceFragments(fragments,source);
if(configured)assert.ok(indexed.every(f=>f.vector?.length===384),'The selected offline model must run');
const rows=indexed.map((f,i)=>({...f,resourceId:randomUUID(),revision:2,title:cases[i][0]}));
const metrics={model:indexed[0].model??'local-ngram-cosine-v1',indexMs:Math.round(performance.now()-start),runs:[]};
for(const mode of ['text','vector','hybrid']){
 const elapsed=[];
 let exact=0,crossLanguage=0,identified=0,citations=0,restricted=0;
 for(const [i,[,,query,translation]] of cases.entries()){
  for(const q of [query,translation]){
   const before=performance.now();
   const hits=searchResultSchema.parse(await searchResources(rows,q,mode,3,source)).items;
   elapsed.push(performance.now()-before);
   if(hits.some(h=>h.resourceId===rows[i].resourceId)){
    if(q===query)exact++;else crossLanguage++;
   }
   for(const h of hits){
    citations++;
    if(rows.some(r=>r.resourceId===h.resourceId&&r.revision===h.revision&&r.location===h.location&&r.text===h.text))identified++;
   }
   const denied=rows.filter(r=>r.resourceId!==rows[i].resourceId);
   const after=await searchResources(denied,q,mode,3,source);
   if(after.items.some(h=>h.resourceId===rows[i].resourceId||h.text===rows[i].text))restricted++;
  }
 }
 assert.equal(restricted,0);assert.equal(identified,citations);
 elapsed.sort((a,b)=>a-b);
 metrics.runs.push({mode,queries:elapsed.length,exactAt3:exact/cases.length,crossLanguageAt3:crossLanguage/cases.length,
  recallAt3:(exact+crossLanguage)/elapsed.length,citations,identified,restricted,p95Ms:+elapsed[Math.ceil(elapsed.length*0.95)-1].toFixed(2),
  peakRssMiB:Math.round(process.resourceUsage().maxRSS/1024)});
}
// Optional streaming boundary probe. MP4Box writes a three-second movie
// header; a legal padding box accounts for the rest of the object. This
// measures metadata parsing and transport, not video transcoding or ASR.
if(process.argv.includes('--large-media')){
 const {createFile}=await import('mp4box');
 const mp=createFile();
 mp.addTrack({type:'avc1',timescale:1000,duration:3000});
 mp.moov.mvhd.duration=3000;mp.moov.mvhd.timescale=1000;
 const header=Buffer.from(mp.getBuffer().buffer);
 const chunk=Buffer.alloc(4*1024*1024);
 async function* stream(){
  yield header;
  const free=Buffer.alloc(8);
  free.writeUInt32BE(maxFileBytes-header.length);free.write('free',4);
  yield free;
  for(let i=header.length+8;i<maxFileBytes;i+=chunk.length)
   yield chunk.subarray(0,Math.min(chunk.length,maxFileBytes-i));
 }
 const started=performance.now();
 const result=await parseResource({name:'fixture.mp4',size:maxFileBytes,bytes:stream()});
 assert.equal(result.status,'media');
 assert.equal(result.fragments[0].location,'0–3.000 秒');
 metrics.media={bytes:maxFileBytes,elapsedMs:Math.round(performance.now()-started),metadata:result.fragments[0]};
}
console.log(JSON.stringify(metrics,null,2));
