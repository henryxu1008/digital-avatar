import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';

export function curriculumBook(source,course,part,overlap=false){
 assert.ok(['python','learning'].includes(course));
 const book=JSON.parse(readFileSync(join(source,course+'.json'),'utf8'));
 if(overlap){
  // A separately labelled control, not a claim of repetition in the book.
  // Reuse one actual sentence both beside a new lesson and as a recap.
  assert.ok(course==='python'&&part===2);
  const quote=book.sources[1].text.split('\n').find(t=>t.startsWith('在主提示符中')).split('。')[0]+'。';
  assert.ok(book.sources[1].text.includes(quote)&&quote.includes('Control-D'));
  const digest=t=>createHash('sha256').update(t).digest('hex');
  const later=book.sources[13];
  later.text=quote+'\n'+later.text;
  later.sha256=digest(later.text);
  book.sources.push({...book.sources[1],material:'复习讲义.docx',section:'解释器退出操作',text:quote,sha256:digest(quote)});
 }
 return {...book,sampling:{part,course:true}};
}
export function courseSample(book){
 const sampler=createOutlineSampler(book.sampling);
 for(const [name,rows] of Map.groupBy(book.sources,r=>r.material))
  sampler.add({name,assetId:name,sections:rows.map(({section,text})=>({label:section,text}))});
 return sampler.result();
}
