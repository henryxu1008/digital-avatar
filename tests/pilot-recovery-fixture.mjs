export function recoveryFixture(expected,now=Date.now()){
 const {schoolId,release,configVersion,digest}=expected;
 return {kind:'pilot-recovery-v1',schoolId,release,configVersion,digest,batch:'drill-1',rollbackRelease:'old-1',
  frozenAt:new Date(now-1000).toISOString(),startedAt:new Date(now-500).toISOString(),
  completedAt:new Date(now).toISOString(),elapsedMs:500,sqliteCount:1,fileSets:1,
  rollbackCheckpoint:'1'.repeat(64),upgradedCheckpoint:'2'.repeat(64),
  directory:'pending',validSessions:0,validModelGrants:0,openModelOrders:0,activeHolds:1};
}
