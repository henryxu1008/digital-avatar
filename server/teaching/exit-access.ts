export const exitAccess:Record<string,string[]>={
 'teaching.school_holds':['iss','target','active','ticket'],
 'teaching.school_audit':['iss','event_id','action','account_id','ticket','occurred_at'],
 'teaching.school_sessions':['iss'],
 'teaching.model_duties':['iss','revoked_at'],
 'teaching.model_orders':['completed_at'],
 'teaching.schools':['iss'],
 'teaching.school_feed':['running'],
 'teaching.ai_limits':['iss','scope','subject','daily_calls','concurrency'],
 'teaching.studio_provider_calls':['iss','outcome','lease_until','channel','phase','receipt_confirmed','invocation_id'],
 'teaching.ai_settlements':['iss','state','invocation_id'],
 'teaching.studio_batches':['state'],
 'teaching.experiment_rewards':['credited_at']
};
