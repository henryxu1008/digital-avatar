// Private school identity fixture. All protocol endpoints, grants, key
// publication, PKCE and ID token issuance belong to oidc-provider.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,generateKeyPairSync,randomUUID,X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {Provider,interactionPolicy} from 'oidc-provider';

export async function schoolCertificate(dir){
 const cert=join(dir,'school.pem'),conf=join(dir,'school.cnf');
 await writeFile(conf,'[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=localhost\n');
 await promisify(execFile)('openssl',['req','-config',conf,'-x509','-newkey','rsa:2048','-nodes',
  '-days','1','-keyout',join(dir,'school.key'),'-out',cert,'-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],
  {windowsHide:true,timeout:15000});
 return cert;
}

export async function schoolTLS(dir){
 const cert=await readFile(join(dir,'school.pem'));
 const key=await readFile(join(dir,'school.key'));
 const spki=new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
 return {tls:{cert,key},pin:createHash('sha256').update(spki).digest('base64')};
}

export async function listenLoopback(t,server){
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(async()=>{
  await new Promise(resolve=>server.close(resolve));
  await server.teachingClosed;
 });
 return server.address().port;
}

export async function schoolProvider(t,tls,origin,accounts){
 const clientId='classroom',secret=randomUUID();
 const identities=new Map([...accounts,'UNLISTED'].map(id=>[id,{pin:randomUUID(),sub:randomUUID()}]));
 const providerServer=createServer(tls);
 const issuer='https://127.0.0.1:'+await listenLoopback(t,providerServer);
 const jwk=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({format:'jwk'});
 // This school prompts on every login, including when another pupil
 // signs in on the same device. Only the classroom client is enrolled.
 const policy=interactionPolicy.base();
 policy.get('login').checks.add(new interactionPolicy.Check('school_login','School login required',
  ctx=>!ctx.oidc.result?.login));
 const provider=new Provider(issuer,{
  clients:[{client_id:clientId,client_secret:secret,redirect_uris:[origin+'/api/school/callback'],
   grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',
   id_token_signed_response_alg:'RS256'}],
  cookies:{keys:[randomUUID()]},jwks:{keys:[{...jwk,use:'sig',alg:'RS256',kid:randomUUID()}]},
  features:{devInteractions:{enabled:false}},pkce:{required:()=>true},
  interactions:{policy,url:(_ctx,interaction)=>'/school/'+interaction.uid},
  async findAccount(_ctx,sub){
   if([...identities.values()].some(a=>a.sub===sub))
    return {accountId:sub,claims:async()=>({sub})};
  }
 });
 const protocol=provider.callback();
 async function interact(req,res){
  const {uid,prompt,session,params}=await provider.interactionDetails(req,res);
  assert.equal(req.url,'/school/'+uid);
  assert.equal(params.scope,'openid');
  assert.equal(params.client_id,clientId);
  assert.equal(params.code_challenge_method,'S256');
  if(prompt.name==='consent'){
   const grant=new provider.Grant({accountId:session.accountId,clientId});
   grant.addOIDCScope('openid');
   return provider.interactionFinished(req,res,{consent:{grantId:await grant.save()}});
  }
  assert.equal(prompt.name,'login');
  if(req.method==='GET'){
   res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
   res.end('<form method="post"><label>校方账号<input name="account"></label>'+
    '<label>校方验证码<input name="pin" type="password"></label><button>确认登录</button>'+
    '<button name="cancel" value="yes">拒绝授权</button></form>');
   return;
  }
  assert.equal(req.method,'POST');
  let body='';
  for await(const chunk of req){body+=chunk;assert.ok(body.length<1024)}
  const form=new URLSearchParams(body),account=identities.get(form.get('account'));
  if(form.has('cancel'))return provider.interactionFinished(req,res,{error:'access_denied'},
   {mergeWithLastSubmission:false});
  if(!account||account.pin!==form.get('pin')){res.writeHead(403);res.end();return}
  return provider.interactionFinished(req,res,{login:{accountId:account.sub}},{mergeWithLastSubmission:false});
 }
 providerServer.on('request',(req,res)=>{
  if(!req.url.startsWith('/school/'))return protocol(req,res);
  interact(req,res).catch(()=>{
   if(!res.headersSent)res.writeHead(500);
   res.end('School interaction failed');
  });
 });
 async function signIn(page,id){
  await page.getByLabel('校方账号').fill(id);
  assert.equal(new URL(page.url()).origin,issuer);
  await page.getByLabel('校方验证码').fill(identities.get(id).pin);
  await page.getByRole('button',{name:'确认登录'}).click();
 }
 function stop(){
  const closed=once(providerServer,'close');
  providerServer.close();
  providerServer.closeAllConnections();
  return closed;
 }
 return {signIn,stop,subject:id=>identities.get(id).sub,
  config:{SCHOOL_OIDC_ISSUER:issuer,SCHOOL_OIDC_CLIENT_ID:clientId,SCHOOL_OIDC_CLIENT_SECRET:secret}};
}
