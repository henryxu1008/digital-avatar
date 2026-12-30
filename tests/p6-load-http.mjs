import {createHistogram} from 'node:perf_hooks';

// HTTP latency ends after the client has consumed the response. Never merge
// whole model turns or the artificial SSE barrier into these percentiles.
const limitMs=1500;
export function series(){
 const latency=createHistogram();
 let expectedRejections=0,errors=0;
 return {
  add(nanos,status,expected){
   latency.record(nanos);
   if(status!==expected)errors++;
   else if(status>=400)expectedRejections++;
  },
  read(){
   if(!latency.count)return null;
   const p95Ms=latency.percentile(95)/1e6;
   return {requests:latency.count,errors,expectedRejections,
    p50Ms:latency.percentile(50)/1e6,p95Ms,maxMs:latency.max/1e6,
    meetsP95:p95Ms<=limitMs&&errors===0};
  }
 };
}

export function httpMetrics(){
 const online=series(),waves=[series(),series(),series()];
 const posts=series(),market=series(),marketSuccess=series();
 return {
  recordOnline(round,nanos,status){
   online.add(nanos,status,200);
   waves[round-1].add(nanos,status,200);
  },
  recordPost(path,nanos,status,expected){
   posts.add(nanos,status,expected);
   if(path==='market'){
    market.add(nanos,status,expected);
    if(expected===200)marketSuccess.add(nanos,status,expected);
   }
  },
  summary(){
   const combined=online.read(),rounds=waves.map(w=>w.read());
   const singleWeb=combined&&{combined,rounds,meetsP95:combined.meetsP95&&
    rounds.every(wave=>wave?.requests===500&&wave.meetsP95)};
   return {scope:'loopback-only',limitMs,singleWeb,posts:posts.read(),
    market:market.read(),marketExpected200:marketSuccess.read()};
  }
 };
}
