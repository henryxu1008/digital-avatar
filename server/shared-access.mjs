// Shared by the operator's role grants and the runtime readiness probe.
// Only the offline importer may create the durable cutover marker.
export const sharedInsert=[
 'market_open_grants','market_open_events','market_publication_copies','safety_versions',
 'community_publications','community_events','community_comments','community_favorites',
 'trusted_learning_sources','community_learning_events','learning_snapshots'
];
export const sharedDelete=['community_comments','community_favorites'];
export const sharedUpdate={
 market_open_grants:['revoked_at','signing'],
 market_open_events:['task','status','acknowledged','last_seq'],
 market_publication_copies:['version','revision','active','projection'],
 community_publications:['revision','data','snapshot_id','seq'],
 trusted_learning_sources:['revision','enabled']
};
