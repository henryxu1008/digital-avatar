import {z} from 'zod';
import {readFile,mkdir,writeFile,readdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {isIP} from 'node:net';
import {context,sha256,scope} from './pilot-evidence.mjs';
import {releaseId,recoveryLabel} from './pilot-recovery-evidence.mjs';
import {admissionCriteria} from './pilot-admission.mjs';
import {schoolLoginParameters,pilotReleaseTag} from '../server/deployment-config.mjs';
import {endpoint} from '../server/teaching/school-feed.ts';
import {capacityTarget} from '../server/pilot-capacity.mjs';
import {withProxyLimits} from './nginx-limits.mjs';
import {monitorPolicy,feasibleDelivery} from './pilot-alert-drill.mjs';

const port=z.int().min(1).max(65535);
// Values are written only as literal, single-line systemd EnvironmentFile
// assignments. Exclude escapes, quotes, whitespace and control characters.
const text=z.string().regex(/^[A-Za-z0-9._~:/@,+!%=&()-]+$/);
const file=text.regex(/^\/(?!\/)(?!.*\/\.{1,2}(?:\/|$)).+[^/]$/);
const settings=z.strictObject({
 schoolId:scope.shape.schoolId,issuer:text,origin:text,projectId:z.union([text,z.literal('')]),
 environment:scope.shape.environment,target:recoveryLabel,configVersion:recoveryLabel,release:releaseId,
 rollback:z.strictObject({release:releaseId,configVersion:recoveryLabel}).nullable(),
 oidc:z.strictObject({issuer:text,clientId:text,ttlSeconds:z.int().positive()}),
 feed:z.union([z.strictObject({url:text}),z.strictObject({file})]),
 maxDirectoryAgeSeconds:z.int().positive(),
 webPort:port,executionPort:port,build:z.enum(['campus','remote']),
 monitor:monitorPolicy,
 governance:z.strictObject({endsAt:z.iso.datetime({precision:3}),owner:recoveryLabel,exitTicket:recoveryLabel,retentionTicket:recoveryLabel}),
 criteria:admissionCriteria
});
export function requireCondition(value){
 if(!value)throw Error('Inconsistent pilot delivery');
}
export function sitePlan(input,now=Date.now()){
 const site=settings.parse(input);
 const {schoolId,issuer,origin,projectId,environment,target,release,configVersion,rollback,criteria,feed,oidc,
  webPort,executionPort,governance,maxDirectoryAgeSeconds}=site;
 const base={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:schoolId,SKILL_SESSION_ISSUER:issuer,
  PLATFORM_ORIGIN:origin,PILOT_OPENAI_PROJECT_ID:projectId,PILOT_ENVIRONMENT:environment,
  PILOT_CONFIG_VERSION:configVersion,PILOT_TARGET:target,PILOT_RELEASE:release};
 const identity=context(base),domain=new URL(origin);
 requireCondition(!domain.port&&!isIP(domain.hostname)&&/^[a-z0-9.-]+$/.test(domain.hostname)&&
  domain.hostname.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)));
 requireCondition(webPort!==executionPort&&![webPort,executionPort].includes(443));
 requireCondition(!rollback||rollback.release!==release||rollback.configVersion!==configVersion);
 requireCondition(Date.parse(governance.endsAt)>now);
 const {limits}=criteria;
 requireCondition(feasibleDelivery(site.monitor,maxDirectoryAgeSeconds));
 // The supplied sync and audit timers run once a minute, offset by 30s.
 requireCondition(limits.maxSyncGapSeconds>60&&limits.maxSyncGapSeconds<maxDirectoryAgeSeconds&&
  maxDirectoryAgeSeconds<=limits.maxRevocationSeconds&&limits.maxAuditAgeSeconds>90);
 const load=capacityTarget(criteria.capacityArgs);
 requireCondition(load.p95Ms&&load.minDurationSeconds&&load.students+load.teachers>=criteria.requiredPeak);
 if(feed.url)endpoint(feed.url);
 else requireCondition(!feed.file.includes('//')&&!/^\/(?:tmp|var\/tmp|root|home|run\/user)(?:\/|$)/.test(feed.file));
 const login={SCHOOL_OIDC_ISSUER:oidc.issuer,SCHOOL_OIDC_CLIENT_ID:oidc.clientId,
  SCHOOL_SESSION_TTL_SECONDS:oidc.ttlSeconds};
 const registration=schoolLoginParameters({...base,...login});
 const id=sha256(JSON.stringify(site));
 const services={...base,PILOT_DELIVERY_ID:id,PILOT_ENDS_AT:governance.endsAt};
 const statusFile='/var/lib/digital-avatar-audit-verify/verified.json';
 const profiles={
  platform:{...services,...login,HOST:'127.0.0.1',PORT:webPort,SKILL_ALLOWED_ORIGIN:origin,
   TEACHING_REQUIRED:'true',STUDIO_BATCH_ENABLED:'false',SKILL_EXECUTION_URL:'http://127.0.0.1:'+executionPort},
  execution:{...services,PORT:executionPort},
  'roster-sync':{...base,...(feed.url?{SCHOOL_FEED_URL:feed.url}:{SCHOOL_FEED_FILE:feed.file})},
  'audit-export':base,'audit-verify':{...base,AUDIT_STATUS_FILE:statusFile},
  'model-worker':base,
  watch:{...services,PILOT_ALERTS:limits.alerts,PILOT_MAX_SYNC_GAP_SECONDS:limits.maxSyncGapSeconds,
   PILOT_MAX_REVOCATION_SECONDS:limits.maxRevocationSeconds,PILOT_MAX_AUDIT_AGE_SECONDS:limits.maxAuditAgeSeconds,
   AUDIT_STATUS_FILE:statusFile,PILOT_METRICS_FILE:'/var/lib/digital-avatar-watch/school.prom'}
 };
 return {site,identity,registration,profiles,id,hostname:domain.hostname,releaseTag:pilotReleaseTag(identity)};
}

