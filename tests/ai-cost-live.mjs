// Explicit opt-in only. The normal test glob never imports this entry point.
import {closeSync,fsyncSync,openSync,readFileSync,writeSync} from 'node:fs';
import {parseEnv} from 'node:util';
import test from 'node:test';
import {verifyCost} from './ai-cost-fixture.mjs';

const [mode,output,...extra]=process.argv.slice(2);
if(mode!=='--live-openai'||!output?.endsWith('.jsonl')||extra.length)
 throw Error('Expected --live-openai <new-evidence-file.jsonl>');
const readKey=()=>{
 const key=process.env.REVIEW_OPENAI_ENV?
  parseEnv(readFileSync(process.env.REVIEW_OPENAI_ENV,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY:
  process.env.OPENAI_API_KEY;
 if(!key?.trim()||/[\r\n]/.test(key))throw Error('Missing OpenAI test credential');
 return key.trim();
};
test('isolated OpenAI cost check with one dispatch and no paid retry',async t=>{
 // Exclusive creation prevents a restarted job from spending twice with
 // the same evidence file. Persist the reservation before crossing the wire.
 const fd=openSync(output,'wx',0o600);
 t.after(()=>closeSync(fd));
 const record=entry=>{
  writeSync(fd,JSON.stringify({utc:new Date().toISOString(),...entry})+'\n');
  fsyncSync(fd);
 };
 await verifyCost(t,async (url,{signal,body,headers})=>{
  const authorization='Bearer '+readKey();
  try{
   return await fetch(url,{method:'POST',redirect:'error',signal,body,
    headers:{'Content-Type':'application/json',Authorization:authorization,
     'X-Client-Request-Id':headers['X-Client-Request-Id']}});
  }catch{
   record({stage:'transport-error',usage:'unknown'});
   throw Error('Supplier response unavailable. Check the original request before any further dispatch.');
  }
 },record);
});
