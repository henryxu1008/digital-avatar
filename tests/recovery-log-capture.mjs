import assert from 'node:assert/strict';

// Node can issue its strip-types warning on stderr after the test has
// installed the console mocks. Keep runtime diagnostics on their channel.
export function captureRecoveryLogs(t,forbidden,component){
 const rows=[];
 for(const level of ['error','warn','info']){
  const original=console[level].bind(console);
  t.mock.method(console,level,(line,...rest)=>{
   assert.doesNotMatch(line,forbidden);
   if(level==='error'&&/^\(node:\d+\) /.test(line))return original(line,...rest);
   const record=JSON.parse(line);
   if(!component||component===record.component)rows.push(record);
  });
 }
 return rows;
}
