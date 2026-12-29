import test from 'node:test';
import assert from 'node:assert/strict';
import api from '../api/verification.mjs';

test('verification API validates origin, limits sends and checks provider results',async()=>{
 const env={TWILIO_ACCOUNT_SID:'test',TWILIO_AUTH_TOKEN:'test',TWILIO_VERIFY_SERVICE_SID:'test',
  UPSTASH_REDIS_REST_URL:'https://redis.example',UPSTASH_REDIS_REST_TOKEN:'test',
  OTP_RATE_SECRET:'test-secret',OTP_ALLOWED_ORIGINS:'https://site.example'};
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 Object.assign(process.env,env);
 const original=globalThis.fetch,calls=[];let locked=false,approved=true;
 globalThis.fetch=async(url,options)=>{
  calls.push({url:String(url),options});
  if(String(url).includes('redis.example')){
   const command=JSON.parse(options.body);
   return Response.json({result:command[0]==='SET'?(locked?null:'OK'):1});
  }
  return Response.json({status:approved?'approved':'pending'});
 };
 const request=(body,origin='https://site.example')=>new Request('https://api.example/api/verification',{
  method:'POST',headers:{origin,'x-vercel-forwarded-for':'192.0.2.1','content-type':'application/json'},body:JSON.stringify(body)
 });
 try{
  assert.equal((await api.fetch(request({action:'send',contact:'13800138000'},'https://other.example'))).status,403);
  assert.equal((await api.fetch(request({action:'send',contact:'invalid'}))).status,400);
  assert.equal((await api.fetch(request({action:'send',contact:'测'.repeat(350)}))).status,413);
  assert.equal(calls.length,0);
  const sent=await api.fetch(request({action:'send',contact:'13800138000'}));
  assert.equal(sent.status,200);assert.deepEqual(await sent.json(),{sent:true});
  assert.equal(calls.at(-1).options.body.get('To'),'+8613800138000');
  assert.equal(calls.at(-1).options.body.get('Channel'),'sms');
  locked=true;
  assert.equal((await api.fetch(request({action:'send',contact:'a@example.com'}))).status,429);
  approved=false;
  assert.equal((await api.fetch(request({action:'check',contact:'a@example.com',code:'123456'}))).status,400);
  approved=true;
  const checked=await api.fetch(request({action:'check',contact:'a@example.com',code:'123456'}));
  assert.deepEqual(await checked.json(),{verified:true});
  assert.equal(calls.at(-1).options.body.get('To'),'a@example.com');
 }finally{
  globalThis.fetch=original;
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});