const templates=new URL('./',import.meta.url);
const read=async name=>(await readFile(new URL(name,templates),'utf8')).replaceAll('\r\n','\n');
export async function renderFiles(plan){
 const {profiles,hostname,site,id}=plan;
 const nginx=withProxyLimits(await read('nginx.conf.example'))
  .replaceAll('platform.example.edu',hostname).replaceAll('127.0.0.1:4310','127.0.0.1:'+site.webPort);
 const files={'nginx.conf':nginx,'pilot-alerts.yml':await read('pilot-alerts.yml')};
 const used=new Set();
 for(const name of (await readdir(templates)).sort()){
  if(!/^digital-avatar(?:-[a-z-]+)?\.(service|timer)$/.test(name))continue;
  const template=await read(name);
  if(name.endsWith('.timer')){files[name]=template;continue}
  const envFile=/^EnvironmentFile=\/etc\/digital-avatar\/([a-z-]+)\.env$/m.exec(template);
  requireCondition(envFile&&Object.hasOwn(profiles,envFile[1]));
  const key=envFile[1],filename=key+'.public.env';
  used.add(key);
  files[filename]=Object.entries(profiles[key]).map(([k,v])=>k+'='+v).join('\n')+'\n';
  files[name]=template.replace(envFile[0],envFile[0]+'\nEnvironmentFile=/etc/digital-avatar/'+id+'/'+filename);
 }
 requireCondition(used.size===Object.keys(profiles).length);
 return files;
}

export async function writeNewDirectory(directory,files){
 await mkdir(directory,{mode:0o700});
 for(const [name,contents] of Object.entries(files))
  await writeFile(join(directory,name),contents,{flag:'wx',mode:0o600});
}
// Use the template order for the digest, independent of filesystem enumeration.
export async function readGenerated(directory,expected){
 requireCondition((await lstat(directory)).isDirectory());
 requireCondition(isDeepStrictEqual((await readdir(directory)).sort(),Object.keys(expected).sort()));
 const files={};
 for(const name of Object.keys(expected)){
  const stat=await lstat(join(directory,name));
  requireCondition(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=1024*1024);
  files[name]=await readFile(join(directory,name),'utf8');
 }
 return files;
}
export async function verifyGenerated(directory,plan){
 const expected=await renderFiles(plan);
 const files=await readGenerated(directory,expected);
 requireCondition(isDeepStrictEqual(files,expected));
 return sha256(JSON.stringify(files));
}
