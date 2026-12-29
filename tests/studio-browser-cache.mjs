import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';

// A virtual fixture imports the renderer outside the scanned source tree.
// Prepare it alongside the graph components to avoid late React discovery.
export const studioReactDeps=(...entries)=>({
 entries,include:['react','react-dom','react-dom/client','react/jsx-runtime']
});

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
