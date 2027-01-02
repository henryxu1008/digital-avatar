// Shared by the operator's role grants and the runtime readiness probe.
// Only the offline importer may create the durable cutover marker.
const mediaTables=['memory_settings','memories','memory_access','memory_events','voice_config','voice_assets','voice_selections'];
export const sharedInsert=[...mediaTables,'interaction_consent','interaction_records',
 'market_open_grants','market_open_events','market_publication_copies','safety_versions',
 'community_publications','community_events','community_comments','community_favorites',
 'trusted_learning_sources','community_learning_events','learning_snapshots'
];
export const sharedDelete=['interaction_records','memories','memory_events','memory_access','voice_assets','voice_selections','community_comments','community_favorites'];
export const sharedUpdate={
 interaction_consent:['since','version'],interaction_records:['version','changed','edited','expires'],
 memory_settings:['value'],memories:['content','scope','space','source','changed','version','enabled','embedding','model','expires','uses'],
 memory_access:['id','reason','state','time'],voice_assets:['name'],voice_selections:['kind','id'],
 market_open_grants:['revoked_at','signing'],
 market_open_events:['task','status','acknowledged','last_seq'],
 market_publication_copies:['version','revision','active','projection'],
 community_publications:['revision','data','snapshot_id','seq'],
 trusted_learning_sources:['revision','enabled']
};
