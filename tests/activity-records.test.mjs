import assert from 'node:assert/strict';
import test from 'node:test';
import {activityChange,activityChanges,activityKey,activityLanes,activityRoot,activityView,shapeKey} from '../src/activity-records.ts';
import {StoreConflict} from '../src/history-storage.ts';

test('roster edits preserve both existing positions and the order of additions without rewriting other runs',()=>{
 const lane='experimentRuns',rows=['left','removed','right'].map(id=>({id}));
 const cells=new Map([[shapeKey,{key:shapeKey,value:[lane]}]]);
 for(const [i,row] of rows.entries()){
  const cell=activityChange(lane,row,i);
  cells.set(cell.key,{...cell,tag:'original'});
 }
 let view=activityView({},cells);
 const apply=(items)=>{
  const edits=[...activityChanges(view,{[lane]:items},cells)];
  for(const cell of edits){
   if(!cell.value)cells.delete(cell.key);
   else cells.set(cell.key,{...cell,tag:'changed'});
  }
  view=activityView({},cells);
  assert.deepEqual(view[lane],items);
 };
 const [left,,right]=rows;
 apply([left,right,{id:'new1'},{id:'new2'}]);
 apply([{id:'first'},left,{id:'middle'},right,...view[lane].slice(2)]);
 apply([...view[lane].slice(0,-1),{id:'new2',status:'done'}]);
 assert.equal(cells.get(activityKey(lane,'left')).tag,'original');
 assert.equal(cells.get(activityKey(lane,'right')).tag,'original');
 assert.throws(()=>apply([left,left]),StoreConflict);
});

test('all activity lanes are excluded from the shared root and malformed keys are rejected',()=>{
 const input=Object.fromEntries(activityLanes.map(lane=>[lane,[{id:'x'}]]));
 assert.deepEqual(activityRoot({...input,theme:'light'}),{theme:'light'});
 assert.equal(input.pageVisits.length,1);
 const wrong=activityChange('pageVisits',{id:'v'},0);
 wrong.key=activityKey('pageVisits','other');
 assert.throws(()=>activityView({},new Map([[shapeKey,{value:[]}],[wrong.key,wrong]])),StoreConflict);
});
