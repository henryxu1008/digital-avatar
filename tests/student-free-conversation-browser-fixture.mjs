import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';

export async function freeBrowser(t,f,{dropKnowledge=false,dropMemory=false,schoolTransport}={}){
 const site=await createServer({cacheDir:'node_modules/.vite-school-free-reply-'+(f.sub.startsWith('T')?'teacher':'student'),server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
 (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});t.after(()=>browser.close());
 const state={dropKnowledge,dropMemory,submitted:0};
 const failures=[],network=[];
 const check=async(page,text)=>{try{await page.getByText(text,{exact:true}).waitFor()}catch(e){throw Error(e.message+'; diagnostics='+JSON.stringify({lastToast:await page.evaluate(()=>window.__freeLastToast),network:network.slice(-25)}))}};
 async function openPage(sub,hash,width=1350){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844}});page.setDefaultTimeout(18000);page.setDefaultNavigationTimeout(85000);
  page.on('pageerror',e=>failures.push(e.message));
  await page.addInitScript(()=>{const o=new MutationObserver(()=>{const msg=document.querySelector('.toast')?.textContent;if(msg)window.__freeLastToast=msg});o.observe(document,{subtree:true,childList:true,characterData:true})});
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname,headers=req.headers();
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const result=await route.fetch(),html=await result.text();
    return route.fulfill({response:result,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session'&&!schoolTransport)return route.fulfill({json:{authenticated:true,sessionTag:'free-test',expiresAt:Math.floor(Date.now()/1000)+600}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/skill-gateway'&&req.method()==='POST'){
    if(schoolTransport)return route.fulfill({status:503,json:{error:'Isolated browser fixture'}});
    const body=req.postDataJSON();
    if(body.action==='memory'){
     try{
      const result=await f.mem(sub,body.op,body);
      if(body.op==='save'&&state.dropMemory){state.dropMemory=false;return route.abort()}
      return route.fulfill({json:result});
     }catch(e){return route.fulfill({status:e.status||500,json:{error:e.message}})}
    }
    if(body.action==='course-ai-studio-batch')return route.fulfill({json:{rows:[]}});
   }
   if(!path.startsWith('/api/teaching/')&&!(schoolTransport&&path==='/api/school/session'))return route.fulfill({status:503,json:{}});
   const forward=Object.fromEntries(Object.entries(headers).filter(([h])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256','x-school-session'].includes(h)));
   let response;
   try{
    response=await fetch((schoolTransport?.origin||f.api.origin)+path+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,headers:{
     ...forward,origin:f.api.env.PLATFORM_ORIGIN,...(schoolTransport?schoolTransport.credentials(sub):{authorization:f.api.authorization(sub)})}});
   }catch{
    // The disposable server may close before the browser's last refresh.
    // A failed forward remains a failed read/write, never mock success.
    return route.fulfill({status:503,json:{error:'临时校园服务不可用。'}});
   }
   const bytes=Buffer.from(await response.arrayBuffer());if(req.method()!=='GET'||!response.ok)network.push([req.method(),path,response.status,...(!response.ok?[bytes.toString().slice(0,100)]:[])]);
   if(req.method()==='POST'&&path.endsWith('/messages'))state.submitted++;
   if(req.method()==='POST'&&path.endsWith('/resources')&&response.ok&&state.dropKnowledge&&req.postDataJSON()?.kind==='knowledge'){state.dropKnowledge=false;return route.abort()}
   return route.fulfill({status:response.status,body:bytes,contentType:response.headers.get('content-type')||'application/json'});
  });
  await page.goto(origin+'/#/'+hash.split('/').map(encodeURIComponent).join('/'),{waitUntil:'domcontentloaded'});
  return page;
 }
 return {openPage,check,state:Object.assign(state,{failures,network})};
}
