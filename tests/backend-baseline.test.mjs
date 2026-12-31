import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {inventory} from './backend-inventory.mjs';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {inTransaction,migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
import {executeAvatar,getAvatar,getAvatarReceipt} from '../server/teaching/avatars.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {avatarMounts} from '../server/teaching/resource-read.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';

// The frozen P0 manifest is generated on 829b9c9. Do not regenerate it when
// adding features. Compare contracts by inclusion, allowing additive releases.
test('036 upgrades in place, retaining the P0 teaching contracts, tables and migration order',async t=>{
 const baseline=JSON.parse(await readFile(new URL('./fixtures/backend-p0.json',import.meta.url),'utf8'));
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,36);
 await migrateStudio(pool);
 await seedTeaching(pool);
 const {iss}=teachingSnapshot();
 const before=await inventory(pool);
 assert.deepEqual(before.migrations,baseline.migrations);
 assert.deepEqual(before.tables,baseline.tables);
 assert.equal(await teachingDatabaseReady(pool,iss,false),false);
 const roster=async()=> (await pool.query('SELECT iss,id,name,role FROM teaching.accounts ORDER BY iss,id')).rows;
 const people=await roster();
 assert.ok(people.length);
 await migrate(pool);
 await migrate(pool);
 const now=await inventory(pool);
 const market=JSON.parse(await readFile(new URL('./fixtures/backend-p5.json',import.meta.url),'utf8'));
 for(const key of ['operations','tables'])assert.deepEqual(market[key].filter(x=>!now[key].includes(x)),[]);
 assert.deepEqual(now.migrations.slice(0,market.migrations.length),market.migrations);
 assert.equal(await teachingDatabaseReady(pool,iss,false),true);
 assert.deepEqual(await roster(),people);
 assert.deepEqual(now.migrations.slice(0,baseline.migrations.length),baseline.migrations);
 for(const entry of baseline.operations)assert.ok(now.operations.includes(entry),entry);
 for(const table of [...baseline.tables,'teaching.avatars','teaching.avatar_revisions','teaching.avatar_receipts',
  'teaching.resource_files','teaching.resource_file_parts','teaching.asset_heads','teaching.asset_versions',
  'teaching.asset_fragments','teaching.avatar_mounts','teaching.resource_receipts','teaching.resource_reviews',
  'teaching.conversations','teaching.conversation_members','teaching.conversation_messages','teaching.conversation_tasks',
  'teaching.conversation_receipts','teaching.conversation_events','teaching.studio_templates','teaching.studio_editions',
  'teaching.studio_citations','teaching.studio_reviews','teaching.studio_receipts',
  'teaching.shared_imports','teaching.safety_versions','teaching.market_open_grants','teaching.market_open_events',
  'teaching.market_publication_copies','teaching.community_events','teaching.community_learning_events',
  'teaching.community_publications','teaching.community_comments','teaching.community_favorites',
  'teaching.trusted_learning_sources','teaching.learning_snapshots',
  'teaching.wallet_heads','teaching.wallet_intents','teaching.wallet_confirmations','teaching.wallet_entries',
  'teaching.market_products','teaching.market_versions','teaching.market_decisions','teaching.market_receipts','teaching.market_deliveries','teaching.market_calls','teaching.market_accruals','teaching.market_visitors','teaching.market_visitor_sessions','teaching.market_cases','teaching.market_events','teaching.market_health',
  'teaching.market_settlements','teaching.market_settlement_lines','teaching.market_settlement_decisions',
  'teaching.market_settlement_claims','teaching.market_settlement_payments',
  'teaching.wallet_audits','teaching.wallet_shadow_entries','teaching.wallet_automation','teaching.wallet_automation_awards'])
  assert.ok(now.tables.includes(table),table);
 t.diagnostic(JSON.stringify({tables:now.tables.length,migrations:now.migrations.length,operations:now.operations.length,
  added:now.operations.filter(key=>!baseline.operations.includes(key)),dependencies:now.dependencies}));
});

test('037 retains P1 avatar history and receipts and accepts P2 mounts after upgrade',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,37);
 await migrateStudio(pool);
 const {courseId}=await seedTeaching(pool);
 const student={iss:teachingSnapshot().iss,sub:'S001',role:'学生端',courseIds:[courseId]};
 const body={name:'原稿',intro:'',identity:'',style:'',values:'',boundaries:'',expectedRevision:0};
 const first=await executeAvatar(pool,student,randomUUID(),{kind:'create',body});
 const {avatarId}=first;
 const edit={kind:'save',avatarId,body:{...body,name:'修订稿',expectedRevision:1}};
 const second=await executeAvatar(pool,student,randomUUID(),edit);
 const history=async()=> (await pool.query('SELECT * FROM teaching.avatar_revisions ORDER BY revision')).rows;
 const revisions=await history();
 assert.equal(revisions.length,2);
 assert.equal(await teachingDatabaseReady(pool,student.iss,false),false);
 await migrate(pool);
 await migrate(pool);
 assert.equal(await teachingDatabaseReady(pool,student.iss,false),true);
 assert.deepEqual(await getAvatarReceipt(pool,student,first.requestId),first);
 assert.deepEqual(await executeAvatar(pool,student,second.requestId,edit),second);
 assert.equal((await getAvatar(pool,student,avatarId)).name,'修订稿');
 const note=await executeResource(pool,student,randomUUID(),{kind:'resource',body:{kind:'note',
  title:'课堂笔记',text:'仅供本人使用',indexed:false,published:false,links:[],expectedRevision:0}});
 const links=[{resourceId:note.resourceId,revision:1}];
 await executeResource(pool,student,randomUUID(),{kind:'mount',avatarId,body:{avatarRevision:2,expectedRevision:0,links}});
 const mounts=await inTransaction(pool,client=>avatarMounts(client,student,avatarId));
 assert.deepEqual(mounts.links,links);
 assert.equal(mounts.unavailable,0);
 const upgraded=await history();
 assert.ok(upgraded.every(row=>row.image_file_id===null),'legacy revisions cannot acquire an image reference during upgrade');
 assert.deepEqual(upgraded.map(({image_file_id,...row})=>row),revisions);
});
