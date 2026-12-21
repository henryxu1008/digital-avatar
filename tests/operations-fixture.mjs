import {createHmac,randomUUID} from 'node:crypto';
import {createProductionServer} from '../server/production.mjs';
export async function fixture(options={}){
 const env={...options,SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_ISSUER:'test',SKILL_SESSION_AUDIENCE:'operations'};
 const server=createProductionServer({env});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 function session(permissions=['ops:read'],role='管理端'){
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const input=encode({alg:'HS256'})+'.'+encode({iss:'test',aud:'operations',sub:'A001',permissions,role,exp:Math.floor(Date.now()/1000)+300});
  return input+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(input).digest('base64url');
 }
 return {origin,session,stop:()=>new Promise(r=>server.close(r))};
}
