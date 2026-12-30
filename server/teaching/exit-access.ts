// Shared with the independent monitor. Neither role needs plan payloads,
// teaching materials, account keys, point amounts or supplier request IDs.
export const studioWorkAccess:Record<string,string[]>={
 'teaching.ai_limits':['iss','scope','subject','daily_calls','daily_nano_usd','concurrency'],
 'teaching.studio_provider_calls':['iss','outcome','lease_until','channel','phase','receipt_confirmed','invocation_id'],
 'teaching.ai_settlements':['iss','state','invocation_id'],
 'teaching.studio_batches':['iss','state','updated_at']
};

export const exitAccess:Record<string,string[]>={
 ...studioWorkAccess,
 'teaching.school_holds':['iss','target','active','ticket'],
 'teaching.school_audit':['iss','event_id','action','account_id','ticket','occurred_at','affected_count'],
 'teaching.school_sessions':['iss'],
 'teaching.model_duties':['iss','revoked_at'],
 'teaching.model_orders':['completed_at'],
 'teaching.schools':['iss'],
 'teaching.school_feed':['running'],
 'teaching.experiment_rewards':['credited_at']
};
