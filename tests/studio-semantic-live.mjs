import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {check} from './studio-semantic-materials.mjs';
import {runDocuments} from './studio-documents-live.mjs';

const [flag,directory]=process.argv.slice(2),file=process.env.REVIEW_OPENAI_ENV;
assert.ok(flag==='--live-openai'&&directory&&file,'Set REVIEW_OPENAI_ENV and specify --live-openai <new directory>');
const book=JSON.parse(readFileSync('local-data/studio-semantic-books/paired.json','utf8'));
check(book);
const paired={...book,sampling:{course:true,semantic:true}};
const results=await runDocuments(directory,['paired'],()=>parseEnv(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY,false,{paired});
assert.equal(results.length,2);
assert.deepEqual(results[0].output.semantic,results[1].output.semantic);
