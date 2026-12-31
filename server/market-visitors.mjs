import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {parse,serialize} from 'cookie';
import {z} from 'zod';
import verification from '../api/verification.mjs';
import {fail} from './teaching/context.ts';
import {inTransaction} from './teaching/db.ts';
import {visitorByReference} from './teaching/market-operations.ts';

const cookieName='__Host-market-visitor';
const cookie=(value,maxAge)=>serialize(cookieName,value,{path:'/',maxAge,secure:true,httpOnly:true,sameSite:'strict'});
const digest=token=>createHash('sha256').update(token).digest('hex');
const reference=req=>{
 const token=parse(req.headers.cookie||'')[cookieName];
 return token&&/^[a-zA-Z0-9_-]{43}$/.test(token)?digest(token):undefined;
};
const contact=z.string().trim().min(3).max(254).toLowerCase();
const input=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('me')}),
 z.strictObject({action:z.literal('logout')}),
 z.strictObject({action:z.literal('send'),contact}),
 z.strictObject({action:z.literal('check'),contact,code:z.string().regex(/^\d{6}$/)})
]);
const publicActor=a=>a?{sub:a.sub,role:a.role,permissions:a.permissions,exp:a.exp}:null;

// Reuse the same provider, server-side code verification and rate limiter as
// /api/verification. An earlier browser "verified" flag is never evidence.
export function createMarketVisitors({env,teachingPool,verifier=verification}){
 const iss=env.SKILL_SESSION_ISSUER;
 const origin=env.PLATFORM_ORIGIN&&new URL(env.PLATFORM_ORIGIN).origin;
 async function actor(req){
  const ref=reference(req);
  if(!iss||!ref)return;
  return inTransaction(await teachingPool(),c=>visitorByReference(c,iss,ref));
 }
 async function handle(req,res,body){
  if(!iss)fail(503,'访客服务尚未配置。');
  if(!origin&&body?.action==='me')return {actor:null};
  if(!origin)fail(503,'访客服务尚未配置。');
  if(req.method!=='POST'||req.headers.origin!==origin)fail(403,'访客请求来源无效。');
  const parsed=input.safeParse(body);
  if(!parsed.success)fail(400,'请检查访客登录信息。');
  const command=parsed.data;
  if(command.action==='me')return {actor:publicActor(await actor(req))};
  const old=reference(req);
  const forget=c=>old&&c.query('DELETE FROM teaching.market_visitor_sessions WHERE iss=$1 AND digest=$2',[iss,old]);
  if(command.action==='logout'){
   if(old)await forget(await teachingPool());
   res.setHeader('Set-Cookie',cookie('',0));
   return {actor:null};
  }
  const secret=env.MARKET_VISITOR_SECRET;
  if(!secret||Buffer.byteLength(secret)<32)fail(503,'访客身份服务尚未配置。');
  const response=await verifier.fetch(new Request(new URL('/api/verification',origin),{
   method:'POST',headers:{origin,'content-type':'application/json','x-forwarded-for':req.socket.remoteAddress||''},
   body:JSON.stringify(command)
  }));
  const result=await response.json();
  if(!response.ok)fail(response.status,result.error||'访客验证失败。');
  if(command.action==='send'&&result.sent===true)return {sent:true};
  if(command.action!=='check'||result.verified!==true)fail(403,'验证码无效或已过期。');
  const proof=createHmac('sha256',secret).update(JSON.stringify([iss,command.contact])).digest();
  const token=randomBytes(32).toString('base64url');
  const current=await inTransaction(await teachingPool(),async c=>{
   await c.query(`INSERT INTO teaching.market_visitors(iss,id,contact_digest)
    VALUES($1,$2,$3) ON CONFLICT(iss,contact_digest) DO NOTHING`,[iss,'visitor-'+randomUUID(),proof]);
   const {rows:[visitor]}=await c.query(`SELECT id,permissions FROM teaching.market_visitors
    WHERE iss=$1 AND contact_digest=$2 FOR SHARE`,[iss,proof]);
   if(!visitor.permissions.includes('browse'))fail(403,'访客访问权限已停用。');
   await forget(c);
   await c.query(`INSERT INTO teaching.market_visitor_sessions(iss,digest,visitor_id,expires_at,database_oid,relation_oid)
    VALUES($1,$2,$3,clock_timestamp()+interval '8 hours',
     (SELECT oid FROM pg_database WHERE datname=current_database()),'teaching.market_visitor_sessions'::regclass::oid)`,
    [iss,digest(token),visitor.id]);
   return visitorByReference(c,iss,digest(token));
  });
  res.setHeader('Set-Cookie',cookie(token,8*3600));
  return {actor:publicActor(current)};
 }
 return {handle,actor};
}
