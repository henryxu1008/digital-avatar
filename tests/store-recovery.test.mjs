import test from 'node:test';
import assert from 'node:assert/strict';
import {loadStore,seedStore, STORE_KEY} from '../src/identity.ts';
import {inspectLocalStorage,readLocalSnapshot,validStoredData} from '../src/local-persistence.ts';

for(const [kind,breakData] of [
 ['missing roster',s=>{delete s.classes[0].studentIds}],
 ['non-array legacy community data',s=>{s.communityWorks={}}],
]){
 test('reject backup and saved state on migration failure: '+kind,()=>{
  const s=seedStore();
  s.users[0].name='保留原记录';
  breakData(s);
  const raw=JSON.stringify(s);
  const storage={getItem:key=>key===STORE_KEY?raw:null};
  assert.equal(inspectLocalStorage(storage),'invalid');
  assert.equal(validStoredData(raw),false);
  assert.throws(()=>loadStore(storage));
  assert.equal(readLocalSnapshot(storage).raw,raw);
 });
}

test('the migration result and the write baseline use one read of the project record',()=>{
 const s=seedStore();
 s.users[0].name='保留原记录';
 const raw=JSON.stringify(s);
 let reads=0;
 const snapshot=readLocalSnapshot({getItem:key=>key===STORE_KEY&&++reads===1?raw:null});
 assert.equal(reads,1);
 assert.equal(snapshot.issue,null);
 assert.equal(snapshot.store.users[0].name,s.users[0].name);
 assert.equal(snapshot.raw,raw);
 assert.equal(readLocalSnapshot({getItem:()=>null}).issue,null);
 assert.equal(readLocalSnapshot({getItem:()=>''}).issue,'invalid');
 assert.equal(readLocalSnapshot({getItem:()=>{throw Error('blocked')}}).issue,'unavailable');
});
