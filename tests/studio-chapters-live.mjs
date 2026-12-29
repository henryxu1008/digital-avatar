import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {runDocuments} from './studio-documents-live.mjs';

const [flag,directory,source,scope,...courses]=process.argv.slice(2);
const current=scope?.startsWith('course-'),selection=current?scope.slice(7):scope;
if(flag!=='--live-openai'||!source||!directory||!courses.length||
   !(current?['overview','1','2','overlap']:['legacy','overview','1','2','standalone']).includes(selection))
 throw Error('Expected --live-openai <new directory> <material directory> <legacy|overview|1|2|standalone|course-overview|course-1|course-2|course-overlap> <python|learning> ...');
const books={};
for(const course of courses){
 assert.ok(['python','learning'].includes(course));
 if(current){
  const {curriculumBook}=await import('./studio-course-cases.mjs');
  books[course]=curriculumBook(source,course,selection==='overlap'?2:Number(selection)||0,selection==='overlap');
  continue;
 }
 const book=JSON.parse(readFileSync(join(source,course+'.json'),'utf8'));
 books[course]={...book,sampling:{part:Number(scope)||0,legacy:scope==='legacy'}};
}
const file=process.env.REVIEW_OPENAI_ENV;
if(!file)throw Error('Set REVIEW_OPENAI_ENV to the dedicated review environment file');
const standalone=scope==='standalone';
const results=await runDocuments(directory,courses,()=>parseEnv(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY,standalone,books);
if(results.length!==courses.length*(standalone?1:2))process.exitCode=1;
