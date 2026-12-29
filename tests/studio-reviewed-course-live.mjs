import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {reviewedMaterials,checkReviewedOutput} from './studio-reviewed-materials.mjs';
import {runDocuments} from './studio-documents-live.mjs';

const [flag,directory]=process.argv.slice(2),file=process.env.REVIEW_OPENAI_ENV;
assert.ok(flag==='--live-openai'&&directory&&file,'Set REVIEW_OPENAI_ENV and specify --live-openai <new directory>');
const {book}=reviewedMaterials();
const results=await runDocuments(directory,['paired'],()=>parseEnv(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY,false,{paired:book});
checkReviewedOutput(results);
