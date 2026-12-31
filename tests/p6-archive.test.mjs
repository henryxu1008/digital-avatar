import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {sha256} from '../deploy/pilot-evidence.mjs';
import {compareArchives} from '../deploy/p6-archive.mjs';

test('P6 archive checks original bytes and typed references despite new browser identifiers',async t=>{
 const root=await mkdtemp(join(tmpdir(),'p6-archive-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 async function archive(space,edit=()=>{}){
  const meta={id:space+'-upload',name:'a.txt',type:'text/plain',size:1};
  const content=Buffer.from('A');
  const checksum=sha256(Buffer.concat([Buffer.from(JSON.stringify(Object.values(meta))),content]));
  const rows=[['root',JSON.stringify({__learning:{space,version:8}}),{}],
   ['chat',meta,'file'],['bytes',meta.id,content.toString('base64')],['file-end',meta.id,checksum],
   ['row',[space,'chat-body:1'],{value:{text:'untouched',courseSource:{attachment:{...meta},version:meta.id}}}],
   ['row',[space,'task:2'],{value:{__learningRef:{space,key:'task:2'}}}]];
  edit(rows);
  const header='{"format":"digital-avatar-v4","records":[\n'+rows.map(row=>JSON.stringify(row)+',\n').join('');
  const file=join(root,space);
  await writeFile(file,header+JSON.stringify(['end',rows.length,sha256(header)])+'\n]}');
  return file;
 }
 const a=await archive('old');
 assert.equal((await compareArchives(a,await archive('new'))).exact,true);
 const b=await archive('b',r=>r[4][2].value.text='changed');
 const result=await compareArchives(a,b);
 assert.equal(result.exact,false);
 assert.deepEqual(result.different,['row']);
 const missing=await archive('c',r=>{r[1][2]='missing';r.splice(2,2)});
 assert.equal((await compareArchives(a,missing)).missingAfter,1);
 for(const edit of [r=>r[2][2]='Qg==',r=>r[4][2].value.courseSource.attachment.id='other',
  r=>r[5][2].value.__learningRef.space='old',r=>r[3][1]='other']){
  await assert.rejects(compareArchives(a,await archive('bad',edit)),/checksum/);
 }
 await writeFile(b,'{}');
 await assert.rejects(compareArchives(a,b),/checksum/);
});
