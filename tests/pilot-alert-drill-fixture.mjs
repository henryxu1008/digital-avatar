import {pilotReleaseTag} from '../server/deployment-config.mjs';
import {scope} from '../deploy/pilot-evidence.mjs';
import {observerStaleSeconds} from '../deploy/pilot-alert-drill.mjs';
import example from '../deploy/pilot-site.example.json' with {type:'json'};

export function alertDrillFixture(field){
 const site=scope.strip().parse(field);
 const ago=seconds=>new Date(Date.parse(field.checkedAt)-seconds*1000).toISOString();
 const {monitor,maxDirectoryAgeSeconds}=example;
 const {receiver,instance}=monitor,cases={};
 for(const [id,check] of ['source','database',null].entries()){
  const event={receiver,instance,schoolId:site.schoolId,releaseTag:pilotReleaseTag(site),check,
   alertname:check?'SchoolCheckFailed':'SchoolObserverMissing',fingerprint:String(id).repeat(16),startsAt:ago(50)};
  const wait=check==='source'?maxDirectoryAgeSeconds:check==='database'?0:observerStaleSeconds;
  const faultAt=ago(60+wait);
  cases[check??'observer']={faultAt,...(wait?{lastSampleAt:faultAt}:{}),restoredAt:ago(30),
   firing:{...event,status:'firing',receivedAt:ago(40),endsAt:null,digest:String(id).repeat(64)},
   resolved:{...event,status:'resolved',receivedAt:ago(10),endsAt:ago(20),digest:String(id+3).repeat(64)}};
 }
 return {...site,checkedAt:ago(5),alerts:{...field.alerts},...monitor,maxDirectoryAgeSeconds,cases};
}
