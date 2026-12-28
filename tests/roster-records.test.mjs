import test from 'node:test';
import assert from 'node:assert/strict';
import {splitRoster,hydrateRosters,rosterSize,jobCounts} from '../src/roster-records.ts';
import {StoreConflict} from '../src/history-storage.ts';

function source(size,job=true){
 const id='school:1,]"',lane=job?'creditDistributionJobs':'creditAllocationBatches';
 const recipients=Array.from({length:size},(_,i)=>({id:'owner-'+i,name:'学员'+i,...job?{status:i%2?'success':'failed'}:{}}));
 return {key:'act-'+lane+':'+JSON.stringify([id]),value:{rank:-5,row:{id,recipients}},tag:'rev'};
}

test('split large jobs and batch receipts, retaining stable ordinal order and idempotent replay',()=>{
 for(const job of [true,false]){
  const small=source(64,job);
  assert.deepEqual([...splitRoster(small)],[small]);
  const original=source(1001,job);
  const cells=[...splitRoster(original)];
  const [head,...members]=cells;
  assert.equal(head.value.row.recipients.length,0);
  assert.equal(rosterSize(head),1001);
  if(job)assert.deepEqual(jobCounts(head),{pending:0,success:500,failed:501,total:1001});
  assert.equal(JSON.parse(members[1000].key.slice('roster-member:'.length))[2],'0000000000001000');
  assert.deepEqual(members.map(r=>r.key),members.map(r=>r.key).sort());
  assert.deepEqual(cells.flatMap(c=>[...splitRoster(c)]),cells);
  const map=new Map(cells.map(c=>[c.key,c]));
  hydrateRosters(map);
  assert.deepEqual(map.get(head.key),original);
 }
});

test('portable view preserves retry progress and rejects a missing member or corrupt header',()=>{
 const cells=[...splitRoster(source(101))];
 const head=cells[0],meta=head.value.roster;
 meta.retryAfter=49;
 meta.counts.pending=26;
 meta.counts.failed=25;
 const map=new Map(cells.map(c=>[c.key,c]));
 const incomplete=new Map(map);
 incomplete.delete(cells[77].key);
 assert.throws(()=>hydrateRosters(incomplete),StoreConflict);
 hydrateRosters(map);
 const recipients=map.get(head.key).value.row.recipients;
 assert.equal(recipients[48].status,'failed');
 assert.equal(recipients[49].status,'success');
 assert.equal(recipients[50].status,'pending');
 meta.counts.total++;
 assert.throws(()=>[...splitRoster(head)],StoreConflict);
});