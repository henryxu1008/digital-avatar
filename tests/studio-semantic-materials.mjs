// Public teaching material only. No model or account access. Only local-data/
// receives the excerpts. Keep the benchmark labels out of the model input.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const local=fileURLToPath(new URL('../local-data/',import.meta.url));
const directory=join(local,'studio-semantic-books'),destination=join(directory,'paired.json');
const sha=value=>createHash('sha256').update(value).digest('hex');
const d2l='https://zh.d2l.ai/',sk='https://scikit-learn.org/1.10/modules/';
const linear=d2l+'chapter_linear-regression/',classification=d2l+'chapter_linear-classification/';
const models=sk+'linear_model.html#',evaluation=sk+'model_evaluation.html#';
const books=['动手学深度学习（中文版）.docx','scikit-learn 1.10 User Guide.docx'];
// Paragraph index, first sentence, number of complete sentences (zero-based
// offsets in the inert HTML extraction used by studio-chapter-materials).
const selections=[
 [linear+'linear-regression.html',[[0,0,2],[1,1,1]]],
 [linear+'generalization.html',[[1,1,1],[33,1,3]]],
 [linear+'weight-decay.html',[[3,0,1]]],
 [classification+'softmax-regression.html',[[1,0,3],[2,0,1]]],
 [classification+'classification.html',[[1,0,1],[23,0,2]]],
 [models+'ordinary-least-squares',[[0,0,2]]],
 [models+'ridge-regression-and-classification',[[0,0,1],[1,0,1]]],
 [models+'lasso',[[0,0,2],[1,0,1]]],
 [models+'logistic-regression',[[0,0,2],[1,0,1]]],
 [sk+'cross_validation.html#k-fold',[[0,0,2]]],
 [evaluation+'precision-recall-and-f-measures',[[0,0,1],[1,0,1]]],
 [evaluation+'accuracy-score',[[0,0,1],[1,0,2]]]
];

// A shared fact does not make every sentence in two chapters equivalent.
// The prerequisites are pedagogical judgements for this sample, not facts
// extracted by following an explicit section-number reference.
export const semanticChecks={
 sameFact:[[3,7,'岭回归在拟合目标上加入系数惩罚'],[2,10,'用其余折训练、留出一折评估'],
  [5,11,'查准率与查全率的侧重点']],
 aliases:[[3,'岭回归','ridge regression'],[4,'多项逻辑回归','multinomial logistic regression'],
  [5,'精确率','precision'],[5,'召回率','recall']],
 prior:[[6,7,'残差平方和与带惩罚的拟合目标'],[5,11,'由精确率和召回率理解 F 度量']],
 distinct:[[7,8,'L2 与 L1 正则化'],[1,9,'连续值回归与逻辑回归分类'],
  [5,12,'正类精确率与总体准确率'],[4,9,'多项逻辑回归不是所有逻辑回归形式的同义词']]
};

const course='监督学习中的回归、分类与模型评估';
const goal='结合两本教材，比较线性模型的预测目标与正则化方法，说明如何用交叉验证和分类指标评估模型。';
async function readJSON(file){
 try{return JSON.parse(await readFile(file,'utf8'))}
 catch(error){if(error.code!=='ENOENT')throw error}
}
export function check(book){
 assert.equal(book.course,course);
 assert.equal(book.goal,goal);
 assert.equal(book.sources.length,selections.length);
 for(const [i,row] of book.sources.entries()){
  assert.equal(row.url,selections[i][0]);
  assert.equal(row.material,books[Number(row.url.startsWith(sk))]);
  assert.ok(row.section&&row.text.length>=30&&row.text.length<650,row.url);
  assert.equal(sha(row.text),row.sha256,row.url);
  assert.ok(row.text.split('\n').every(p=>/[。.！!?？]$/u.test(p)),row.url);
 }
 for(const [id,zh,en] of semanticChecks.aliases){
  const {text}=book.sources[id-1];
  assert.ok(text.includes(zh)&&text.includes(en),zh);
 }
 for(const [a,b] of semanticChecks.sameFact){
  assert.notEqual(book.sources[a-1].text,book.sources[b-1].text);
  assert.notEqual(book.sources[a-1].material,book.sources[b-1].material);
 }
}

async function prepare(){
 const saved=await readJSON(join(local,'studio-books','learning.json'));
 const cached=new Map(saved?.sources.map(row=>[row.url,row]));
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const pages=new Map(),sources=[];
 try{
  const page=await browser.newPage();
  await page.route('**/*',route=>route.abort());
  for(const [url,parts] of selections){
   const english=url.startsWith(sk),material=books[Number(english)];
   const [address,anchor]=url.split('#');
   let lesson=cached.get(url);
   if(lesson)assert.equal(sha(lesson.text),lesson.sha256,url);
   else{
    if(!pages.has(address)){
     const response=await fetch(address,{signal:AbortSignal.timeout(30_000),redirect:'error'});
     assert.equal(response.status,200,address);
     pages.set(address,await response.text());
    }
    lesson=await page.evaluate(({html,anchor})=>{
     const doc=new DOMParser().parseFromString(html,'text/html');
     const main=anchor?doc.getElementById(anchor):doc.querySelector('main,[role=main]');
     if(!main)throw Error('Missing public section '+anchor);
     main.querySelectorAll('script,style,nav,aside,pre,table,.cell-output,.headerlink,.anchorjs-link,.quarto-title-meta,svg').forEach(el=>el.remove());
     const clean=el=>el.textContent.replace(/\s+/gu,' ').trim();
     const section=clean(main.querySelector('h1,h2,h3,h4,h5,h6'));
     return {section,text:Array.from(main.querySelectorAll('p'),clean).filter(Boolean).join('\n')};
    },{html:pages.get(address),anchor});
   }
   const paragraphs=lesson.text.split('\n');
   const splitter=new Intl.Segmenter(english?'en':'zh',{granularity:'sentence'});
   const text=parts.map(([paragraph,start,count])=>{
    const original=paragraphs[paragraph],segments=Array.from(splitter.segment(original),s=>s.segment);
    assert.ok(start+count<=segments.length,url+' paragraph '+paragraph);
    const excerpt=segments.slice(start,start+count).join('').trim();
    assert.ok(original.includes(excerpt));
    return excerpt;
   }).join('\n');
   sources.push({material,section:lesson.section,text,url,sha256:sha(text)});
  }
  return {course,goal,sources};
 }finally{await browser.close()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const command=process.argv[2]??'--check';
 assert.ok(['--download-public','--check'].includes(command),'Use --download-public or --check');
 const existing=await readJSON(destination);
 const book=command==='--download-public'?await prepare():existing;
 assert.ok(book,'Run with --download-public to prepare the public material first');
 check(book);
 if(existing)assert.deepEqual(book,existing,'Public source drifted. Keep the reviewed local copy.');
 else{
  await mkdir(directory,{recursive:true});
  await writeFile(destination,JSON.stringify(book,null,2)+'\n',{flag:'wx'});
 }
 for(const [i,{section,text,sha256}] of book.sources.entries())console.log(i+1,section,text.length,sha256.slice(0,12));
}
