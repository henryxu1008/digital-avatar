import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inventory} from './backend-inventory.mjs';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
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
 assert.equal(await teachingDatabaseReady(pool,iss,false),true);
 assert.deepEqual(await roster(),people);
 assert.deepEqual(now.migrations.slice(0,baseline.migrations.length),baseline.migrations);
 for(const entry of baseline.operations)assert.ok(now.operations.includes(entry),entry);
 for(const table of [...baseline.tables,'teaching.avatars','teaching.avatar_revisions','teaching.avatar_receipts'])
  assert.ok(now.tables.includes(table),table);
 t.diagnostic(JSON.stringify({tables:now.tables.length,migrations:now.migrations.length,operations:now.operations.length,
  added:now.operations.filter(key=>!baseline.operations.includes(key)),dependencies:now.dependencies}));
});
