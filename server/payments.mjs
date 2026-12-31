import {paymentStore,isSharedPayment,marketOwner} from './payment-store.mjs';
import {createHash,createSign,createVerify,createDecipheriv,createCipheriv,createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {redisClient,authenticate} from './skill-gateway.mjs';
import QRCode from 'qrcode';
import {creditScript} from './payment-scripts.mjs';
import {atomic,refundOperations} from './payment-refunds.mjs';
import {AlipaySdk} from 'alipay-sdk';
export {auditPayments} from './payment-audit.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const keyText=v=>(v||'').replace(/\\n/g,'\n');
const hex=()=>randomBytes(16).toString('hex');
const rsaSign=(text,key)=>createSign('RSA-SHA256').update(text).end().sign(keyText(key),'base64');
function rsaVerify(text,signature,key){
 try{return createVerify('RSA-SHA256').update(text).end().verify(keyText(key),signature,'base64')}catch{return false}
}
export function paymentActor(headers,env){
 const actor=authenticate({headers},env,{allowVisitor:true});
 if(actor.role==='管理端'||!env.SCHOOL_OIDC_ISSUER&&actor.role==='访客端'&&/^visitor:[-\w.:]{1,120}$/.test(actor.sub))return actor;
 throw fail(403,'此账号未授权支付。');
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
const defaultCustom={enabled:true,minFen:100,maxFen:100000,pointsPerYuan:100};
const defaults={channels:{alipay:false,wechat:false},packages:[{id:'basic',name:'基础充值',fen:1000,points:1000}],custom:defaultCustom};
export async function createPaymentService({env=process.env,redis,fetcher=fetch,alipayQuery=queryAlipayOrder,pool,visitorActor}={}){
 const pg=isSharedPayment(env);
 if(!pg&&!env.PAYMENT_DB)return null;
 let sqlite;
 if(!pg){
  const {DatabaseSync}=await import('node:sqlite');
  sqlite=new DatabaseSync(env.PAYMENT_DB);
  sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, channel TEXT NOT NULL, fen INTEGER NOT NULL, units INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, reference TEXT UNIQUE, checkout TEXT, created TEXT NOT NULL, UNIQUE(owner,request_id)); CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, event TEXT NOT NULL, time TEXT NOT NULL); CREATE TABLE IF NOT EXISTS merchant_secrets (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS refund_finance_records (order_id TEXT PRIMARY KEY, reference TEXT NOT NULL, note TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS refund_requests (order_id TEXT PRIMARY KEY, reason TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT "", created TEXT NOT NULL);');
  if(!sqlite.prepare('PRAGMA table_info(orders)').all().some(c=>c.name==='package_id'))sqlite.exec('ALTER TABLE orders ADD COLUMN package_id TEXT');
  if(!sqlite.prepare('PRAGMA table_info(orders)').all().some(c=>c.name==='paid_at'))sqlite.exec('ALTER TABLE orders ADD COLUMN paid_at TEXT');
  sqlite.exec('CREATE INDEX IF NOT EXISTS pending_orders ON orders(status,id)');
  sqlite.exec(`CREATE TABLE IF NOT EXISTS refund_receipts (
   order_id TEXT PRIMARY KEY REFERENCES orders(id), channel TEXT NOT NULL,
   reference TEXT NOT NULL UNIQUE, fen INTEGER NOT NULL, units INTEGER NOT NULL,
   actor TEXT NOT NULL, created TEXT NOT NULL, requested_at TEXT, reversed_at TEXT
  )`);

 }
 const db=await paymentStore(env,sqlite,pool);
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
 const savedSecrets=async()=>{const row=await db.prepare('SELECT value FROM merchant_secrets WHERE id=1').get();return row?decryptSecrets(row.value):{}};
 const initialEnv=env;
 await savedSecrets(); // Fail startup if an existing configuration cannot be read.
 const read=async()=>{const r=await db.prepare('SELECT value FROM settings WHERE id=1').get();const c=r?JSON.parse(r.value):structuredClone(defaults);return {...c,custom:c.custom||structuredClone(defaultCustom)}};
 const configVersion=async()=>createHash('sha256').update(JSON.stringify(await read())).digest('hex');
 const byId=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);
 const audit=(actor,event)=>db.prepare('INSERT INTO audit(actor,event,time) VALUES(?,?,?)').run(actor,event,new Date().toISOString());
 const shared=()=>redis||redisClient(env,fetcher);
 const walletReady=()=>(pg||!env.SCHOOL_OIDC_ISSUER)&&!!env.SKILL_REDIS_URL&&!!env.SKILL_REDIS_TOKEN&&env.PAYMENT_WALLET_READY==='true';
 const ready=()=>!!notifyBase(env)&&walletReady();
 async function readBalance(owner){
  if(!walletReady())throw fail(503,'钱包服务尚未就绪');
  if(redis?.checkoutBalance)return redis.checkoutBalance(owner);
  const raw=await shared()(['GET','wallet:units:'+owner]);
  if(raw!==null&&!/^\d+$/.test(String(raw))||!Number.isSafeInteger(Number(raw)))throw fail(503,'余额暂不可用，请重试。');
  return Number(raw)/10000;
 }
 const refunds=refundOperations({db,byId,shared,audit,walletReady});
 const refund=refunds.request;
 const expires=o=>Date.parse(o.created)+30*60*1000;
 const publicRefund=async id=>{const r=await refund(id);return r?{status:r.status,reason:r.reason}:undefined};
 const publicOrder=async(o,includeCheckout=false)=>({refund:await publicRefund(o.id),id:o.id,channel:o.channel,fen:o.fen,points:o.units/10000,name:o.name,status:o.status,created:o.created,expiresAt:expires(o),
  ...(includeCheckout&&o.status==='pending'&&o.checkout&&Date.now()<expires(o)?{checkout:JSON.parse(o.checkout)}:{})});
 async function settle(o){
  if(o.status!=='paid_pending_credit')return;
  if(!walletReady()||!o.reference||!(pg?marketOwner(o.owner):/^visitor:[-\w.:]{1,120}$/.test(o.owner)))throw fail(503,'原单账户或钱包尚未就绪。');
  const entry=JSON.stringify({orderId:o.id,owner:o.owner,amount:o.units/10000,channel:o.channel,time:o.paid_at||o.created});
  const applied=await shared()(['EVAL',creditScript,3,'wallet:units:'+o.owner,'payment:credited:'+o.id,'payment:ledger:'+o.owner,o.units,entry]);
  if(applied!==0&&applied!==1)throw fail(503,'充值凭证不匹配，请联系管理员核对。');
  await atomic(db,async()=>{
   const changed=await db.prepare('UPDATE orders SET status=? WHERE id=? AND status=? AND reference=?').run('credited',o.id,'paid_pending_credit',o.reference);
   if(changed.changes)await audit('payment-service','充值到账 '+o.id);
  });
 }
 const checkoutFlights=new Map(),checks=new Map();
 async function checkProvider(o,actor,env){
  if(o.status==='paid_pending_credit'){await settle(o);return {...await publicOrder(await byId(o.id)),providerState:'SUCCESS'}}
  if(!['pending','creation_failed'].includes(o.status))return await publicOrder(o);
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
   await db.prepare("UPDATE orders SET status=? WHERE id=? AND status IN ('pending','creation_failed')").run(next,o.id);
  }
  await audit(actor.sub,'查询充值订单 '+o.id+' '+String(state||'UNKNOWN').slice(0,32));
  return {...await publicOrder(await byId(o.id)),providerState:state||'UNKNOWN'};
 }
 async function ensureCheckout(o,env){
  await readBalance(o.owner);
  o=await byId(o.id);
  if(['credited','paid_pending_credit'].includes(o.status))return await publicOrder(o);
  if(o.status!=='pending')throw fail(409,'订单当前不可继续支付');
  if(Date.now()>=expires(o))throw fail(409,'支付入口已过期，请先核对到账状态或联系管理员。');
  if(!ready()||!(await read()).channels[o.channel]||!merchantReady(env,o.channel))throw fail(503,'支付渠道尚未就绪');
  if(o.checkout)return await publicOrder(o,true);
  if(!checkoutFlights.has(o.id)){
   const flight=(async()=>{
    const checkout=o.channel==='alipay'?alipayCheckout(o,env):await wechatCheckout(o,env,fetcher);
    await db.prepare("UPDATE orders SET checkout=? WHERE id=? AND checkout IS NULL AND status='pending'").run(JSON.stringify(checkout),o.id);
   })().finally(()=>checkoutFlights.delete(o.id));
   checkoutFlights.set(o.id,flight);
  }
  await checkoutFlights.get(o.id);return await publicOrder(await byId(o.id),true);
 }
 async function paid(channel,notice){
  if(typeof notice.id!=='string'||!/^[a-f0-9]{32}$/.test(notice.id))throw fail(400,'订单号无效');
  if(typeof notice.reference!=='string'||!notice.reference.trim()||notice.reference.length>128)throw fail(400,'渠道交易号无效');
  const paidOrder=await atomic(db,async()=>{
   const o=await byId(notice.id);
   if(!o||o.channel!==channel||o.fen!==notice.fen||o.reference&&o.reference!==notice.reference)
    throw fail(400,'订单金额或商户订单不匹配');
   if(o.status==='credited')return;
   if(o.status==='paid_pending_credit')return o;
   if(!['pending','creation_failed'].includes(o.status))throw fail(409,'订单状态不可入账');
   if(await db.prepare('SELECT 1 FROM orders WHERE reference=? AND id<>?').get(notice.reference,o.id))throw fail(409,'渠道交易号已用于其他订单。');
   await db.prepare("UPDATE orders SET status='paid_pending_credit',reference=?,paid_at=? WHERE id=?").run(notice.reference,new Date().toISOString(),o.id);
   await audit('payment-service','确认渠道收款 '+o.id);
   return await byId(o.id);
  });
  if(paidOrder)await settle(paidOrder);
 }
 async function handle({method,path,headers,request,raw=''}){
  try{
   let env={...initialEnv,...await savedSecrets()};
   if(path==='/api/payments/notify/alipay'||path==='/api/payments/notify/wechat'){
    if(method!=='POST')throw fail(405,'请求方式无效');
    const channel=path.endsWith('alipay')?'alipay':'wechat';
    const n=channel==='alipay'?verifyAlipay(raw,env):verifyWechat(headers,raw,env);
    await paid(channel,n);return {status:200,text:channel==='alipay'?'success':'{"code":"SUCCESS","message":"成功"}',type:channel==='alipay'?'text/plain':'application/json'};
   }
   if(path!=='/api/payments'&&!(pg&&visitorActor&&path==='/api/market/payments'))throw fail(404,'接口不存在');
   if(method!=='POST')throw fail(405,'请求方式无效');
   if(!headers.authorization&&(!env.PLATFORM_ORIGIN||headers.origin!==new URL(env.PLATFORM_ORIGIN).origin))throw fail(403,'请求来源无效');
   const marketRequest=path==='/api/market/payments';
   if(marketRequest&&(!headers.origin||headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||headers.authorization))
    throw fail(403,'请求来源无效');
   const actor=marketRequest?await visitorActor(request):paymentActor(headers,env);
   if(!actor||marketRequest&&actor.role!=='访客端')throw fail(403,'访客权限不足或登录已失效。');
   let b;try{b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))throw Error()}catch{throw fail(400,'请求格式无效')}
   if(b.op==='pricing-basis'){
    if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.includes('models:manage'))throw fail(403,'需要模型管理权限');
    return {status:200,data:{pointsPerYuan:(await read()).custom.pointsPerYuan}};
   }
   const admin=actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.includes('payments:manage');
   if(b.op==='admin-state'||b.op==='save'||b.op==='review-refund'||b.op==='save-merchant'||b.op==='retry-credit'||b.op==='reconcile'||['refund-receipt','reverse-refund','record-refund'].includes(b.op)){
    if(!admin)throw fail(403,'需要支付管理权限');
    if(pg&&['refund-receipt','reverse-refund','record-refund','review-refund','retry-credit','reconcile'].includes(b.op)&&!marketOwner((await byId(b.id))?.owner))throw fail(409,'旧访客账户尚未核对。');
    if(['refund-receipt','reverse-refund','record-refund'].includes(b.op))await refunds.finance(actor,b);
    if(b.op==='reconcile'){const o=await byId(b.id);if(!o)throw fail(404,'订单不存在');const result=await checkProvider(o,actor,env);delete result.checkout;return {status:200,data:{order:result}}}
    if(b.op==='retry-credit'){
     const o=await byId(b.id);if(!o||o.status!=='paid_pending_credit')throw fail(409,'订单无需重试入账');
     await settle(o);await audit(actor.sub,'重试充值入账 '+o.id);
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
     await atomic(db,async()=>{
     const next={...await savedSecrets(),...updates},encrypted=encryptSecrets(next);
     await db.prepare('INSERT INTO merchant_secrets(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(encrypted);
     await audit(actor.sub,'更新 '+b.channel+' 商户配置');
     });
     env={...initialEnv,...await savedSecrets()};
    }
    if(b.op==='review-refund')await refunds.review(actor,b);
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
     await atomic(db,async()=>{
      if(b.version!==await configVersion())throw fail(409,'配置已被其他管理员修改，请刷新后重新编辑。');
      const clean={channels:{alipay:c.channels.alipay,wechat:c.channels.wechat},packages:c.packages.map(({id,name,fen,points})=>({id,name:name.trim(),fen,points})),custom:{enabled:custom.enabled,minFen:custom.minFen,maxFen:custom.maxFen,pointsPerYuan:custom.pointsPerYuan}};
      await db.prepare('INSERT INTO settings(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(clean));await audit(actor.sub,'更新支付渠道与套餐');
     });
    }
    const pageSize=20,query=typeof b.query==='string'?b.query.trim().slice(0,100):'',status=['pending','credited','paid_pending_credit','creation_failed','closed','review_required'].includes(b.status)?b.status:'';
    const requested=Number.isSafeInteger(b.page)&&b.page>0?b.page:1;
    const where=" WHERE (?='' OR status=?) AND (?='' OR instr(lower(id),lower(?))>0 OR instr(lower(owner),lower(?))>0)";
    const args=[status,status,query,query,query],total=(await db.prepare('SELECT count(*) AS n FROM orders'+where).get(...args)).n;
    const page=Math.min(requested,Math.max(1,Math.ceil(total/pageSize)));
    return {status:200,data:{canRecordFinance:actor.permissions.includes('payments:finance'),page,pageSize,total,config:await read(),configVersion:await configVersion(),ready:ready(),credentialEditing:!!encryptionKey()&&!!env.PLATFORM_ORIGIN?.startsWith('https://'),credentialStatus:Object.fromEntries(Object.values(secretFields).flat().map(k=>[k,!!env[k]])),audit:await db.prepare('SELECT actor,event,time FROM audit ORDER BY id DESC LIMIT 50').all(),configured:{alipay:merchantReady(env,'alipay'),wechat:merchantReady(env,'wechat')},
     orders:await Promise.all((await db.prepare('SELECT * FROM orders'+where+' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize)).map(async o=>({...await publicOrder(o),refund:await refund(o.id)||undefined,...(actor.permissions.includes('payments:finance')?{paymentReference:o.reference,finance:await refunds.record(o.id),external:await refunds.receipt(o.id)}:{}),owner:o.owner})))}};
   }
   if(actor.role!=='访客端'||pg&&(!marketOwner(actor.sub)||actor.iss!==env.SKILL_SESSION_ISSUER||!actor.permissions?.includes('browse')||path!=='/api/market/payments'||b.expectedOwner!==actor.sub))throw fail(403,'仅访客账户可充值');
   if(b.expectedOwner!==undefined&&b.expectedOwner!==actor.sub)throw fail(403,'服务端登录身份与当前访客不一致。');
   if(b.op==='refund-request'){
    const o=await byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    await refunds.submit(o,actor,b);
    return {status:200,data:{order:await publicOrder(o)}};
   }
   if(b.op==='check'){
    const o=await byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    return {status:200,data:{order:await checkProvider(o,actor,env)}};
   }
   if(b.op==='ledger'){
    if(!walletReady())throw fail(503,'钱包服务尚未就绪');
    const size=20,total=Number(await shared()(['LLEN','payment:ledger:'+actor.sub]));
    const page=Math.min(Number.isSafeInteger(b.page)&&b.page>0?b.page:1,Math.max(1,Math.ceil(total/size)));
    const ledger=(await shared()(['LRANGE','payment:ledger:'+actor.sub,(page-1)*size,page*size-1])).map(x=>JSON.parse(x));
    return {status:200,data:{owner:actor.sub,page,pageSize:size,total,ledger}};
   }
   if(b.op==='resume'){
    const o=await byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    return {status:200,data:{order:await ensureCheckout(o,env)}};
   }
   if(b.op==='order'){
    const o=await byId(b.id);if(!o||o.owner!==actor.sub)throw fail(404,'订单不存在');
    if(o.status==='paid_pending_credit'){try{await settle(o)}catch{}}
    return {status:200,data:{order:await publicOrder(await byId(o.id))}};
   }
   if(b.op==='state'){
    const pageSize=20,total=(await db.prepare('SELECT count(*) AS n FROM orders WHERE owner=?').get(actor.sub)).n;
    const page=Math.min(Number.isSafeInteger(b.page)&&b.page>0?b.page:1,Math.max(1,Math.ceil(total/pageSize)));
    const rows=()=>db.prepare('SELECT * FROM orders WHERE owner=? ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(actor.sub,pageSize,(page-1)*pageSize);
    await Promise.allSettled((await rows()).filter(x=>x.status==='paid_pending_credit').map(settle));
    // The signed payment state survives a wallet outage. Never show a
    // fabricated zero balance or a fresh payment link while disconnected.
    let balance=null,ledger=[];
    if(walletReady())try{
     balance=await readBalance(actor.sub);
     ledger=(await shared()(['LRANGE','payment:ledger:'+actor.sub,0,99])).map(x=>JSON.parse(x));
    }catch{balance=null;ledger=[]}
    const config=await read(),available=balance!==null&&ready();
    const channels=Object.fromEntries(['alipay','wechat'].map(k=>[k,available&&merchantReady(env,k)&&config.channels[k]]));
    const orders=await Promise.all((await rows()).map(o=>publicOrder(o,channels[o.channel])));
    return {status:200,data:{page,pageSize,total,owner:actor.sub,ready:available,channels,packages:config.packages,custom:config.custom,orders,ledger,balance}};
   }
   if(b.op!=='create')throw fail(400,'未知操作');
   const config=await read();
   const custom=b.customFen!==undefined;
   if(typeof b.requestId!=='string'||!/^[-\w]{16,80}$/.test(b.requestId))throw fail(400,'请求编号无效');
   let o=await db.prepare('SELECT * FROM orders WHERE owner=? AND request_id=?').get(actor.sub,b.requestId);
   if(o?.package_id){
    if(o.channel!==b.channel||(custom?(b.packageId!==undefined||o.package_id!=='@custom'||o.fen!==b.customFen):(o.package_id==='@custom'||o.package_id!==b.packageId)))throw fail(409,'请求编号已使用');
    return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o,env):await publicOrder(o)}};
   }
   if(o&&custom){
    if(b.packageId!==undefined||o.channel!==b.channel||o.name!=='自定义充值'||o.fen!==b.customFen)throw fail(409,'请求编号已使用');
    return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o,env):await publicOrder(o)}};
   }
   if(custom&&(b.packageId!==undefined||!config.custom.enabled||!Number.isSafeInteger(b.customFen)||
    b.customFen<config.custom.minFen||b.customFen>config.custom.maxFen))throw fail(400,'自定义金额不在允许范围内');
   const p=custom?{fen:b.customFen,points:Math.floor(b.customFen*config.custom.pointsPerYuan/100),name:'自定义充值'}:config.packages.find(x=>x.id===b.packageId);
   if(!ready()||!['alipay','wechat'].includes(b.channel)||!config.channels[b.channel]||!merchantReady(env,b.channel))throw fail(503,'支付渠道尚未就绪');
   if(!p||typeof b.requestId!=='string'||!/^[-\w]{16,80}$/.test(b.requestId))throw fail(400,'套餐或请求编号无效');
   if(o){if(o.channel!==b.channel||o.fen!==p.fen||o.units!==p.points*10000)throw fail(409,'请求编号已使用');return {status:200,data:{order:o.status==='pending'?await ensureCheckout(o,env):await publicOrder(o)}}}
   const id=hex(),created=new Date().toISOString();
   await db.prepare('INSERT INTO orders(id,owner,request_id,channel,fen,units,name,status,created,package_id) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,request_id) DO NOTHING')
    .run(id,actor.sub,b.requestId,b.channel,p.fen,p.points*10000,p.name,'pending',created,custom?'@custom':b.packageId);
   o=await db.prepare('SELECT * FROM orders WHERE owner=? AND request_id=?').get(actor.sub,b.requestId);
   if(!o||o.channel!==b.channel||o.package_id!==(custom?'@custom':b.packageId)||custom&&o.fen!==p.fen)throw fail(409,'请求编号已使用');
   // An interrupted provider request may still have created the payment.
   // Keep the order pending so a late signed notification can be credited.
   return {status:200,data:{order:await ensureCheckout(o,env)}};
  }catch(e){return {status:e.status||503,data:{error:e.status?e.message:'支付服务暂不可用，请稍后重试'}}}
 }
 // Bounded keyset pages keep one broken order from starving later ones.
 // Never reissue a checkout, query a provider or initiate a cash refund here.
 let creditAfter='',reverseAfter='';
 async function recover(){
  if(!walletReady())return {processed:0,failed:0};
  const credits=await db.prepare("SELECT * FROM orders WHERE status='paid_pending_credit' AND id>? ORDER BY id LIMIT 50").all(creditAfter);
  const reversals=await db.prepare("SELECT o.* FROM orders o JOIN refund_requests r ON o.id=r.order_id WHERE r.status='reversing' AND o.id>? ORDER BY o.id LIMIT 50").all(reverseAfter);
  creditAfter=credits.length===50?credits.at(-1).id:'';
  reverseAfter=reversals.length===50?reversals.at(-1).id:'';
  let processed=0,failed=0;
  for(const [rows,run] of [[credits,settle],[reversals,refunds.reverse]]){
   for(const o of rows){
    try{await run(o);processed++}catch{failed++}
   }
  }
  return {processed,failed};
 }
 return {handle,recover,close:()=>db.close()};
}
