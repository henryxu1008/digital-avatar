import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {env,request} from './managed-skill-fixture.mjs';

test('school routing dialog recovers a lost response after close and reload without dispatching twice', {timeout:180000},async t=>{
 const actor='probe-admin',perms=['models:manage'];
 const {pool,connectionString}=await teachingDatabase(t);await migrate(pool);
 const snap=teachingSnapshot();snap.accounts.push({id:actor,name:'验收管理员',role:'管理端',oidcSubject:'probe',oidcPermissions:perms,enabled:true});
 await replaceRoster(pool,snap);
 const api=createTeachingApp(pool,()=>({iss:snap.iss,sub:actor,role:'管理端',courseIds:[],permissions:perms}),snap.iss);
 const db=await teachingTestWallet(t);
 let count=0,trialId='',release,entered;const started=new Promise(r=>entered=r),hold=new Promise(r=>release=r);
 t.after(()=>release());
 const gateway=createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},accountingPool:async()=>pool,redis:db,fetcher:async()=>{count++;entered();await hold;
  return Response.json({choices:[{message:{content:'已核对的隔离回答'},finish_reason:'length'}],usage:{prompt_tokens:3,completion_tokens:1}});
 }});
 t.after(()=>gateway.close());const call=body=>gateway(request('管理端',actor,body,perms));
 const model={id:17,provider:'OpenAI',name:'fixture-model',inputRate:'2',outputRate:'3'};
 assert.equal((await call({action:'provider-save',owner:actor,provider:'OpenAI',apiKey:'isolated-fixture-only'})).status,200);
 assert.equal((await call({action:'platform-model-sync',requestId:randomUUID(),expectedRevision:0,models:[model],editor:[{id:model.id,name:model.name,provider:model.provider,enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://api.openai.com/v1'},pointRates:{inputRate:'2',outputRate:'3'}}]})).status,200);
 assert.equal((await call({action:'platform-workspace-publish',expectedRevision:1,requestId:randomUUID(),routing:{automaticRouting:false,defaultModelId:17,scenes:{},sensitiveCourseIds:[],localEndpoints:{},restrictUsers:false,allowedUserIds:[]}})).status,200);
 const site=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});t.after(()=>browser.close());
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});page.setDefaultTimeout(20000);
 let trialAttempts=0,lookups=0,dropInbound=false,withheld;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==origin)return route.abort();
  if(r.isNavigationRequest()){const response=await route.fetch();return route.fulfill({response,body:(await response.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
  if(!u.pathname.startsWith('/api/'))return route.continue();
  if(u.pathname==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'school-test',expiresAt:Math.floor(Date.now()/1000)+240}});
  assert.equal(r.headers()['x-school-session'],'school-test');assert.ok(!r.headers().authorization);
  if(u.pathname==='/api/teaching/v1/me'){const res=await api.request(u.pathname+u.search,{headers:{'X-Teaching-Format':'2'}});return route.fulfill({status:res.status,json:await res.json()})}
  if(u.pathname==='/api/skill-gateway'){const b=r.postDataJSON();if(b.action==='provider-trial'){trialAttempts++;trialId=b.id;assert.equal(b.revision,2);assert.equal(b.modelId,17);if(dropInbound){withheld=b;return route.abort('connectionreset')}}
   if(b.action==='provider-trial-status'){lookups++;assert.equal(b.id,trialId)}
   const res=await call(b);if(b.action==='provider-trial'&&trialAttempts===1){assert.equal(res.status,200);return route.abort('connectionreset')}
   return route.fulfill({status:res.status,json:res.body})}
  if(u.pathname==='/api/school/changes')return route.fulfill({status:204});
  if(u.pathname==='/api/account-credits')return route.fulfill({json:{balance:0,pending:false,accountId:actor,entries:[]}});
  return route.fulfill({status:503,json:{error:'未启用的隔离服务'}});
 });
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('场景路由'));
 const button=s=>page.getByRole('button',{name:s,exact:true}),dialog=page.getByRole('dialog',{name:'路由与回答测试'});
 await button('路由与回答测试').click({timeout:60000});await dialog.getByRole('button',{name:'发送测试并查看回答'}).click();
 await Promise.race([started,new Promise((_,rej)=>{const h=setTimeout(()=>rej(Error('fixture provider not reached')),18000);h.unref()})]);
 await dialog.getByRole('button',{name:'关闭',exact:true}).click();await dialog.waitFor({state:'hidden'});
 const lost=page.waitForEvent('requestfailed',r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON()?.action==='provider-trial');release();await lost;
 await page.reload();await button('路由与回答测试').click({timeout:60000});await dialog.getByRole('button',{name:'核对此次服务端回执'}).click();
 await dialog.getByText('已核对的隔离回答',{exact:true}).waitFor();await dialog.getByText(/输入 3 \/ 输出 1 tokens/).waitFor();
 await dialog.getByText('回答因长度上限截断，未自动续写。',{exact:true}).waitFor();
 // An outbound POST never arrived. Status stays read-only until the user explicitly seals that ID.
 await dialog.getByRole('button',{name:'开始另一项测试'}).click();dropInbound=true;
 const missing=page.waitForEvent('requestfailed',r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON()?.action==='provider-trial');
 await dialog.getByRole('button',{name:'发送测试并查看回答'}).click();await missing;
 await dialog.getByRole('button',{name:'核对此次服务端回执'}).click();await dialog.getByRole('button',{name:'取消尚未送达的试调'}).click();
 await dialog.getByRole('button',{name:'开始另一项测试'}).waitFor();assert.equal((await call(withheld)).body.trialState,'rejected-before-dispatch');
 const calls=await pool.query('SELECT channel, outcome FROM teaching.studio_provider_calls WHERE iss=$1',[env.SKILL_SESSION_ISSUER]);assert.deepEqual(calls.rows,[{channel:'probe',outcome:'validated'}]);
 assert.equal(count,1);assert.equal(trialAttempts,2);assert.equal(lookups,2);assert.deepEqual(errors,[]);
 assert.equal(await page.evaluate(()=>!!localStorage.getItem('digital-avatar-demo-v2')),false);
});
