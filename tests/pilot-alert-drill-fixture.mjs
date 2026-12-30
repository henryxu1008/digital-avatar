import {pilotReleaseTag} from '../server/deployment-config.mjs';
import {scope} from '../deploy/pilot-evidence.mjs';
import {observerStaleSeconds,scenarios} from '../deploy/pilot-alert-drill.mjs';
import example from '../deploy/pilot-site.example.json' with {type:'json'};

export function alertDrillFixture(field){
 const site=scope.strip().parse(field);
 const before=seconds=>new Date(Date.parse(field.checkedAt)-seconds*1000).toISOString();
 const {monitor,maxDirectoryAgeSeconds}=example;
 const {receiver,instance}=monitor,cases={};
 for(const [id,key] of scenarios.entries()){
  const ago=seconds=>before(seconds+id*1000);
  const check=key==='observer'?null:key;
  const event={receiver,instance,schoolId:site.schoolId,releaseTag:pilotReleaseTag(site),check,
   alertname:check?'SchoolCheckFailed':'SchoolObserverMissing',fingerprint:String(id).repeat(16),startsAt:ago(50)};
  const wait=check==='source'?maxDirectoryAgeSeconds:check?0:observerStaleSeconds;
  const faultAt=ago(60+wait);
  cases[check??'observer']={faultAt,...(wait?{lastSampleAt:faultAt}:{}),restoredAt:ago(30),
   firing:{...event,status:'firing',receivedAt:ago(40),endsAt:null,digest:String(id).repeat(64)},
   resolved:{...event,status:'resolved',receivedAt:ago(10),endsAt:ago(20),digest:(id+6).toString(16).repeat(64)}};
 }
 return {...site,checkedAt:before(5),alerts:{...field.alerts},...monitor,maxDirectoryAgeSeconds,cases};
}
