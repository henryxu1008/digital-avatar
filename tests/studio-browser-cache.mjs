import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';

// The viewer is loaded lazily. Another Vite process must not invalidate the
// optimized module URLs while a browser is opening or exporting a document.
export async function studioBrowserCache(){
 const base=resolve('node_modules');
 const cacheDir=await mkdtemp(join(base,'.vite-studio-documents-'));
 return {cacheDir,async close(){
  assert.equal(dirname(cacheDir),base);
  await rm(cacheDir,{recursive:true,force:true,maxRetries:3});
 }};
}
