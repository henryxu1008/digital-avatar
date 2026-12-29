// Always use fresh test storage and loopback ports, even with custom sizing.
import test from 'node:test';
import {runCapacity,timeLimitSeconds} from './pilot-capacity-run.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

test('bounded classroom bursts preserve individual submissions, receipts and released grades',
 {timeout:(timeLimitSeconds+90)*1000},async t=>{
  await runCapacity(()=>teachingTestServer(t,{browser:false}));
 });
