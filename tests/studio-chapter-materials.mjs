// Optional public curriculum download. Parse inert HTML with Chromium, never
// execute page scripts. Keep the prose and model transcripts out of git.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright';

const catalog={
 python:{url:'https://docs.python.org/zh-cn/3.13/tutorial/index.html',
  course:'Python 3.13 中文教程',goal:'串联从解释器到数据结构、模块、异常处理、标准库与运行环境的学习路径，说明操作条件和局限。'},
 learning:{url:'https://zh.d2l.ai/index.html',
  course:'动手学深度学习',goal:'联系线性回归、分类与多层感知机各节，比较模型选择、训练过程与泛化。'}
};
const units={'linear-regression':'线性回归','linear-classification':'线性分类','multilayer-perceptrons':'多层感知机'};
const destination=process.argv[3];
if(process.argv[2]!=='--download-public'||!destination)throw Error('Use --download-public <local directory>');
const dir=resolve(destination);
await mkdir(dir,{recursive:true});
const hash=value=>createHash('sha256').update(value).digest('hex');
async function download(url){
 const file=join(dir,hash(url)+'.html.txt');
 try{return await readFile(file,'utf8')}catch(error){if(error.code!=='ENOENT')throw error}
 const res=await fetch(url,{signal:AbortSignal.timeout(30000),redirect:'error'});
 assert.equal(res.status,200,url);
 const html=await res.text();
 await writeFile(file,html,{flag:'wx'});
 return html;
}
const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
try{
 const page=await browser.newPage();
 await page.route('**/*',r=>r.abort());
 for(const [key,{url,course,goal}] of Object.entries(catalog)){
  const links=await page.evaluate(({html,key})=>{
   const doc=new DOMParser().parseFromString(html,'text/html');
   return Array.from(doc.querySelectorAll(key==='python'?'li.toctree-l1 > a':'a[href]'),a=>a.getAttribute('href'));
  },{html:await download(url),key});
  const sections=[],seen=new Set();
  for(const link of links){
   const target=new URL(link,url);
   if(target.origin!==new URL(url).origin||target.search||target.hash||seen.has(target.href))continue;
   const unit=target.pathname.match(/^\/chapter_([\w-]+)\/(?!index\.html)[\w-]+\.html$/u)?.[1];
   if(key==='python'?!/^\/zh-cn\/3\.13\/tutorial\/[\w-]+\.html$/u.test(target.pathname):!Object.hasOwn(units,unit))continue;
   seen.add(target.href);
   const {label,text}=await page.evaluate(html=>{
    const doc=new DOMParser().parseFromString(html,'text/html'),main=doc.querySelector('main,[role=main]');
    if(!main)throw Error('Missing lesson');
    main.querySelectorAll('script,style,nav,aside,pre,table,.cell-output,.headerlink,.anchorjs-link,.quarto-title-meta,svg').forEach(e=>e.remove());
    const clean=node=>node.textContent.replace(/\s+/gu,' ').trim();
    const label=clean(main.querySelector('h1'));
    // Include prose throughout every lesson. The Studio sampler, not the
    // downloader, is responsible for choosing the excerpts for inference.
    const text=Array.from(main.querySelectorAll('p'),clean).filter(Boolean).join('\n');
    return {label,text};
   },await download(target.href));
   assert.ok(text.length>=20&&label,target.href);
   const material=(key==='python'?course:units[unit])+'.docx';
   sections.push({material,section:label,text,url:target.href,sha256:hash(text)});
   console.log(key,sections.length,label,text.length);
  }
  assert.ok(sections.length>12);
  await writeFile(join(dir,key+'.json'),JSON.stringify({course,goal,url,sources:sections},null,2)+'\n');
 }
}finally{await browser.close()}
