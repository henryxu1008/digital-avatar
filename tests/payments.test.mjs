import test from 'node:test';
import {AlipaySdk} from 'alipay-sdk';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,createSign,createHmac,createCipheriv} from 'node:crypto';
import {createPaymentService,queryAlipayOrder} from '../server/payments.mjs';

const keys=()=>generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
const sign=(s,k)=>createSign('RSA-SHA256').update(s).end().sign(k,'base64');
const canonical=p=>Object.keys(p).sort().map(k=>k+'='+p[k]).join('&');
test('payment authorization, checkout, signed callbacks and idempotent credit',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'avatar-payment-')),merchant=keys(),platform=keys();
 const env={PAYMENT_DB:join(dir,'orders.sqlite'),PAYMENT_PUBLIC_ORIGIN:'https://example.com',PLATFORM_ORIGIN:'https://example.com',
  PAYMENT_CONFIG_KEY:Buffer.alloc(32,7).toString('base64'),SKILL_SESSION_SECRET:'test-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'audience',
  SKILL_REDIS_URL:'https://redis.example',SKILL_REDIS_TOKEN:'test',PAYMENT_WALLET_READY:'true',
  PAY_ALIPAY_APP_ID:'app',PAY_ALIPAY_SELLER_ID:'seller',PAY_ALIPAY_PRIVATE_KEY:merchant.privateKey,PAY_ALIPAY_PUBLIC_KEY:platform.publicKey,
  PAY_WECHAT_APP_ID:'wxapp',PAY_WECHAT_MCH_ID:'mch',PAY_WECHAT_SERIAL:'merchant-serial',PAY_WECHAT_PRIVATE_KEY:merchant.privateKey,
  PAY_WECHAT_PLATFORM_SERIAL:'platform-serial',PAY_WECHAT_PLATFORM_KEY:platform.publicKey,PAY_WECHAT_API_V3_KEY:'0123456789abcdef0123456789abcdef'};
 const balances=new Map(),credited=new Map(),ledgers=new Map();let failCredit=false,failNext=false,badQuery=false;
 const redis=async ([op,...args])=>{
  if(op==='GET')return balances.get(args[0])||null;
  if(op==='MGET')return args.map(k=>credited.get(k)??null);
  if(op==='LLEN')return (ledgers.get(args[0])||[]).length;
  if(op==='LRANGE')return (ledgers.get(args[0])||[]).slice(Number(args[1]),Number(args[2])+1);
  if(op==='EVAL'){if(failCredit)throw Error('redis offline');const [,n,w,marker,ledger]=args,[units,entry]=args.slice(-2);assert.ok([3,4].includes(n));
   if(credited.has(marker))return 0;credited.set(marker,entry);balances.set(w,(balances.get(w)||0)+(n===3?1:-1)*Number(units));ledgers.set(ledger,[entry,...(ledgers.get(ledger)||[])]);return 1}
  throw Error('unexpected command');
 };
 const fetcher=async(url,options)=>{if(failNext){failNext=false;throw Error('network timeout')}const response=options?.method==='GET'?{appid:'wxapp',mchid:'mch',trade_state:'SUCCESS',transaction_id:'wx-query-trade',out_trade_no:new URL(url).pathname.split('/').at(-1),amount:{total:1000,currency:'CNY'}}:{code_url:'weixin://wxpay/bizpayurl?pr=test'};
  const raw=JSON.stringify(response),ts=String(Math.floor(Date.now()/1000)),nonce='testnonce';
  return new Response(raw,{headers:{'Wechatpay-Timestamp':ts,'Wechatpay-Nonce':nonce,'Wechatpay-Serial':'platform-serial','Wechatpay-Signature':badQuery?'invalid':sign(ts+'\n'+nonce+'\n'+raw+'\n',platform.privateKey)}})};
 const alipayQuery=async o=>({code:'10000',out_trade_no:o.id,trade_no:'ali-query-trade-'+o.id,total_amount:badQuery?'0.01':'10.00',trade_status:'TRADE_SUCCESS',seller_id:'seller'});
 const svc=await createPaymentService({env,redis,fetcher,alipayQuery});
 const token=(role,sub,permissions=[])=>{const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),p=Buffer.from(JSON.stringify({role,sub,permissions,iss:'issuer',aud:'audience',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return h+'.'+p+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(h+'.'+p).digest('base64url')};
 const visitor=token('访客端','visitor:V001'),other=token('访客端','visitor:V002'),admin=token('管理端','A001',['payments:manage']),finance=token('管理端','A002',['payments:manage','payments:finance']);
 const api=(auth,body)=>svc.handle({method:'POST',path:'/api/payments',headers:{authorization:'Bearer '+auth},raw:JSON.stringify(body)});
 try{
  assert.equal((await api(visitor,{op:'admin-state'})).status,403);
  assert.equal((await api('invalid',{op:'state'})).status,401);
  assert.equal((await api(visitor,{op:'create',channel:'alipay',packageId:'basic',requestId:'1234567890123456'})).status,503);
  const version=(await api(admin,{op:'admin-state'})).data.configVersion;
  assert.equal((await api(admin,{op:'save',version,config:{channels:{alipay:true,wechat:true},packages:[{id:'basic',name:'基础',fen:1000,points:1000}]}})).status,200);
  assert.equal((await api(visitor,{op:'save-merchant',channel:'alipay',fields:{PAY_ALIPAY_APP_ID:'x'}})).status,403);
  assert.equal((await api(admin,{op:'save',version,config:{channels:{alipay:true,wechat:true},packages:[{id:'basic',name:'基础',fen:1000,points:1000}]}})).status,409);
  const saved=await api(admin,{op:'save-merchant',channel:'alipay',fields:{PAY_ALIPAY_APP_ID:'app',PAY_ALIPAY_PRIVATE_KEY:merchant.privateKey}});assert.equal(saved.status,200);assert.equal(saved.data.credentialEditing,true);assert.ok(!JSON.stringify(saved).includes('PRIVATE KEY'));
  assert.equal((await api(admin,{op:'save-merchant',channel:'alipay',fields:{PAY_ALIPAY_PRIVATE_KEY:'invalid'}})).status,400);
  const create={op:'create',channel:'alipay',packageId:'basic',requestId:'1234567890123456'};
  const custom={op:'create',channel:'alipay',customFen:1234,requestId:'custom-request-123456'};
  const customOrder=await api(visitor,custom);assert.equal(customOrder.status,200);assert.equal(customOrder.data.order.fen,1234);assert.equal(customOrder.data.order.points,1234);
  assert.equal((await api(visitor,custom)).data.order.id,customOrder.data.order.id);
  assert.equal((await api(visitor,{...custom,customFen:1235})).status,409);
  for(const customFen of [0,99,100001,100.5,'100'])assert.equal((await api(visitor,{...custom,customFen,requestId:'invalid-custom-123456'})).status,400);
  assert.equal((await api(visitor,{...custom,packageId:'basic',requestId:'mixed-custom-1234567'})).status,400);
  const current=(await api(admin,{op:'admin-state'})).data;
  assert.equal((await api(admin,{op:'save',version:current.configVersion,config:{...current.config,custom:{enabled:true,minFen:100,maxFen:100,pointsPerYuan:0}}})).status,400);
  const first=await api(visitor,create);assert.equal(first.status,200);const order=first.data.order;
  assert.match(order.checkout.url,/openapi.alipay.com/);assert.equal((await api(visitor,create)).data.order.id,order.id);
  assert.equal((await api(other,{op:'order',id:order.id})).status,404);
  const notify={app_id:'app',seller_id:'seller',trade_status:'TRADE_SUCCESS',trade_no:'trade-1',out_trade_no:order.id,total_amount:'10.00'};
  const callback=async p=>{const signed={...p,sign_type:'RSA2',sign:sign(canonical(p),platform.privateKey)};
   return svc.handle({method:'POST',path:'/api/payments/notify/alipay',headers:{},raw:new URLSearchParams(signed).toString()})};
  assert.equal((await callback({...notify,total_amount:'0.01'})).status,400);
  assert.equal((await callback(notify)).status,200);assert.equal((await callback(notify)).status,200);
  assert.equal((await api(visitor,{op:'state'})).data.balance,1000);assert.equal(credited.size,1);
  assert.equal((await api(visitor,{op:'refund-request',id:order.id,reason:'重复充值'})).status,200);
  assert.equal((await api(other,{op:'refund-request',id:order.id,reason:'test'})).status,404);
  assert.equal((await api(admin,{op:'review-refund',id:order.id,decision:'forwarded',note:'交财务核对'})).status,200);
  const record={op:'record-refund',id:order.id,reference:'FIN_123',note:'已核对外部账单和钱包',confirmed:true};
  assert.equal((await api(admin,record)).status,403);assert.equal((await api(finance,{...record,confirmed:false})).status,400);
  assert.equal((await api(finance,record)).status,409);
  const wx=await api(visitor,{...create,channel:'wechat',requestId:'abcdefghijklmnop'});assert.equal(wx.status,200);assert.match(wx.data.order.checkout.qr,/^data:image/);
  const resource={algorithm:'AEAD_AES_256_GCM',nonce:'123456789012',associated_data:'transaction'};
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(env.PAY_WECHAT_API_V3_KEY),Buffer.from(resource.nonce));cipher.setAAD(Buffer.from(resource.associated_data));
  const payload=JSON.stringify({appid:'wxapp',mchid:'mch',trade_state:'SUCCESS',transaction_id:'wxtrade',out_trade_no:wx.data.order.id,amount:{total:1000,currency:'CNY'}});
  resource.ciphertext=Buffer.concat([cipher.update(payload),cipher.final(),cipher.getAuthTag()]).toString('base64');
  const raw=JSON.stringify({resource}),ts=String(Math.floor(Date.now()/1000)),nonce='nonce';
  const headers={'wechatpay-timestamp':ts,'wechatpay-nonce':nonce,'wechatpay-serial':'platform-serial','wechatpay-signature':sign(ts+'\n'+nonce+'\n'+raw+'\n',platform.privateKey)};
  assert.equal((await svc.handle({method:'POST',path:'/api/payments/notify/wechat',headers:{...headers,'wechatpay-signature':'bad'},raw})).status,400);
  failCredit=true;assert.equal((await svc.handle({method:'POST',path:'/api/payments/notify/wechat',headers,raw})).status,503);
  failCredit=false;assert.equal((await api(admin,{op:'retry-credit',id:wx.data.order.id})).status,200);
  assert.equal((await svc.handle({method:'POST',path:'/api/payments/notify/wechat',headers,raw})).status,200);
  failNext=true;const uncertain={...create,channel:'wechat',requestId:'uncertain-request-123'};
  assert.equal((await api(visitor,uncertain)).status,503);
  const pending=(await api(visitor,{op:'state'})).data.orders.find(o=>o.channel==='wechat'&&o.status==='pending');assert.ok(pending);
  assert.equal((await api(other,{op:'resume',id:pending.id})).status,404);
  assert.equal((await api(visitor,{op:'resume',id:pending.id})).data.order.id,pending.id);
  assert.equal((await api(visitor,uncertain)).data.order.id,pending.id);
  for(let i=0;i<22;i++)assert.equal((await api(visitor,{...create,requestId:'pagination-test-'+String(i).padStart(4,'0')})).status,200);
  const page1=(await api(admin,{op:'admin-state',status:'pending'})).data,page2=(await api(admin,{op:'admin-state',status:'pending',page:2})).data;
  assert.equal(page1.orders.length,20);assert.ok(page2.orders.length>0);assert.ok(page2.orders.every(o=>o.status==='pending'));
  assert.equal((await api(admin,{op:'admin-state',query:order.id})).data.total,1);
  assert.equal((await api(visitor,{op:'state',page:2})).data.page,2);
  const ledger=(await api(visitor,{op:'ledger',page:1})).data;assert.equal(ledger.total,2);assert.equal(ledger.owner,'visitor:V001');
  assert.equal((await api(other,{op:'ledger'})).data.total,0);
  const state=(await api(visitor,{op:'state'})).data;assert.equal(state.balance,2000);assert.equal(state.ledger.length,2);
  const aliCheck=(await api(visitor,{...create,requestId:'alipay-query-123456'})).data.order;
  assert.equal((await api(other,{op:'check',id:aliCheck.id})).status,404);
  const checked=await api(visitor,{op:'check',id:aliCheck.id});assert.equal(checked.data.order.status,'credited');
  const wxCheck=(await api(visitor,{...create,channel:'wechat',requestId:'wechat-query-123456'})).data.order;
  const checkedWx=await api(admin,{op:'reconcile',id:wxCheck.id});assert.equal(checkedWx.data.order.status,'credited');
  const invalid=(await api(visitor,{...create,requestId:'bad-query-12345678'})).data.order;badQuery=true;
  assert.equal((await api(visitor,{op:'check',id:invalid.id})).status,502);badQuery=false;
  assert.equal((await api(visitor,{op:'state'})).data.balance,4000);
  const settings=(await api(admin,{op:'admin-state'})).data;
  assert.equal((await api(admin,{op:'save',version:settings.configVersion,config:{...settings.config,custom:{enabled:true,minFen:100,maxFen:50000,pointsPerYuan:25}}})).status,200);
  const changed=await api(visitor,{...custom,customFen:199,requestId:'custom-new-rate-123456'});
  assert.equal(changed.data.order.points,49);
  assert.equal((await api(visitor,custom)).data.order.points,1234);
  const updated=(await api(admin,{op:'admin-state'})).data;
  assert.equal((await api(admin,{op:'save',version:updated.configVersion,config:{...updated.config,custom:{...updated.config.custom,enabled:false}}})).status,200);
  assert.equal((await api(visitor,{...custom,requestId:'custom-disabled-123456'})).status,400);
  const receipt={op:'refund-receipt',id:order.id,channel:'alipay',fen:1000,reference:'EXT_123',confirmed:true};
  const reverse={op:'reverse-refund',id:order.id,points:1000,confirmed:true};
  assert.equal((await api(admin,receipt)).status,403);
  assert.equal((await api(finance,{...receipt,fen:999})).status,400);
  assert.equal((await api(finance,reverse)).status,409);
  assert.equal((await api(finance,receipt)).status,200);
  assert.equal((await api(finance,record)).status,409);
  assert.equal((await api(admin,reverse)).status,403);
  assert.equal((await api(finance,{...reverse,confirmed:false})).status,400);
  assert.equal((await api(finance,reverse)).status,200);
  const marker='payment:reversed:'+order.id,proof=credited.get(marker);
  credited.delete(marker);
  assert.equal((await api(finance,record)).status,409);
  credited.set(marker,proof);
  assert.equal((await api(finance,record)).status,200);
  assert.equal((await api(finance,record)).status,200);
  assert.equal((await api(finance,{...record,reference:'FIN_DIFFERENT'})).status,409);
  const customerOrder=(await api(visitor,{op:'order',id:order.id})).data.order;
  assert.equal(customerOrder.refund.status,'recorded');
  assert.equal(customerOrder.refund.note,undefined);assert.equal(customerOrder.finance,undefined);assert.equal(customerOrder.external,undefined);
  assert.equal((await api(visitor,{op:'state'})).data.balance,3000);
 }finally{svc.close();await rm(dir,{recursive:true,force:true})}
});

