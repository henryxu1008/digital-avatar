import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {gatewayProxyTimeoutMs} from '../shared/gateway-limits.mjs';
import {defaultBodyBytes,executionBodyBytes,routeLimits,submissionPath,teachingBase,teachingLimits} from '../shared/request-limits.mjs';

// Keep the template directly installable. Regenerate only its managed block,
// never the certificate, hostname, or any deployed file.
const start='    # BEGIN generated request limits',end='    # END generated request limits';
const size=n=>n%1048576===0?n/1048576+'m':n%1024===0?n/1024+'k':String(n);
export function withProxyLimits(template){
 const i=template.indexOf(start),j=template.indexOf(end);
 if(i<0||j<=i)throw Error('Missing generated limits block');
 const lines=[start,'    client_max_body_size '+size(defaultBodyBytes)+';'];
 function location(pattern,bytes,timeout){
  lines.push('    location '+pattern+' {','        client_max_body_size '+size(bytes)+';');
  if(timeout)lines.push('        proxy_read_timeout '+Math.ceil(timeout/1000)+'s;');
  lines.push('        proxy_pass http://127.0.0.1:4310;','    }');
 }
 // Nginx gives exact matches precedence over the regex, then the prefix.
 location('~ '+submissionPath,teachingLimits.submission);
 // Completion streams the verified object a second time. Media parsing and
 // offline indexing may exceed the ordinary 120 s upstream read window.
 location('~ ^'+teachingBase+'/(?:resources|resource-files)(?:/|$)',teachingLimits.work,600000);
 location(teachingBase+'/',teachingLimits.work);
 location('/api/learning-execution/',executionBodyBytes);
 for(const [path,bytes] of Object.entries(routeLimits))
  location('= '+path,bytes,path==='/api/skill-gateway'?gatewayProxyTimeoutMs:undefined);
 return template.slice(0,i)+lines.concat(end).join(template.includes('\r\n')?'\r\n':'\n')+template.slice(j+end.length);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const file=new URL('./nginx.conf.example',import.meta.url);
 await writeFile(file,withProxyLimits(await readFile(file,'utf8')));
}
