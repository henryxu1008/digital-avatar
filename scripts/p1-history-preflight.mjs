import {parseArgs} from 'node:util';
import {preflightHistory} from '../server/p1-history-preflight.mjs';

// Strict argument allowlist: intentionally no apply/import or environment
// fallback. Report only fixed categories/reasons; never print exceptions.
try{
 const {values}=parseArgs({options:{directory:{type:'string'},'manifest-sha256':{type:'string'},issuer:{type:'string'},audience:{type:'string'}},strict:true});
 const report=await preflightHistory({directory:values.directory,manifestSha256:values['manifest-sha256'],issuer:values.issuer,audience:values.audience});
 console.log(JSON.stringify(report));
 process.exitCode=report.ready?0:report.total?2:1;
}catch{
 const report=await preflightHistory();
 console.log(JSON.stringify(report));
 process.exitCode=1;
}
