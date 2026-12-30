import {z} from 'zod';
import {open,lstat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {pilotRelease} from '../server/deployment-config.mjs';
import {archiveDigest,recoveryLabel,releaseId} from './pilot-recovery-evidence.mjs';

export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const scope=z.strictObject({
 schoolId:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),binding:archiveDigest,
 release:releaseId,configVersion:recoveryLabel,target:recoveryLabel,environment:z.enum(['simulation','target'])
});
export const stamp=scope.extend({checkedAt:z.iso.datetime()});
// Device numbers are local to a drill. Keep original observations at the
// school, never browser/session IDs in the admission or exit reports.
export const deviceProofs=z.array(z.strictObject({
 device:z.int().positive(),evidence:archiveDigest,signal:z.literal('notification'),
 hiddenAt:z.iso.datetime(),deniedAt:z.iso.datetime()
})).min(2);
export function verifiedDevices(proofs,count,recorded,end,denials){
 return proofs?.length===count&&new Set(proofs.map(p=>p.device)).size===count&&
  new Set(proofs.map(p=>p.evidence)).size===count&&proofs.every((p,i)=>{
   const hidden=Date.parse(p.hiddenAt),denied=Date.parse(p.deniedAt);
   return recorded<=hidden&&hidden<=denied&&denied<=end&&(!denials||denials[i]===p.deniedAt);
  });
}
export function context(env){
 return scope.parse(pilotRelease(env)?.scope);
}
export function fresh(time,now,seconds){
 const age=now-Date.parse(time);
 return age>=0&&age<=seconds*1000;
}

// Both admission and exit seal a fixed set of artifacts in a new file.
// Its digest must be independently approved outside the bundle.
export async function prepareManifest(directory,filename,policy,records,now){
 const reports={};
 for(const key of records)reports[key]=sha256(await reportBytes(join(directory,key+'.json')));
 const prepared=JSON.stringify({...policy,reports,preparedAt:new Date(now).toISOString()})+'\n';
 await writeFile(join(directory,filename),prepared,{flag:'wx',mode:0o600});
 return {decision:'requires-independent-review',digest:sha256(prepared)};
}

// Use one read for both the approved digest and the parsed record.
export async function reportBytes(path){
 if(!(await lstat(path)).isFile())throw Error('Regular file required');
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=await file.stat();
  if(!stat.isFile()||stat.size<2||stat.size>1024*1024)throw Error('Expected a small JSON report');
  const bytes=await file.readFile();
  if(bytes.length!==stat.size)throw Error('Unexpected evidence');
  return bytes;
 }finally{await file.close()}
}
export async function readReport(path,digest){
 const bytes=await reportBytes(path);
 if(digest!==undefined&&sha256(bytes)!==digest)throw Error('Unexpected evidence');
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}

export const limits=z.strictObject({
 alerts:z.enum(['external','external-and-webhook']),
 maxSyncGapSeconds:z.int().min(1).max(86400),maxRevocationSeconds:z.int().min(1).max(86400),
 maxAuditAgeSeconds:z.int().min(1).max(86400)
}).refine(l=>l.maxSyncGapSeconds<l.maxRevocationSeconds);
export function thresholds(env){
 return limits.parse({alerts:env.PILOT_ALERTS,maxSyncGapSeconds:Number(env.PILOT_MAX_SYNC_GAP_SECONDS),
  maxRevocationSeconds:Number(env.PILOT_MAX_REVOCATION_SECONDS),
  maxAuditAgeSeconds:Number(env.PILOT_MAX_AUDIT_AGE_SECONDS)});
}
