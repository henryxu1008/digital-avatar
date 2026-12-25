import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {recordLocalVoiceCharge} from '../src/local-voice-credit.ts';

test('local voice charges the account once and preserves ledger attribution',()=>{
 const store=seedStore(),id='S001',before=store.personal[id].points;
 const request='00000000-0000-4000-8000-000000000001';
 const next=recordLocalVoiceCharge(store,id,request,0.01);
 assert.equal(next.personal[id].points,Math.round((before-0.01)*10000)/10000);
 assert.equal(next.personal[id].ledger[0].voiceRequestId,request);
 assert.equal(recordLocalVoiceCharge(next,id,request,0.01),next);
 assert.equal(recordLocalVoiceCharge(next,id,'00000000-0000-4000-8000-000000000002',before+1),next);
});