test('Alipay SDK query requires signed responses',async()=>{
 const merchant=keys(),platform=keys(),env={PAY_ALIPAY_APP_ID:'app',PAY_ALIPAY_PRIVATE_KEY:merchant.privateKey,PAY_ALIPAY_PUBLIC_KEY:platform.publicKey};
 const order={id:'a'.repeat(32)},body=JSON.stringify({code:'10000',out_trade_no:order.id,trade_no:'trade',total_amount:'10.00',trade_status:'TRADE_SUCCESS'});
 const sdk=new AlipaySdk({appId:'app',privateKey:merchant.privateKey,keyType:'PKCS8',alipayPublicKey:platform.publicKey});
 const response=signature=>JSON.stringify({alipay_trade_query_response:JSON.parse(body),sign:signature});
 const signature=sign(body,platform.privateKey);
 assert.doesNotThrow(()=>sdk.checkResponseSign(response(signature),'alipay_trade_query_response',signature));
 assert.throws(()=>sdk.checkResponseSign(response('invalid'),'alipay_trade_query_response','invalid'));
 const original=AlipaySdk.prototype.exec;
 try{AlipaySdk.prototype.exec=async function(method,params,options){
  assert.equal(method,'alipay.trade.query');assert.equal(params.bizContent.outTradeNo,order.id);assert.equal(options.validateSign,true);
  assert.ok(this.config.alipayPublicKey);return JSON.parse(body);
 };assert.equal((await queryAlipayOrder(order,env)).trade_status,'TRADE_SUCCESS')}
 finally{AlipaySdk.prototype.exec=original}
});
