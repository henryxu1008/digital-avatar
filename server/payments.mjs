import {createHash,createHmac,createSign,createVerify,createDecipheriv,createCipheriv,createPrivateKey,createPublicKey,randomBytes,timingSafeEqual} from 'node:crypto';
import {redisClient,authenticate} from './skill-gateway.mjs';
import QRCode from 'qrcode';
import {AlipaySdk} from 'alipay-sdk';

const fail=(status,message)=>Object.assign(Error(message),{status});
const keyText=v=>(v||'').replace(/\\n/g,'\n');
const hex=()=>randomBytes(16).toString('hex');
const rsaSign=(text,key)=>createSign('RSA-SHA256').update(text).end().sign(keyText(key),'base64');
function rsaVerify(text,signature,key){
 try{return createVerify('RSA-SHA256').update(text).end().verify(keyText(key),signature,'base64')}catch{return false}
}
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y)}
export function paymentActor(headers,env){
 if(env.SCHOOL_OIDC_ISSUER){
  const actor=authenticate({headers},env);
  if(actor.role!=='管理端')throw fail(403,'此账号未授权支付管理。');
  return actor;
 }
 const token=(headers.authorization||'').replace(/^Bearer /,'')||
  (headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('skill_session='))?.slice(14);
 if(!token||!env.SKILL_SESSION_SECRET||!env.SKILL_SESSION_ISSUER||!env.SKILL_SESSION_AUDIENCE)throw fail(401,'请使用平台服务端登录会话。');
 try{
  const [h,p,s,...extra]=token.split('.'),head=JSON.parse(Buffer.from(h,'base64url')),c=JSON.parse(Buffer.from(p,'base64url'));
  const sig=createHmac('sha256',env.SKILL_SESSION_SECRET).update(h+'.'+p).digest();
  if(extra.length||head.alg!=='HS256'||!equal(sig,Buffer.from(s,'base64url'))||c.iss!==env.SKILL_SESSION_ISSUER||
   c.aud!==env.SKILL_SESSION_AUDIENCE||!Number.isSafeInteger(c.exp)||c.exp<=Date.now()/1000||
   !['访客端','管理端'].includes(c.role)||typeof c.sub!=='string'||!/^[-\w.:]{1,128}$/.test(c.sub)||
   c.role==='访客端'&&!c.sub.startsWith('visitor:'))throw Error();
  return c;
 }catch{throw fail(401,'登录会话无效或已过期。')}
}
function merchantReady(env,channel){
 if(channel==='wechat')return ['PAY_WECHAT_APP_ID','PAY_WECHAT_MCH_ID','PAY_WECHAT_SERIAL','PAY_WECHAT_PRIVATE_KEY','PAY_WECHAT_PLATFORM_SERIAL','PAY_WECHAT_PLATFORM_KEY','PAY_WECHAT_API_V3_KEY'].every(k=>!!env[k])&&Buffer.byteLength(env.PAY_WECHAT_API_V3_KEY)===32;
 return ['PAY_ALIPAY_APP_ID','PAY_ALIPAY_SELLER_ID','PAY_ALIPAY_PRIVATE_KEY','PAY_ALIPAY_PUBLIC_KEY'].every(k=>!!env[k]);
}
function notifyBase(env){
 try{const u=new URL(env.PAYMENT_PUBLIC_ORIGIN);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error();return u.origin}catch{return ''}
}
function alipaySignText(params){
 return Object.keys(params).filter(k=>params[k]!==''&&params[k]!==undefined).sort().map(k=>k+'='+params[k]).join('&');
}
export function verifyAlipay(raw,env){
 const form=new URLSearchParams(raw),p=Object.fromEntries(form);
 if([...form.keys()].length!==new Set(form.keys()).size||p.sign_type!=='RSA2'||!rsaVerify(alipaySignText(Object.fromEntries(Object.entries(p).filter(([k])=>k!=='sign'&&k!=='sign_type'))),p.sign,env.PAY_ALIPAY_PUBLIC_KEY))throw fail(400,'支付宝通知验签失败');
 if(p.app_id!==env.PAY_ALIPAY_APP_ID||p.seller_id!==env.PAY_ALIPAY_SELLER_ID||!['TRADE_SUCCESS','TRADE_FINISHED'].includes(p.trade_status)||!p.trade_no||!/^\d+(\.\d{1,2})?$/.test(p.total_amount||''))throw fail(400,'支付宝通知信息无效');
 const [yuan,fraction='']=p.total_amount.split('.');
 return {id:p.out_trade_no,reference:p.trade_no,fen:Number(yuan)*100+Number(fraction.padEnd(2,'0'))};
}
export function verifyWechat(headers,raw,env,now=Date.now()){
 const ts=headers['wechatpay-timestamp'],nonce=headers['wechatpay-nonce'],serial=headers['wechatpay-serial'],signature=headers['wechatpay-signature'];
 if(!ts||!nonce||serial!==env.PAY_WECHAT_PLATFORM_SERIAL||!signature||!/^\d+$/.test(ts)||Math.abs(now/1000-Number(ts))>300||
  !rsaVerify(ts+'\n'+nonce+'\n'+raw+'\n',signature,env.PAY_WECHAT_PLATFORM_KEY))throw fail(400,'微信通知验签失败');
 try{
  const {resource}=JSON.parse(raw),data=Buffer.from(resource.ciphertext,'base64');
  if(resource.algorithm!=='AEAD_AES_256_GCM'||data.length<16)throw Error();
  const d=createDecipheriv('aes-256-gcm',Buffer.from(env.PAY_WECHAT_API_V3_KEY),Buffer.from(resource.nonce));
  d.setAuthTag(data.subarray(-16));d.setAAD(Buffer.from(resource.associated_data||''));
  const p=JSON.parse(Buffer.concat([d.update(data.subarray(0,-16)),d.final()]).toString());
  if(p.appid!==env.PAY_WECHAT_APP_ID||p.mchid!==env.PAY_WECHAT_MCH_ID||p.trade_state!=='SUCCESS'||p.amount.currency!=='CNY'||!p.transaction_id||!Number.isSafeInteger(p.amount.total))throw Error();
  return {id:p.out_trade_no,reference:p.transaction_id,fen:p.amount.total};
 }catch{throw fail(400,'微信通知信息无效')}
}
function alipayCheckout(order,env){
 const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date());
 const p={app_id:env.PAY_ALIPAY_APP_ID,method:'alipay.trade.page.pay',format:'JSON',charset:'utf-8',sign_type:'RSA2',timestamp:stamp,version:'1.0',
  notify_url:notifyBase(env)+'/api/payments/notify/alipay',
  return_url:notifyBase(env)+'/visitor',
  biz_content:JSON.stringify({out_trade_no:order.id,product_code:'FAST_INSTANT_TRADE_PAY',subject:'数字分身平台积分充值',total_amount:(order.fen/100).toFixed(2),timeout_express:'30m'})};
 p.sign=rsaSign(alipaySignText(p),env.PAY_ALIPAY_PRIVATE_KEY);
 return {url:'https://openapi.alipay.com/gateway.do?'+new URLSearchParams(p)};
}
export async function queryAlipayOrder(order,env){
 const sdk=new AlipaySdk({appId:env.PAY_ALIPAY_APP_ID,privateKey:keyText(env.PAY_ALIPAY_PRIVATE_KEY),
  alipayPublicKey:keyText(env.PAY_ALIPAY_PUBLIC_KEY),keyType:keyText(env.PAY_ALIPAY_PRIVATE_KEY).includes('BEGIN RSA PRIVATE KEY')?'PKCS1':'PKCS8',
  signType:'RSA2',camelcase:false,timeout:10000});
 return await sdk.exec('alipay.trade.query',{bizContent:{outTradeNo:order.id}},{validateSign:true});
}
async function queryWechatOrder(order,env,fetcher){
 const path='/v3/pay/transactions/out-trade-no/'+order.id+'?mchid='+encodeURIComponent(env.PAY_WECHAT_MCH_ID);
 const ts=String(Math.floor(Date.now()/1000)),nonce=hex(),signature=rsaSign('GET\n'+path+'\n'+ts+'\n'+nonce+'\n\n',env.PAY_WECHAT_PRIVATE_KEY);
 const auth='WECHATPAY2-SHA256-RSA2048 mchid="'+env.PAY_WECHAT_MCH_ID+'",nonce_str="'+nonce+'",timestamp="'+ts+'",serial_no="'+env.PAY_WECHAT_SERIAL+'",signature="'+signature+'"';
 const res=await fetcher('https://api.mch.weixin.qq.com'+path,{method:'GET',headers:{Authorization:auth,Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 const raw=await res.text(),rts=res.headers.get('Wechatpay-Timestamp'),rn=res.headers.get('Wechatpay-Nonce');
 if(!res.ok||!rts||!rn||res.headers.get('Wechatpay-Serial')!==env.PAY_WECHAT_PLATFORM_SERIAL||
  !rsaVerify(rts+'\n'+rn+'\n'+raw+'\n',res.headers.get('Wechatpay-Signature'),env.PAY_WECHAT_PLATFORM_KEY))throw fail(502,'微信查单失败或响应验签失败');
 return JSON.parse(raw);
}
async function wechatCheckout(order,env,fetcher){
 const path='/v3/pay/transactions/native',payload=JSON.stringify({appid:env.PAY_WECHAT_APP_ID,mchid:env.PAY_WECHAT_MCH_ID,
  description:'数字分身平台积分充值',out_trade_no:order.id,time_expire:new Date(Date.parse(order.created)+30*60*1000).toISOString(),notify_url:notifyBase(env)+'/api/payments/notify/wechat',
  amount:{total:order.fen,currency:'CNY'}});
 const ts=String(Math.floor(Date.now()/1000)),nonce=hex(),signature=rsaSign('POST\n'+path+'\n'+ts+'\n'+nonce+'\n'+payload+'\n',env.PAY_WECHAT_PRIVATE_KEY);
 const auth='WECHATPAY2-SHA256-RSA2048 mchid="'+env.PAY_WECHAT_MCH_ID+'",nonce_str="'+nonce+'",timestamp="'+ts+'",serial_no="'+env.PAY_WECHAT_SERIAL+'",signature="'+signature+'"';
 const res=await fetcher('https://api.mch.weixin.qq.com'+path,{method:'POST',headers:{Authorization:auth,Accept:'application/json','Content-Type':'application/json'},body:payload,signal:AbortSignal.timeout(15000)});
 const raw=await res.text(),rts=res.headers.get('Wechatpay-Timestamp'),rn=res.headers.get('Wechatpay-Nonce');
 if(!res.ok||!rts||!rn||res.headers.get('Wechatpay-Serial')!==env.PAY_WECHAT_PLATFORM_SERIAL||
  !rsaVerify(rts+'\n'+rn+'\n'+raw+'\n',res.headers.get('Wechatpay-Signature'),env.PAY_WECHAT_PLATFORM_KEY))throw fail(502,'微信下单失败或响应验签失败');
 const data=JSON.parse(raw);if(typeof data.code_url!=='string'||!data.code_url.startsWith('weixin://'))throw fail(502,'微信未返回支付链接');
 return {qr:await QRCode.toDataURL(data.code_url,{width:260,margin:2})};
}
const creditScript='-- payment-credit\nif redis.call("EXISTS",KEYS[2])==1 then return 0 end\nlocal lt=redis.call("TYPE",KEYS[3]).ok\nif lt~="none" and lt~="list" then return redis.error_reply("invalid ledger type") end\nredis.call("INCRBY",KEYS[1],ARGV[1])\nredis.call("SET",KEYS[2],ARGV[2])\nredis.call("LPUSH",KEYS[3],ARGV[2])\nreturn 1';
const defaultCustom={enabled:true,minFen:100,maxFen:100000,pointsPerYuan:100};
const defaults={channels:{alipay:false,wechat:false},packages:[{id:'basic',name:'基础充值',fen:1000,points:1000}],custom:defaultCustom};
export async function createPaymentService({env=process.env,redis,fetcher=fetch,alipayQuery=queryAlipayOrder}={}){
 if(!env.PAYMENT_DB)return null;
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(env.PAYMENT_DB);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, channel TEXT NOT NULL, fen INTEGER NOT NULL, units INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, reference TEXT UNIQUE, checkout TEXT, created TEXT NOT NULL, UNIQUE(owner,request_id)); CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, event TEXT NOT NULL, time TEXT NOT NULL); CREATE TABLE IF NOT EXISTS merchant_secrets (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS refund_finance_records (order_id TEXT PRIMARY KEY, reference TEXT NOT NULL, note TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS refund_requests (order_id TEXT PRIMARY KEY, reason TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT "", created TEXT NOT NULL);');
 if(!db.prepare('PRAGMA table_info(orders)').all().some(c=>c.name==='package_id'))db.exec('ALTER TABLE orders ADD COLUMN package_id TEXT');
 const secretFields={
  alipay:['PAY_ALIPAY_APP_ID','PAY_ALIPAY_SELLER_ID','PAY_ALIPAY_PRIVATE_KEY','PAY_ALIPAY_PUBLIC_KEY'],
  wechat:['PAY_WECHAT_APP_ID','PAY_WECHAT_MCH_ID','PAY_WECHAT_SERIAL','PAY_WECHAT_PRIVATE_KEY','PAY_WECHAT_PLATFORM_SERIAL','PAY_WECHAT_PLATFORM_KEY','PAY_WECHAT_API_V3_KEY']
 };
 const encryptionKey=()=>{const k=Buffer.from(env.PAYMENT_CONFIG_KEY||'','base64');return k.length===32?k:null};
 function encryptSecrets(value){
  const k=encryptionKey();if(!k)throw fail(503,'服务端未配置支付密钥加密主密钥');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64');
 }
 function decryptSecrets(value){
  const k=encryptionKey();if(!k)throw fail(503,'支付密钥加密主密钥缺失');
  const bytes=Buffer.from(value,'base64'),decipher=createDecipheriv('aes-256-gcm',k,bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
 }
 const savedSecrets=()=>{const row=db.prepare('SELECT value FROM merchant_secrets WHERE id=1').get();return row?decryptSecrets(row.value):{}};
 const initialEnv=env;env={...initialEnv,...savedSecrets()};
 const read=()=>{const r=db.prepare('SELECT value FROM settings WHERE id=1').get();const c=r?JSON.parse(r.value):structuredClone(defaults);return {...c,custom:c.custom||structuredClone(defaultCustom)}};
 const configVersion=()=>createHash('sha256').update(JSON.stringify(read())).digest('hex');
 const byId=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);
 const audit=(actor,event)=>db.prepare('INSERT INTO audit(actor,event,time) VALUES(?,?,?)').run(actor,event,new Date().toISOString());
 const shared=()=>redis||redisClient(env,fetcher);
 const walletReady=()=>!!env.SKILL_REDIS_URL&&!!env.SKILL_REDIS_TOKEN&&env.PAYMENT_WALLET_READY==='true';
 const ready=()=>!!notifyBase(env)&&walletReady();
 const refund=id=>db.prepare('SELECT * FROM refund_requests WHERE order_id=?').get(id);
 const expires=o=>Date.parse(o.created)+30*60*1000;
 const publicRefund=id=>{const r=refund(id);return r?{status:r.status,reason:r.reason}:undefined};
 const publicOrder=o=>({refund:publicRefund(o.id),id:o.id,channel:o.channel,fen:o.fen,points:o.units/10000,name:o.name,status:o.status,created:o.created,expiresAt:expires(o),
  ...(o.status==='pending'&&o.checkout&&Date.now()<expires(o)?{checkout:JSON.parse(o.checkout)}:{})});
 async function settle(o){
  if(o.status!=='paid_pending_credit')return;
  const entry=JSON.stringify({orderId:o.id,owner:o.owner,amount:o.units/10000,channel:o.channel,time:new Date().toISOString()});
  await shared()(['EVAL',creditScript,3,'wallet:units:'+o.owner,'payment:credited:'+o.id,'payment:ledger:'+o.owner,o.units,entry]);
  const changed=db.prepare('UPDATE orders SET status=? WHERE id=? AND status=?').run('credited',o.id,'paid_pending_credit');
  if(changed.changes)audit('payment-service','充值到账 '+o.id);
 }
 const checkoutFlights=new Map(),checks=new Map();
 async function checkProvider(o,actor){
  if(o.status==='paid_pending_credit'){await settle(o);return {...publicOrder(byId(o.id)),providerState:'SUCCESS'}}
  if(!['pending','creation_failed'].includes(o.status))return publicOrder(o);
  if(!merchantReady(env,o.channel))throw fail(503,'商户配置不可用，请联系管理员核对。');
  const now=Date.now(),last=checks.get(o.id)||0;if(now-last<3000)throw fail(429,'请稍后再查询订单。');
  if(checks.size>10000)for(const [id,t] of checks)if(now-t>60000)checks.delete(id);
  checks.set(o.id,now);
  let state,notice;
  if(o.channel==='wechat'){
   const p=await queryWechatOrder(o,env,fetcher);state=p.trade_state;
   if(p.appid!==env.PAY_WECHAT_APP_ID||p.mchid!==env.PAY_WECHAT_MCH_ID||p.out_trade_no!==o.id||
    p.amount?.currency!=='CNY'||p.amount?.total!==o.fen)throw fail(502,'微信查单信息与订单不匹配');
   if(state==='SUCCESS'&&typeof p.transaction_id==='string'&&p.transaction_id)notice={id:o.id,fen:p.amount.total,reference:p.transaction_id};
  }else{
   const p=await alipayQuery(o,env);state=p.trade_status;
   if(p.code!=='10000'||p.out_trade_no!==o.id||p.seller_id&&p.seller_id!==env.PAY_ALIPAY_SELLER_ID||
    !/^\d+(\.\d{1,2})?$/.test(p.total_amount||''))throw fail(502,'支付宝查单失败或订单信息不匹配');
   const [yuan,fraction='']=p.total_amount.split('.'),fen=Number(yuan)*100+Number(fraction.padEnd(2,'0'));
   if(fen!==o.fen)throw fail(502,'支付宝查单金额不匹配');
   if(['TRADE_SUCCESS','TRADE_FINISHED'].includes(state)&&typeof p.trade_no==='string'&&p.trade_no)notice={id:o.id,fen,reference:p.trade_no};
  }
  if(notice)await paid(o.channel,notice);
  else if(['CLOSED','REVOKED','PAYERROR','TRADE_CLOSED','REFUND'].includes(state)){
   const next=state==='REFUND'?'review_required':'closed';
   db.prepare("UPDATE orders SET status=? WHERE id=? AND status IN ('pending','creation_failed')").run(next,o.id);
  }
  audit(actor.sub,'查询充值订单 '+o.id+' '+String(state||'UNKNOWN').slice(0,32));
  return {...publicOrder(byId(o.id)),providerState:state||'UNKNOWN'};
 }
 async function ensureCheckout(o){
  if(o.status!=='pending')throw fail(409,'订单当前不可继续支付');
  if(Date.now()>=expires(o))throw fail(409,'支付入口已过期，请先核对到账状态或联系管理员。');
  if(o.checkout)return publicOrder(o);
  if(!ready()||!read().channels[o.channel]||!merchantReady(env,o.channel))throw fail(503,'支付渠道尚未就绪');
  if(!checkoutFlights.has(o.id)){
   const flight=(async()=>{
    const checkout=o.channel==='alipay'?alipayCheckout(o,env):await wechatCheckout(o,env,fetcher);
    db.prepare('UPDATE orders SET checkout=? WHERE id=?').run(JSON.stringify(checkout),o.id);
   })().finally(()=>checkoutFlights.delete(o.id));
   checkoutFlights.set(o.id,flight);
  }
  await checkoutFlights.get(o.id);return publicOrder(byId(o.id));
 }
 async function paid(channel,notice){
  if(typeof notice.id!=='string'||!/^[a-f0-9]{32}$/.test(notice.id))throw fail(400,'订单号无效');
  const o=byId(notice.id);
  if(!o||o.channel!==channel||o.fen!==notice.fen||o.reference&&o.reference!==notice.reference)throw fail(400,'订单金额或商户订单不匹配');
  if(o.status==='credited')return;
  if(!['pending','creation_failed','paid_pending_credit'].includes(o.status))throw fail(409,'订单状态不可入账');
  db.prepare("UPDATE orders SET status=?,reference=? WHERE id=? AND status IN ('pending','creation_failed')").run('paid_pending_credit',notice.reference,o.id);
  await settle(byId(o.id));
 }
 async function handle({method,path,headers,raw=''}){
  try{
   if(path==='/api/payments/notify/alipay'||path==='/api/payments/notify/wechat'){
    if(method!=='POST')throw fail(405,'请求方式无效');
    const channel=path.endsWith('alipay')?'alipay':'wechat';
    const n=channel==='alipay'?verifyAlipay(raw,env):verifyWechat(headers,raw,env);
    await paid(channel,n);return {status:200,text:channel==='alipay'?'success':'{"code":"SUCCESS","message":"成功"}',type:channel==='alipay'?'text/plain':'application/json'};
   }
   if(path!=='/api/payments')throw fail(404,'接口不存在');
   if(method!=='POST')throw fail(405,'请求方式无效');
   if(!headers.authorization&&(!env.PLATFORM_ORIGIN||headers.origin!==new URL(env.PLATFORM_ORIGIN).origin))throw fail(403,'请求来源无效');
   const actor=paymentActor(headers,env);let b;try{b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))throw Error()}catch{throw fail(400,'请求格式无效')}
   if(b.op==='pricing-basis'){
    if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.includes('models:manage'))throw fail(403,'需要模型管理权限');
    return {status:200,data:{pointsPerYuan:read().custom.pointsPerYuan}};
   }
   const admin=actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.includes('payments:manage');
   if(b.op==='admin-state'||b.op==='save'||b.op==='review-refund'||b.op==='save-merchant'||b.op==='retry-credit'||b.op==='reconcile'||b.op==='record-refund'){
    if(!admin)throw fail(403,'需要支付管理权限');
    if(b.op==='record-refund'){
     if(!actor.permissions.includes('payments:finance'))throw fail(403,'需要财务登记权限');
     const r=refund(b.id);if(!r||r.status!=='forwarded')throw fail(409,'退款申请尚未转交或已登记');
     if(typeof b.reference!=='string'||!/^[-A-Za-z0-9_]{3,100}$/.test(b.reference.trim())||typeof b.note!=='string'||!b.note.trim()||b.note.length>500||b.confirmed!==true)throw fail(400,'请填写财务凭证编号、说明并确认已完成外部处理和钱包核对');
     db.exec('BEGIN IMMEDIATE');try{
      const changed=db.prepare("UPDATE refund_requests SET status='recorded' WHERE order_id=? AND status='forwarded'").run(b.id);if(!changed.changes)throw fail(409,'退款申请状态已变更');
      db.prepare('INSERT INTO refund_finance_records(order_id,reference,note,actor,created) VALUES(?,?,?,?,?)').run(b.id,b.reference.trim(),b.note.trim(),actor.sub,new Date().toISOString());
      audit(actor.sub,'登记财务处理 '+b.id);db.exec('COMMIT');
     }catch(e){db.exec('ROLLBACK');throw e}
    }
    if(b.op==='reconcile'){const o=byId(b.id);if(!o)throw fail(404,'订单不存在');const result=await checkProvider(o,actor);delete result.checkout;return {status:200,data:{order:result}}}
    if(b.op==='retry-credit'){
     const o=byId(b.id);if(!o||o.status!=='paid_pending_credit')throw fail(409,'订单无需重试入账');
     await settle(o);audit(actor.sub,'重试充值入账 '+o.id);
    }
    if(b.op==='save-merchant'){
     if(!['alipay','wechat'].includes(b.channel)||!b.fields||typeof b.fields!=='object')throw fail(400,'渠道配置无效');
     const fields=Object.entries(b.fields).filter(([,v])=>typeof v==='string'&&v.trim());
     if(!fields.length||fields.some(([k,v])=>!secretFields[b.channel].includes(k)||v.length>12000))throw fail(400,'渠道参数无效');
     if(!env.PLATFORM_ORIGIN?.startsWith('https://'))throw fail(400,'商户密钥配置需要 HTTPS');
     const updates=Object.fromEntries(fields.map(([k,v])=>[k,v.trim()]));
     for(const [k,v] of Object.entries(updates)){
      try{
       if(!k.endsWith('_KEY')&&!/^[-A-Za-z0-9_]{1,128}$/.test(v))throw Error();
       if(k.endsWith('_PRIVATE_KEY')&&createPrivateKey(keyText(v)).asymmetricKeyType!=='rsa')throw Error();
       if((k.endsWith('_PUBLIC_KEY')||k.endsWith('_PLATFORM_KEY'))&&createPublicKey(keyText(v)).asymmetricKeyType!=='rsa')throw Error();
       if(k==='PAY_WECHAT_API_V3_KEY'&&Buffer.byteLength(v)!==32)throw Error();
      }catch{throw fail(400,'密钥格式无效：'+k)}
     }
     const next={...savedSecrets(),...updates},encrypted=encryptSecrets(next);
     db.prepare('INSERT OR REPLACE INTO merchant_secrets(id,value) VALUES(1,?)').run(encrypted);
     env={...initialEnv,...next};audit(actor.sub,'更新 '+b.channel+' 商户配置');
    }
    if(b.op==='review-refund'){ 
     const r=refund(b.id);if(!r||r.status!=='requested')throw fail(409,'退款申请不存在或已处理');
     if(!['forwarded','rejected'].includes(b.decision)||typeof b.note!=='string'||!b.note.trim()||b.note.length>500)throw fail(400,'请填写处理说明');
     db.prepare('UPDATE refund_requests SET status=?,note=? WHERE order_id=? AND status=?').run(b.decision,b.note.trim(),b.id,'requested');audit(actor.sub,'处理退款申请 '+b.id+' '+b.decision);
    }
    if(b.op==='save'){
     const c=b.config;
     if(!c||!['alipay','wechat'].every(k=>typeof c.channels?.[k]==='boolean')||!Array.isArray(c.packages)||!c.packages.length||c.packages.length>20||
      c.packages.some(p=>!p||typeof p!=='object')||new Set(c.packages.map(p=>p.id)).size!==c.packages.length||c.packages.some(p=>typeof p.id!=='string'||!/^[-\w]{1,40}$/.test(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>40||!Number.isSafeInteger(p.fen)||p.fen<1||p.fen>10000000||!Number.isSafeInteger(p.points)||p.points<1||p.points>10000000))throw fail(400,'套餐或渠道配置无效');
     const custom=c.custom||defaultCustom;
     if(typeof custom.enabled!=='boolean'||!Number.isSafeInteger(custom.minFen)||custom.minFen<1||
      !Number.isSafeInteger(custom.maxFen)||custom.maxFen<custom.minFen||custom.maxFen>10000000||
      !Number.isSafeInteger(custom.pointsPerYuan)||custom.pointsPerYuan<1||custom.pointsPerYuan>100000||
      Math.floor(custom.minFen*custom.pointsPerYuan/100)<1||Math.floor(custom.maxFen*custom.pointsPerYuan/100)>10000000)
      throw fail(400,'自定义充值范围或兑换比例无效');
     db.exec('BEGIN IMMEDIATE');
     try{
      if(b.version!==configVersion())throw fail(409,'配置已被其他管理员修改，请刷新后重新编辑。');
      const clean={channels:{alipay:c.channels.alipay,wechat:c.channels.wechat},packages:c.packages.map(({id,name,fen,points})=>({id,name:name.trim(),fen,points})),custom:{enabled:custom.enabled,minFen:custom.minFen,maxFen:custom.maxFen,pointsPerYuan:custom.pointsPerYuan}};
      db.prepare('INSERT OR REPLACE INTO settings(id,value) VALUES(1,?)').run(JSON.stringify(clean));audit(actor.sub,'更新支付渠道与套餐');db.exec('COMMIT');
     }catch(e){db.exec('ROLLBACK');throw e}
    }
    const pageSize=20,query=typeof b.query==='string'?b.query.trim().slice(0,100):'',status=['pending','credited','paid_pending_credit','creation_failed','closed','review_required'].includes(b.status)?b.status:'';
    const requested=Number.isSafeInteger(b.page)&&b.page>0?b.page:1;
    const where=" WHERE (?='' OR status=?) AND (?='' OR instr(lower(id),lower(?))>0 OR instr(lower(owner),lower(?))>0)";
    const args=[status,status,query,query,query],total=db.prepare('SELECT count(*) AS n FROM orders'+where).get(...args).n;
    const page=Math.min(requested,Math.max(1,Math.ceil(total/pageSize)));
    return {status:200,data:{canRecordFinance:actor.permissions.includes('payments:finance'),page,pageSize,total,config:read(),configVersion:configVersion(),ready:ready(),credentialEditing:!!encryptionKey()&&!!env.PLATFORM_ORIGIN?.startsWith('https://'),credentialStatus:Object.fromEntries(Object.values(secretFields).flat().map(k=>[k,!!env[k]])),audit:db.prepare('SELECT actor,event,time FROM audit ORDER BY id DESC LIMIT 50').all(),configured:{alipay:merchantReady(env,'alipay'),wechat:merchantReady(env,'wechat')},
     orders:db.prepare('SELECT * FROM orders'+where+' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize).map(o=>({...publicOrder({...o,checkout:null}),refund:refund(o.id)||undefined,finance:actor.permissions.includes('payments:finance')?(db.prepare('SELECT reference,note,actor,created FROM refund_finance_records WHERE order_id=?').get(o.id)||undefined):undefined,owner:o.owner}))}};
   }
   if(actor.role!=='访客端')throw fail(403,'仅访客账户可充值');
   if(b.op==='refund-request'){
    const o=byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    if(o.status!=='credited'||refund(o.id))throw fail(409,'此订单不可申请退款或已申请');
    if(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)throw fail(400,'请填写退款原因');
    db.prepare('INSERT INTO refund_requests(order_id,reason,status,created) VALUES(?,?,?,?)').run(o.id,b.reason.trim(),'requested',new Date().toISOString());audit(actor.sub,'申请退款 '+o.id);
    return {status:200,data:{order:publicOrder(o)}};
   }
   if(b.op==='check'){
    const o=byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    return {status:200,data:{order:await checkProvider(o,actor)}};
   }
   if(b.op==='ledger'){
    if(!walletReady())throw fail(503,'钱包服务尚未就绪');
    const size=20,total=Number(await shared()(['LLEN','payment:ledger:'+actor.sub]));
    const page=Math.min(Number.isSafeInteger(b.page)&&b.page>0?b.page:1,Math.max(1,Math.ceil(total/size)));
    const ledger=(await shared()(['LRANGE','payment:ledger:'+actor.sub,(page-1)*size,page*size-1])).map(x=>JSON.parse(x));
    return {status:200,data:{owner:actor.sub,page,pageSize:size,total,ledger}};
   }
   if(b.op==='resume'){ 
    const o=byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    return {status:200,data:{order:await ensureCheckout(o)}};
   }
   if(b.op==='order'){
    const o=byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    if(o.status==='paid_pending_credit'){try{await settle(o)}catch{}}
    return {status:200,data:{order:publicOrder(byId(o.id))}};
   }
   if(b.op==='state'){ 
    const pageSize=20,total=db.prepare('SELECT count(*) AS n FROM orders WHERE owner=?').get(actor.sub).n;
    const page=Math.min(Number.isSafeInteger(b.page)&&b.page>0?b.page:1,Math.max(1,Math.ceil(total/pageSize)));
    const rows=()=>db.prepare('SELECT * FROM orders WHERE owner=? ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(actor.sub,pageSize,(page-1)*pageSize);
    await Promise.allSettled(rows().filter(x=>x.status==='paid_pending_credit').map(settle));
    const refreshed=rows();
    const config=read(),channels=Object.fromEntries(['alipay','wechat'].map(k=>[k,ready()&&merchantReady(env,k)&&config.channels[k]]));
    return {status:200,data:{page,pageSize,total,owner:actor.sub,ready:ready(),channels,packages:config.packages,custom:config.custom,orders:refreshed.map(publicOrder),
     ledger:walletReady()?(await shared()(['LRANGE','payment:ledger:'+actor.sub,0,99])).map(x=>JSON.parse(x)):[],
     balance:walletReady()?Number(await shared()(['GET','wallet:units:'+actor.sub])||0)/10000:null}};
   }
   if(b.op!=='create')throw fail(400,'未知操作');
   const config=read();
   const custom=b.customFen!==undefined;
   if(typeof b.requestId!=='string'||!/^[-\w]{16,80}$/.test(b.requestId))throw fail(400,'请求编号无效');
   let o=db.prepare('SELECT * FROM orders WHERE owner=? AND request_id=?').get(actor.sub,b.requestId);
   if(o?.package_id){
    if(o.channel!==b.channel||(custom?(b.packageId!==undefined||o.package_id!=='@custom'||o.fen!==b.customFen):(o.package_id==='@custom'||o.package_id!==b.packageId)))throw fail(409,'请求编号已使用');
    return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o):publicOrder(o)}};
   }
   if(o&&custom){
    if(b.packageId!==undefined||o.channel!==b.channel||o.name!=='自定义充值'||o.fen!==b.customFen)throw fail(409,'请求编号已使用');
    return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o):publicOrder(o)}};
   }
   if(custom&&(b.packageId!==undefined||!config.custom.enabled||!Number.isSafeInteger(b.customFen)||
    b.customFen<config.custom.minFen||b.customFen>config.custom.maxFen))throw fail(400,'自定义金额不在允许范围内');
   const p=custom?{fen:b.customFen,points:Math.floor(b.customFen*config.custom.pointsPerYuan/100),name:'自定义充值'}:config.packages.find(x=>x.id===b.packageId);
   if(!ready()||!['alipay','wechat'].includes(b.channel)||!config.channels[b.channel]||!merchantReady(env,b.channel))throw fail(503,'支付渠道尚未就绪');
   if(!p||typeof b.requestId!=='string'||!/^[-\w]{16,80}$/.test(b.requestId))throw fail(400,'套餐或请求编号无效');
   if(o){if(o.channel!==b.channel||o.fen!==p.fen||o.units!==p.points*10000)throw fail(409,'请求编号已使用');return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o):publicOrder(o)}}}
   const id=hex(),created=new Date().toISOString();
   db.prepare('INSERT INTO orders(id,owner,request_id,channel,fen,units,name,status,created,package_id) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,actor.sub,b.requestId,b.channel,p.fen,p.points*10000,p.name,'pending',created,custom?'@custom':b.packageId);
   o=byId(id);
   // An interrupted provider request may still have created the payment.
   // Keep the order pending so a late signed notification can be credited.
   return {status:200,data:{order:await ensureCheckout(o)}};
  }catch(e){return {status:e.status||503,data:{error:e.status?e.message:'支付服务暂不可用，请稍后重试'}}}
 }
 return {handle,close:()=>db.close()};
}
