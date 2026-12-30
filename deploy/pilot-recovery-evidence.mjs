import {z} from 'zod';

export const archiveDigest=z.string().regex(/^[a-f0-9]{64}$/);
export const releaseId=z.string().regex(/^[a-f0-9]{40}$/);
export const recoveryLabel=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/);
const limits=z.strictObject({
 schoolId:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),release:releaseId,configVersion:recoveryLabel,
 digest:archiveDigest,maxAgeSeconds:z.int().positive(),maxRestoreSeconds:z.int().positive()
});
const evidence=limits.omit({maxAgeSeconds:true,maxRestoreSeconds:true}).extend({
 kind:z.literal('pilot-recovery-v1'),batch:recoveryLabel,rollbackRelease:recoveryLabel,
 rollbackConfigVersion:recoveryLabel.optional(),
 frozenAt:z.iso.datetime(),startedAt:z.iso.datetime(),completedAt:z.iso.datetime(),
 elapsedMs:z.int().positive(),sqliteCount:z.int().positive(),fileSets:z.int().nonnegative(),
 rollbackCheckpoint:archiveDigest,upgradedCheckpoint:archiveDigest,
 directory:z.literal('pending'),validSessions:z.literal(0),validModelGrants:z.literal(0),
 openModelOrders:z.literal(0),activeHolds:z.int().nonnegative(),
 schoolWideHolds:z.int().nonnegative().optional(),
 validVisitorSessions:z.literal(0).optional(),
 migration:z.strictObject({from:z.int().positive(),to:z.int().positive(),tables:z.int().positive(),
  rows:z.int().positive(),sequences:z.int().nonnegative(),projectionDigest:archiveDigest})
  .refine(m=>m.from<=m.to).optional()
}).refine(r=>!!r.migration===(r.validVisitorSessions!==undefined));

// Only an independently retained report and independently approved values
// qualify. The archive digest binds the rollback plan and its complete file list.
export function verifyRecoveryEvidence(value,expected,now=Date.now()){
 const report=evidence.safeParse(value),policy=limits.safeParse(expected);
 const failed=()=>Error('Missing, stale or inconsistent joint recovery drill');
 if(!report.success||!policy.success||!Number.isSafeInteger(now))throw failed();
 const r=report.data,p=policy.data;
 const frozen=Date.parse(r.frozenAt),start=Date.parse(r.startedAt),end=Date.parse(r.completedAt);
 if(['schoolId','release','configVersion','digest'].some(key=>r[key]!==p[key])||
    !(frozen<=start&&start<end&&end<=now)||end-start!==r.elapsedMs||
    now-frozen>1000*p.maxAgeSeconds||r.elapsedMs>1000*p.maxRestoreSeconds)throw failed();
 return r;
}
