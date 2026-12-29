import {pilotReleaseTag} from '../server/deployment-config.mjs';
import {scope} from '../deploy/pilot-evidence.mjs';

export function alertDrillFixture(field){
 const site=scope.strip().parse(field);
 const ago=seconds=>new Date(Date.parse(field.checkedAt)-seconds*1000).toISOString();
 const receiver='test-receiver',instance='test-instance',cases={};
 for(const [id,check] of ['source','database',null].entries()){
  const event={receiver,instance,schoolId:site.schoolId,releaseTag:pilotReleaseTag(site),check,
   alertname:check?'SchoolCheckFailed':'SchoolObserverMissing',fingerprint:String(id).repeat(16),startsAt:ago(50)};
  cases[check??'observer']={faultAt:ago(60),restoredAt:ago(30),
   firing:{...event,status:'firing',receivedAt:ago(40),endsAt:null,digest:String(id).repeat(64)},
   resolved:{...event,status:'resolved',receivedAt:ago(10),endsAt:ago(20),digest:String(id+3).repeat(64)}};
 }
 return {...site,checkedAt:ago(5),alerts:{...field.alerts},maxDeliverySeconds:60,receiver,instance,cases};
}
